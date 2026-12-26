package dune2_test

import (
	"github.com/k0ngk0ng/wire-board/games"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDuneBrowser(t *testing.T) {
	if os.Getenv("DUNE2_BROWSER") != "1" {
		t.Skip("browser fixture")
	}
	dir, err := filepath.Abs("../../../.local/dune2")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(dir, "acceptance-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(database)
	var registered gameapi.Module
	for _, m := range games.Modules() {
		if m.ID == "dune2" {
			registered = m
		}
	}
	if registered.Controls == nil {
		t.Fatal("controller registry")
	}
	var assets string
	switch os.Getenv("DUNE2_PREFIX") {
	case "bga":
		assets = "https://assets.example.test/bga"
	case "_media":
		assets = "https://cdn.example.test/bga/web/0123456789abcdef0123456789abcdef01234567"
	}
	app, err := server.New(server.Config{AssetsBaseURL: assets, DataDir: database, InviteCode: "dune2-test", AdminUsername: "沙丘验收", AdminPassword: "arrakis-test-2026", ClientLoading: true, Modules: []gameapi.Module{registered}}, os.DirFS(filepath.Join(dir, "web")))
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	if group := os.Getenv("DUNE2_SUITE"); group != "" {
		switch group {
		case "technology", "classic", "remastered", "network":
		default:
			t.Fatal("unknown test group")
		}
		dir = filepath.Join(dir, "parity", "tmp", group)
		if err = os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	site := httptest.NewServer(app.Handler())
	defer site.Close()
	if err = os.WriteFile(filepath.Join(dir, "url"), []byte(site.URL), 0600); err != nil {
		t.Fatal(err)
	}
	defer os.Remove(filepath.Join(dir, "url"))
	for i := 0; i < 12000; i++ {
		if _, e := os.Stat(filepath.Join(dir, "stop")); e == nil {
			os.Remove(filepath.Join(dir, "stop"))
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("timeout")
}
