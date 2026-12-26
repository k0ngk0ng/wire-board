package main

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	gomoku "github.com/k0ngk0ng/wire-board/games/gomoku/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

type release struct {
	GameID   string
	Version  string
	Revision string
	Build    string
	Files    []struct {
		Path   string
		SHA256 string
		Bytes  int
		URL    string
	}
}

func getRelease(t *testing.T, files fs.FS, name string, want int) release {
	t.Helper()
	dir := t.TempDir()
	app, err := server.New(server.Config{DataDir: dir, InviteCode: "desktop-test", Modules: []gameapi.Module{gomoku.Module()}}, files)
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	instance := httptest.NewServer(app.Handler())
	defer instance.Close()
	response, err := http.Get(instance.URL + "/api/games/" + name + "/content")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != want {
		t.Fatalf("GET %s %d %s", name, response.StatusCode, body)
	}
	var data release
	if want == 200 {
		if bytes.Contains(body, []byte("do-not-include")) || json.Unmarshal(body, &data) != nil || data.GameID != name || data.Version == "" || len(data.Revision) != 64 || response.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("invalid content manifest %s", body)
		}
	}
	return data
}

func TestContentIdentityHTTP(t *testing.T) {
	sample := func(build, asset string) fstest.MapFS {
		return fstest.MapFS{
			"index.html":              {Data: []byte("app")},
			"assets/common.js":        {Data: []byte(build)},
			"assets/board.js":         {Data: []byte("game")},
			"gomoku/piece.png":        {Data: []byte(asset)},
			"other/private.png":       {Data: []byte("do-not-include")},
			"game-load-manifest.json": {Data: []byte(`{"build":"` + build + `","assetBase":"/","games":{"gomoku":[{"url":"/assets/board.js","bytes":4},{"url":"/assets/common.js","bytes":1}]},"home":{"files":[{"url":"/assets/common.js","bytes":1}]},"media":{"/gomoku/piece.png":3,"/other/private.png":14},"owners":{"assets/board.js":"gomoku","assets/common.js":"_common"}}`)},
		}
	}
	first := getRelease(t, sample("a", "abc"), "gomoku", 200)
	next := getRelease(t, sample("b", "abc"), "gomoku", 200)
	changed := getRelease(t, sample("b", "xyz"), "gomoku", 200)
	if first.Version != next.Version || first.Revision != next.Revision || first.Build == next.Build || changed.Version == next.Version || changed.Revision == next.Revision {
		t.Fatal("game identity must not follow the lobby")
	}
	if len(first.Files) != 3 {
		t.Fatalf("unknown files %v", first.Files)
	}
	for _, row := range first.Files {
		if len(row.SHA256) != 64 || row.URL != row.Path || strings.HasPrefix(row.Path, "/other") {
			t.Fatal("invalid entry")
		}
	}
	getRelease(t, sample("a", "abc"), "missing", 404)
	bad := sample("b", "abc")
	delete(bad, "gomoku/piece.png")
	getRelease(t, bad, "gomoku", 503)
	cdn := sample("c", "abc")
	for path := range cdn {
		if filepath.Ext(path) != ".json" && path != "index.html" {
			delete(cdn, path)
		}
	}
	cdn["cdn-assets-manifest.json"] = &fstest.MapFile{Data: []byte(`{"version":1,"assetBase":"https://cdn.example.test/bga/","files":{"/assets/board.js":{"url":"https://cdn.example.test/bga/gomoku/game.js","bytes":4,"mime":"text/javascript","sha256":"` + strings.Repeat("a", 64) + `"},"/assets/common.js":{"url":"https://cdn.example.test/bga/_common/main.js","bytes":1,"mime":"text/javascript","sha256":"` + strings.Repeat("b", 64) + `"},"/gomoku/piece.png":{"url":"https://cdn.example.test/bga/gomoku/piece.png","bytes":3,"mime":"image/png","sha256":"` + strings.Repeat("c", 64) + `"}}}`)}
	delivered := getRelease(t, cdn, "gomoku", 200)
	for _, row := range delivered.Files {
		if !strings.HasPrefix(row.URL, "https://cdn.example.test/bga/") {
			t.Fatal("missing exact CDN object")
		}
	}
	if os.Getenv("DESKTOP_TEST_REPORT") != "" {
		t.Log(first.Version, next.Version, changed.Version)
	}
}
