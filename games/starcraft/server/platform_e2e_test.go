package starcraft_test

import (
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	starcraft "github.com/k0ngk0ng/wire-board/games/starcraft/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestHostingPlatform(t *testing.T) {
	if os.Getenv("STARCRAFT_PLATFORM_E2E") != "1" {
		t.Skip("explicit authenticated hosting acceptance")
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	out := os.Getenv("STARCRAFT_PLATFORM_OUTPUT")
	relative, err := filepath.Rel(filepath.Join(root, ".local", "starcraft"), out)
	if err != nil || strings.HasPrefix(relative, "..") || out == "" {
		t.Fatal("output outside game workspace")
	}
	if err = os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(out, "database-")
	if err != nil {
		t.Fatal(err)
	}
	var files fs.FS = fstest.MapFS{"index.html": {Data: []byte("StarCraft authenticated protocol acceptance")}}
	var cdnURL string
	if os.Getenv("STARCRAFT_PLATFORM_WEB") == "1" {
		web := filepath.Join(root, ".local", "starcraft", "platform", "web-dist")
		objects := filepath.Join(root, ".local", "starcraft", "platform", "cdn", "starcraft")
		var requestLock sync.Mutex
		requests := []map[string]any{}
		defer func() {
			requestLock.Lock()
			defer requestLock.Unlock()
			body, _ := json.Marshal(requests)
			if err := os.WriteFile(filepath.Join(out, "cdn-requests.json"), body, 0644); err != nil {
				t.Error(err)
			}
		}()
		mux := http.NewServeMux()
		mux.Handle("/bga/starcraft/", http.StripPrefix("/bga/starcraft/", http.FileServer(http.FS(os.DirFS(objects)))))
		mux.Handle("/bga/", http.StripPrefix("/bga/", http.FileServer(http.FS(os.DirFS(web)))))
		cdn := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
			requestLock.Lock()
			requests = append(requests, map[string]any{"path": request.URL.Path, "at": time.Now().UnixMilli(), "range": request.Header.Get("Range")})
			requestLock.Unlock()
			w.Header().Set("Access-Control-Allow-Origin", "*")
			w.Header().Set("Timing-Allow-Origin", "*")
			mux.ServeHTTP(w, request)
		}))
		defer cdn.Close()
		cdnURL = cdn.URL
		body, _ := json.Marshal(map[string]any{"cdn": cdn.URL})
		if err = os.WriteFile(filepath.Join(out, "cdn.json"), body, 0644); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(2 * time.Minute)
		for {
			if _, err = os.Stat(filepath.Join(out, "build-ready")); err == nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("StarCraft preview build timed out")
			}
			time.Sleep(50 * time.Millisecond)
		}
		files = os.DirFS(web)
	}
	application, err := server.New(server.Config{DataDir: database, InviteCode: "starcraft-acceptance", AdminUsername: "星际验收管理员", AdminPassword: "starcraft-test-password", ClientLoading: true, Modules: []gameapi.Module{starcraft.Module()}}, files)
	if err != nil {
		t.Fatal(err)
	}
	host := httptest.NewServer(application.Handler())
	t.Cleanup(func() { host.Close(); application.Close(); os.RemoveAll(database) })
	body, _ := json.Marshal(map[string]any{"url": host.URL, "cdn": cdnURL})
	if err = os.WriteFile(filepath.Join(out, "server.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	duration := 3 * time.Minute
	if os.Getenv("STARCRAFT_PLATFORM_WEB") == "1" {
		duration = 12 * time.Minute
	}
	limit := time.NewTimer(duration)
	defer limit.Stop()
	for {
		select {
		case <-ticker.C:
			if _, err = os.Stat(filepath.Join(out, "stop")); err == nil {
				return
			}
		case <-limit.C:
			t.Fatal("authenticated hosting acceptance timed out")
		}
	}
}
