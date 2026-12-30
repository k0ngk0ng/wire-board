package main

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/production"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

//go:embed all:web/dist
var assets embed.FS

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	rulesDirectory := os.Getenv("PAL_RULES_DIR")
	if rulesDirectory == "" {
		executable, err := os.Executable()
		if err != nil {
			return err
		}
		rulesDirectory = filepath.Join(filepath.Dir(executable), "pal")
	}
	redalertDirectory := os.Getenv("REDALERT_RULES_DIR")
	if redalertDirectory == "" {
		executable, err := os.Executable()
		if err != nil {
			return err
		}
		redalertDirectory = filepath.Join(filepath.Dir(executable), "redalert")
	}
	registry, err := production.OpenAll(context.Background(), os.DirFS(rulesDirectory), os.DirFS(redalertDirectory))
	if err != nil {
		return err
	}
	defer registry.Close(context.Background())
	dir := os.Getenv("DATA_DIR")
	if dir == "" {
		dir = "data"
	}
	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
	}
	files, err := fs.Sub(assets, "web/dist")
	if err != nil {
		return err
	}
	app, err := server.New(server.Config{
		StudioActions: os.Getenv("STUDIO_ACTIONS_TOKEN"), StudioCatalog: os.Getenv("STUDIO_CATALOG"), StudioDispatch: os.Getenv("STUDIO_DISPATCH_TOKEN"),
		StudioOriginals: os.Getenv("STUDIO_ORIGINALS"),
		StudioURL:       os.Getenv("STUDIO_URL"), StudioToken: os.Getenv("STUDIO_TOKEN"),
		TrustedProxies: os.Getenv("TRUSTED_PROXIES"),
		RequireLibrary: true, ClientLoading: true, Modules: registry.Modules, DataDir: dir, InviteCode: os.Getenv("INVITE_CODE"),
		Origin: os.Getenv("PUBLIC_ORIGIN"), AssetsBaseURL: os.Getenv("ASSETS_BASE_URL"),
		SecureCookie:  os.Getenv("COOKIE_SECURE") == "true",
		AdminUsername: os.Getenv("ADMIN_USERNAME"), AdminPassword: os.Getenv("ADMIN_PASSWORD"),
		AdminExistingUsername: os.Getenv("ADMIN_EXISTING_USERNAME"),
		OSSEndpoint:           os.Getenv("OSS_ENDPOINT"), OSSBucket: os.Getenv("OSS_BUCKET"),
		OSSAccessKeyID: os.Getenv("OSS_ACCESS_KEY_ID"), OSSAccessKeySecret: os.Getenv("OSS_ACCESS_KEY_SECRET"),
		WishImageBaseURL: os.Getenv("WISH_IMAGE_BASE_URL"), WishImagePrefix: os.Getenv("WISH_IMAGE_PREFIX"),
		WishAgentToken: os.Getenv("WISH_AGENT_TOKEN"),
		Version:        os.Getenv("WIRE_BOARD_VERSION"),
	}, files)
	if err != nil {
		return err
	}
	defer app.Close()
	srv := &http.Server{Addr: addr, Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 16384}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	log.Printf("Wire Board is listening on %s", listener.Addr())
	return serve(ctx, srv, listener)
}

// Shutdown closes the listener immediately, but Serve returning does NOT mean
// in-flight requests have completed. Await Shutdown before closing the database.
func serve(ctx context.Context, srv *http.Server, listener net.Listener) error {
	result := make(chan error, 1)
	go func() { result <- srv.Serve(listener) }()
	select {
	case err := <-result:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdown); err != nil {
			_ = srv.Close()
			return err
		}
		return nil
	}
}
