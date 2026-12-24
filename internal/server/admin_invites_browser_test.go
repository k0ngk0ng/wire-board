package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"testing"
	"testing/fstest"
)

func TestAdminInviteBrowserE2E(t *testing.T) {
	if os.Getenv("WIRE_BOARD_INVITE_BROWSER") != "1" {
		t.Skip("explicit invite browser acceptance only")
	}
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", AdminUsername: "InviteRoot", AdminPassword: "invite-root-password-123"}, fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/invite-fixture", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if _, ok := s.needAdmin(w, r); !ok {
			return
		}
		var req struct {
			Fail bool `json:"fail"`
		}
		if !decode(w, r, &req) {
			return
		}
		query := "DROP TRIGGER IF EXISTS invite_browser_failure"
		if req.Fail {
			query = "CREATE TRIGGER invite_browser_failure BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT,'invite-browser-failure'); END"
		}
		if _, err := s.db.Exec(query); err != nil {
			fail(w, 500, "验收故障注入失败")
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
	})
	mux.Handle("/", s.Handler())
	ts := httptest.NewServer(mux)
	defer ts.Close()
	command := exec.Command("node", "--test", "web/tests/admin-invites-browser.test.mjs")
	command.Dir = "../.."
	command.Env = append(os.Environ(), "INVITE_API_URL="+ts.URL)
	command.Stdout, command.Stderr = os.Stdout, os.Stderr
	if err := command.Run(); err != nil {
		t.Fatal(err)
	}
}
