package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"github.com/k0ngk0ng/wire-board/games"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func main() {
	if os.Getenv("STUDIO_DISTRIBUTION_TEST") == "1" {
		root, err := os.Getwd()
		if err != nil {
			log.Fatal(err)
		}
		work := filepath.Join(root, ".local/_common/studio/tmp")
		app, err := server.New(server.Config{DataDir: filepath.Join(work, "distribution-store"), Version: "studio-test", InviteCode: "distribution-local", Modules: games.Modules(), ClientLoading: true}, os.DirFS(filepath.Join(work, "site")))
		if err != nil {
			log.Fatal(err)
		}
		defer app.Close()
		serve(app)
		return
	}
	if os.Getenv("STUDIO_TEST_IMAGE") == "" {
		if err := launchLocal(); err != nil {
			log.Fatal(err)
		}
		return
	}
	root, err := os.Getwd()
	if err != nil {
		log.Fatal(err)
	}
	base := filepath.Join(root, ".local/_common/studio")
	token := sha256.Sum256([]byte(os.Getenv("STUDIO_REVIEW_PASSWORD") + "-isolated-local-test"))
	secret := hex.EncodeToString(token[:])
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	image := os.Getenv("STUDIO_TEST_IMAGE")
	if image == "" || os.Getenv("STUDIO_INVITE") == "" || os.Getenv("STUDIO_REVIEW_PASSWORD") == "" {
		log.Fatal("缺少隔离验证配置")
	}
	worker := http.Server{Handler: studio.Worker(studio.Docker{Image: image, Work: filepath.Join(base, "tmp")}, filepath.Join(base, "catalog"), secret), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if e := worker.Serve(listener); e != nil && e != http.ErrServerClosed {
			log.Print(e)
		}
	}()
	defer worker.Close()
	cfg := server.Config{Version: "studio-dev", DataDir: filepath.Join(base, "tmp", "demo-store"), Modules: games.Modules(), InviteCode: os.Getenv("STUDIO_INVITE"), AdminUsername: "Inspector", AdminPassword: os.Getenv("STUDIO_REVIEW_PASSWORD"), ClientLoading: true, StudioURL: "http://" + listener.Addr().String(), StudioToken: secret}
	if key := os.Getenv("STUDIO_ACTIONS_TOKEN"); key != "" {
		cfg.StudioURL = ""
		cfg.StudioActions = key
		cfg.StudioCatalog = filepath.Join(base, "catalog")
		cfg.DataDir = filepath.Join(base, "tmp", "queue-store")
	}
	app, err := server.New(cfg, os.DirFS(filepath.Join(base, "tmp/site")))
	if err != nil {
		log.Fatal(err)
	}
	defer app.Close()
	serve(app)
}
func serve(app *server.Server) {
	httpListener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("http://" + httpListener.Addr().String())
	host := http.Server{Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second}
	if e := host.Serve(httpListener); e != nil {
		log.Print(e)
	}
}
