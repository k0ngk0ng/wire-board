package main

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"testing/fstest"
)

func TestSignedDesktopIndex(t *testing.T) {
	raw, err := os.ReadFile("../../web/src/releases/desktop.json")
	if err != nil {
		t.Fatal(err)
	}
	var data struct {
		Platforms map[string]struct{ Ticket map[string]string }
	}
	if json.Unmarshal(raw, &data) != nil || len(data.Platforms) != 2 {
		t.Fatal("bad desktop metadata")
	}
	s, err := server.New(server.Config{DataDir: t.TempDir(), InviteCode: "download-test"}, fstest.MapFS{"index.html": {Data: []byte("entry")}, "game-load-manifest.json": {Data: append(append([]byte(`{"desktop":`), raw...), '}')}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	handler := s.Handler()
	for _, platform := range []string{"macos-aarch64", "windows-x86_64", "unknown"} {
		result := httptest.NewRecorder()
		handler.ServeHTTP(result, httptest.NewRequest(http.MethodGet, "/desktop/stable/"+platform+"/latest.json", nil))
		if platform == "unknown" {
			if result.Code != 404 {
				t.Fatal(result.Code)
			}
			continue
		}
		var ticket map[string]string
		if result.Code != 200 || result.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(result.Body.Bytes(), &ticket) != nil || ticket["signature"] != data.Platforms[platform].Ticket["signature"] || ticket["payload"] != data.Platforms[platform].Ticket["payload"] {
			t.Fatal("desktop ticket mismatch")
		}
	}
}
