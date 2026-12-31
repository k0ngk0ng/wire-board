package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

var sourcePath = regexp.MustCompile(`^(server/[a-z][a-z_0-9]*\.go|web/[A-Za-z][a-zA-Z0-9_-]*\.((test|spec)\.tsx?|tsx?|css))$`)

func addFile(root *os.Root, s *snapshot, q request) (response, error) {
	prefix := "games/" + s.meta.Source + "/"
	file := prefix + q.Path
	var data []byte
	if q.Op == "image" {
		art := studio.Artwork{License: q.License, Source: strings.TrimSpace(q.ArtworkSource), Notice: strings.TrimSpace(q.ArtworkNotice)}
		if err := (studio.Spec{Artwork: map[string]studio.Artwork{"image": art}}).CheckDistribution(); err != nil {
			return nil, err
		}
		if art.License != studio.ProvidedArtworkLicense && (art.Source != "" || art.Notice != "") {
			return nil, fmt.Errorf("请确认图片许可和原权利声明")
		}
		raw, err := s.pack()
		if err != nil {
			return nil, err
		}
		if q.Base != "" && q.Base != studio.Digest(raw) {
			return nil, fmt.Errorf("工程已变化，请刷新后再选择封面")
		}
		if _, err = studio.ReadWorkspace(raw); err != nil {
			return nil, err
		}
		input, err := os.Open(q.Archive)
		if err != nil {
			return nil, err
		}
		defer input.Close()
		if st, err := input.Stat(); err != nil || !st.Mode().IsRegular() || st.Size() > 8<<20 {
			return nil, fmt.Errorf("请选择不超过 8 MB 的图片")
		}
		data, err = io.ReadAll(io.LimitReader(input, 8<<20+1))
		if err != nil || len(data) > 8<<20 {
			return nil, fmt.Errorf("图片读取失败")
		}
		ext := map[string]string{"image/png": ".png", "image/webp": ".webp", "image/jpeg": ".jpg"}[http.DetectContentType(data)]
		if ext == "" {
			return nil, fmt.Errorf("仅支持 PNG、JPEG 和 WebP 图片")
		}
		key := studio.Digest(data)
		file = prefix + "assets/public/" + s.meta.Source + "/studio/image-" + key[:14] + ext
		if s.meta.Artwork == nil {
			s.meta.Artwork = map[string]studio.Artwork{}
		}
		art.Digest, art.Bytes = key, len(data)
		if previous, ok := s.meta.Artwork[file]; ok && previous != art {
			return nil, fmt.Errorf("已登记的图片来源或许可不同，请先核对原记录")
		}
		s.meta.Artwork[file] = art
		if q.Intent == "cover" {
			s.meta.Cover = file
			if err = studio.CheckCover(&studio.Project{Meta: s.meta, Files: map[string][]byte{file: data}}); err != nil {
				return nil, err
			}
		}
		if prior, found := s.files[file]; found && studio.Digest(prior) == key {
			if q.Intent == "cover" {
				cfg, err := json.MarshalIndent(s.meta, "", "  ")
				if err != nil {
					return nil, err
				}
				if _, err = save(root, s, request{Path: "studio.json", Body: string(cfg) + "\n", Base: studio.Digest(s.files["studio.json"])}); err != nil {
					return nil, err
				}
			}
			return response{"path": file, "reused": true}, nil
		}
	} else {
		if !sourcePath.MatchString(q.Path) || !editable(file) {
			return nil, fmt.Errorf("请使用 server/name.go 或 web/Name.tsx、web/name.css 等路径")
		}
		if strings.HasSuffix(file, ".go") {
			source := s.files[prefix+"server/module.go"]
			if len(source) == 0 && s.meta.SourceOnly {
				for _, path := range s.names {
					if strings.HasPrefix(path, prefix+"server/") && strings.HasSuffix(path, ".go") && !strings.HasSuffix(path, "_test.go") {
						source = s.files[path]
						break
					}
				}
			}
			matches := regexp.MustCompile(`(?m)^package\s+(\w+)`).FindSubmatch(source)
			if len(matches) != 2 {
				return nil, fmt.Errorf("请先修复 module.go 的包声明")
			}
			data = []byte("package " + string(matches[1]) + "\n")
		} else if !strings.HasSuffix(file, ".css") {
			data = []byte("export {}\n")
		}
	}
	for _, name := range s.names {
		if strings.EqualFold(name, file) {
			return nil, fmt.Errorf("文件已存在 %s", file)
		}
	}
	local := filepath.FromSlash(file)
	if err := root.MkdirAll(filepath.Dir(local), 0700); err != nil {
		return nil, err
	}
	output, err := root.OpenFile(local, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	_, err = output.Write(data)
	if closeErr := output.Close(); err == nil {
		err = closeErr
	}
	if err == nil && q.Op == "image" {
		cfg, _ := json.MarshalIndent(s.meta, "", "  ")
		_, err = save(root, s, request{Path: "studio.json", Body: string(cfg) + "\n", Base: studio.Digest(s.files["studio.json"])})
	}
	if err != nil {
		root.Remove(local)
		return nil, err
	}
	return response{"path": file}, nil
}
