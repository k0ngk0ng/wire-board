package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestModuleDefaultFullscreenPreservesAdminChoiceE2E(t *testing.T) {
	initial, initialHTTP, _ := adminServer(t)
	config := initial.cfg
	initialHTTP.Close()
	initial.Close()
	module := acceptanceModule()
	module.ID, module.Name, module.DefaultAutoFullscreen = "redalert", "红警 95", true
	config.Modules = []gameapi.Module{module}
	for run := 0; run < 3; run++ {
		server, err := New(config, fstest.MapFS{})
		if err != nil {
			t.Fatal(err)
		}
		httpServer := httptest.NewServer(server.Handler())
		client := newClient(t, httpServer.URL)
		client.post("/api/login", map[string]string{"name": "RootKeeper", "password": "root-test-password-123"}, 200)
		if gameConfigFlag(t, client, "redalert") != (run == 0) || gameConfigFlag(t, client, "rail") {
			httpServer.Close()
			server.Close()
			t.Fatalf("restart %d lost module default or explicit administrator choice", run)
		}
		if run == 0 {
			client.post("/api/admin/games/redalert/config", map[string]bool{"autoFullscreen": false}, 200)
		}
		httpServer.Close()
		server.Close()
	}
	root := filepath.Join("..", "..", ".local", "redalert", "verification", "fullscreen")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	report, _ := json.MarshalIndent(map[string]any{"passed": true, "moduleDefault": true, "explicitFalseSurvivesRestarts": 2, "otherGameUnchanged": true}, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "config.json"), append(report, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
