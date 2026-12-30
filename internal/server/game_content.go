package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
)

type gameContentFile struct {
	Path     string `json:"path"`
	URL      string `json:"url"`
	Bytes    int64  `json:"bytes"`
	SHA256   string `json:"sha256"`
	MIME     string `json:"mime"`
	Encoding string `json:"encoding"`
	Owned    bool   `json:"owned"`
}

type gameContent struct {
	GameID   string            `json:"gameId"`
	Version  string            `json:"version"`
	Revision string            `json:"revision"`
	Build    string            `json:"build"`
	API      int               `json:"api"`
	Files    []gameContentFile `json:"files"`
}

type contentIndex struct {
	Build        string
	AssetBase    string
	GameVersions map[string]string
	Games        map[string][]struct {
		Path, URL string
		Bytes     int64
	}
	Media  map[string]int64
	Owners map[string]string
}

var badGameContent = errors.New("游戏内容清单不可用")
var gameVersionPattern = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)

func contentFile(files fs.FS, assets *deliveredAssets, name string, size int64) (gameContentFile, error) {
	var file gameContentFile
	if !fs.ValidPath(name) || !mediaPath.MatchString("/"+name) || serverMetadataPath("/"+name) || size <= 0 {
		return file, badGameContent
	}
	for _, part := range strings.Split(name, "/") {
		if strings.HasPrefix(part, ".") {
			return file, badGameContent
		}
	}
	file.Path = "/" + name
	file.Bytes = size
	if assets != nil {
		row, ok := assets.Files[file.Path]
		if !ok || row.Bytes != size {
			return file, badGameContent
		}
		file.URL, file.SHA256, file.MIME, file.Encoding = row.URL, row.SHA256, strings.Split(row.MIME, ";")[0], row.Encoding
		return file, nil
	}
	input, err := files.Open(name)
	if err != nil {
		return file, err
	}
	defer input.Close()
	sum := sha256.New()
	n, err := io.Copy(sum, input)
	if err != nil || n != size {
		return file, badGameContent
	}
	file.URL = file.Path
	file.SHA256 = hex.EncodeToString(sum.Sum(nil))
	file.MIME = strings.Split(mime.TypeByExtension(path.Ext(name)), ";")[0]
	if file.MIME == "" {
		file.MIME = "application/octet-stream"
	}
	return file, nil
}

func (index *contentIndex) game(files fs.FS, assets *deliveredAssets, id string) (gameContent, error) {
	content := gameContent{GameID: id, Build: index.Build, API: 1}
	if index.Build == "" || len(index.Games[id]) == 0 {
		return content, badGameContent
	}
	paths := map[string]int64{}
	for _, program := range index.Games[id] {
		name := program.Path
		if name == "" {
			name = strings.TrimPrefix(program.URL, index.AssetBase)
		}
		name = strings.TrimPrefix(name, "/")
		if bytes, exists := paths[name]; exists && bytes != program.Bytes {
			return content, badGameContent
		}
		paths[name] = program.Bytes
	}
	for key, size := range index.Media {
		if strings.HasPrefix(key, "/"+id+"/") {
			name := strings.TrimPrefix(key, "/")
			if bytes, exists := paths[name]; exists && bytes != size {
				return content, badGameContent
			}
			paths[name] = size
		}
	}
	if assets != nil {
		included := make(map[string]bool, len(paths))
		for name := range paths {
			included[assets.Files["/"+name].URL] = true
		}
		for name, row := range assets.Files {
			if strings.HasPrefix(name, "/"+id+"/") && !included[row.URL] {
				key := strings.TrimPrefix(name, "/")
				if row.URL == assets.AssetBase+key && strings.HasPrefix(path.Base(key), row.SHA256) {
					paths[key] = row.Bytes
				}
			}
		}
	}
	names := make([]string, 0, len(paths))
	for name := range paths {
		names = append(names, name)
	}
	sort.Strings(names)
	hash := sha256.New()
	fmt.Fprintf(hash, "%s\n", id)
	for _, name := range names {
		file, err := contentFile(files, assets, name, paths[name])
		if err != nil {
			return content, badGameContent
		}
		file.Owned = index.Owners[name] == id || strings.HasPrefix(name, id+"/") || file.URL == index.Games[id][0].URL
		if file.Owned {
			fmt.Fprintf(hash, "%s\x00%s\x00%d\x00%s\x00%s\n", file.Path, file.SHA256, file.Bytes, file.MIME, file.Encoding)
		}
		content.Files = append(content.Files, file)
	}
	content.Revision = hex.EncodeToString(hash.Sum(nil))
	version, exists := index.GameVersions[id]
	if !exists {
		version = "1.0.0"
	}
	if !gameVersionPattern.MatchString(version) {
		return content, badGameContent
	}
	content.Version = version + "+" + content.Revision[:12]
	return content, nil
}

func (s *Server) contentSource() func(string) (gameContent, error) {
	open := sync.OnceValues(func() (func(string) (gameContent, error), error) {
		raw, err := fs.ReadFile(s.files, "game-load-manifest.json")
		if err != nil {
			return nil, err
		}
		var index contentIndex
		if err = json.Unmarshal(raw, &index); err != nil {
			return nil, err
		}
		assets, err := readDeliveredAssets(s.files)
		if err != nil {
			return nil, err
		}
		var cache sync.Map
		return func(id string) (gameContent, error) {
			get, _ := cache.LoadOrStore(id, sync.OnceValues(func() (gameContent, error) { return index.game(s.files, assets, id) }))
			return get.(func() (gameContent, error))()
		}, nil
	})
	return func(id string) (gameContent, error) {
		get, err := open()
		if err != nil {
			return gameContent{}, err
		}
		return get(id)
	}
}
func (s *Server) gameContentHandler() http.HandlerFunc {
	get := s.contentSource()
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("kind")
		s.mu.Lock()
		allowed := s.gameNames[id] != "" && !s.hiddenGames[id]
		if allowed && s.library != nil {
			user, ok := s.needUser(w, r)
			if !ok {
				s.mu.Unlock()
				return
			}
			if !s.library.owned[user.ID][id] {
				room := s.watching(user.ID)
				role := s.role(user.ID)
				if room == nil || room.Kind != id || (role != "admin" && role != "superadmin") {
					s.mu.Unlock()
					fail(w, 403, "请先在商店免费购买该游戏")
					return
				}
			}
		}
		if allowed && s.workshop != nil {
			if version, found := s.studioContent(id); found {
				legacy := s.lockedContent(&version)
				s.mu.Unlock()
				if legacy {
					original, err := get(id)
					if err != nil {
						fail(w, 503, badGameContent.Error())
						return
					}
					for _, file := range original.Files {
						file.Owned = false
						version.Files = append(version.Files, file)
					}
				}
				respond(w, 200, version)
				return
			}
		}
		s.mu.Unlock()
		if !allowed {
			fail(w, 404, "游戏未上架")
			return
		}
		content, err := get(id)
		if err != nil {
			fail(w, 503, badGameContent.Error())
			return
		}
		if s.library != nil {
			s.mu.Lock()
			s.library.revisions[id] = content.Revision
			s.mu.Unlock()
		}
		respond(w, 200, content)
	}
}
