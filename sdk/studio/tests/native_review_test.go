package tests

import (
	"context"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestNativeReviewQueue(t *testing.T) {
	base := os.Getenv("STUDIO_NATIVE_QUEUE")
	if base == "" {
		t.Skip("独立桌面验收")
	}
	invite, auth, actions := os.Getenv("STUDIO_INVITE"), os.Getenv("STUDIO_NATIVE_AUTH"), os.Getenv("STUDIO_ACTIONS_TOKEN")
	if !filepath.IsAbs(base) || len(invite) < 18 || len(auth) < 32 || len(actions) < 32 {
		t.Fatal("invalid queue settings")
	}
	app, err := server.New(server.Config{StudioCatalog: filepath.Join(base, "catalog"), DataDir: t.TempDir(), InviteCode: invite, StudioToken: auth, StudioActions: actions}, fstest.MapFS{"index.html": {Data: []byte("studio")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	l, err := net.Listen("tcp", "127.0.0.1:61347")
	if err != nil {
		t.Fatal(err)
	}
	h := http.Server{Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second}
	serving := make(chan error, 1)
	go func() { serving <- h.Serve(l) }()
	defer h.Close()
	if err := os.WriteFile(filepath.Join(base, "ready"), []byte("ready"), 0600); err != nil {
		t.Fatal(err)
	}
	deadline := time.NewTimer(6 * time.Minute)
	defer deadline.Stop()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-deadline.C:
			t.Fatal("queue test timeout")
		case err := <-serving:
			t.Fatal(err)
		case <-tick.C:
			if _, err = os.Stat(filepath.Join(base, "stop")); err == nil {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				if err := h.Shutdown(ctx); err != nil {
					t.Fatal(err)
				}
				return
			}
		}
	}
}
