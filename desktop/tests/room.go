package main

import (
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	gomoku "github.com/k0ngk0ng/wire-board/games/gomoku/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

type uncached struct {
	http.ResponseWriter
}

type testFiles struct {
	fs.FS
	update string
}

func (d testFiles) Open(name string) (fs.File, error) {
	if name == "game-load-manifest.json" {
		if f, err := os.Open(filepath.Join(filepath.Dir(d.update), "version.json")); err == nil {
			return f, nil
		}
	}
	if name == "gomoku/v1/audio/place.wav" {
		if f, err := os.Open(d.update); err == nil {
			return f, nil
		}
	}
	return d.FS.Open(name)
}

func (w uncached) WriteHeader(code int) {
	w.Header().Set("Cache-Control", "no-store")
	w.ResponseWriter.WriteHeader(code)
}

func (w uncached) Write(b []byte) (int, error) {
	w.Header().Set("Cache-Control", "no-store")
	return w.ResponseWriter.Write(b)
}

func main() {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	defer listener.Close()
	module := gomoku.Module()
	module.DefaultAutoFullscreen = true
	app, err := server.New(server.Config{
		ClientLoading:  true,
		RequireLibrary: true,
		Modules:        []gameapi.Module{module},
		DataDir:        os.Args[1],
		InviteCode:     "desktop-only",
	}, testFiles{os.DirFS(os.Args[2]), filepath.Join(os.Args[1], "new-place.wav")})
	if err != nil {
		panic(err)
	}
	defer app.Close()
	mux := http.NewServeMux()
	mux.Handle("/", app.Handler())
	mux.Handle("GET /api/games/gomoku/content", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		app.Handler().ServeHTTP(w, r)
	}))
	mux.HandleFunc("POST /api/desktop-test", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "http://"+r.Host {
			http.Error(w, "wrong origin", 403)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
		if err != nil {
			http.Error(w, "invalid report", 400)
			return
		}
		fmt.Println(string(body))
		payload, err := os.ReadFile(filepath.Join(os.Args[1], "stage.json"))
		if err != nil {
			http.Error(w, "no stage", 404)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(payload)
	})
	mux.Handle("/desktop/", http.StripPrefix("/desktop/", http.FileServer(http.Dir(filepath.Join(os.Args[1], "updates")))))
	fmt.Println(listener.Addr().String())
	if err := http.Serve(listener, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Service-Worker") == "script" && strings.HasPrefix(r.URL.Path, "/assets/resident-worker-") {
			if _, err := os.Stat(filepath.Join(os.Args[1], "block-worker-update")); err == nil {
				fmt.Println("blocked", r.URL.Path)
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
		}
		if r.Method == "GET" && r.URL.Path != "/api/ws" {
			fmt.Println("get", r.URL.Path)
			if !strings.HasPrefix(r.URL.Path, "/api/") {
				w = uncached{w}
			}
		}
		mux.ServeHTTP(w, r)
	})); err != nil {
		panic(err)
	}
}
