package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
)

func inviteList(t *testing.T, c *testClient) []any {
	t.Helper()
	code, data := c.request("GET", "/api/admin/invites", nil)
	if code != 200 {
		t.Fatal("invite list unavailable", code)
	}
	return data["invites"].([]any)
}

func inviteRegister(c *testClient, name, code string, status int) map[string]any {
	return c.post("/api/register", map[string]string{"name": name, "password": "test-password-123", "invite": code}, status)
}

func TestAdminInviteGeneratedCodesAndAttribution(t *testing.T) {
	_, ts, root := adminServer(t)
	initial := inviteList(t, root)
	if len(initial) != 1 {
		t.Fatal("default not imported exactly once", len(initial))
	}
	first := initial[0].(map[string]any)
	if first["code"] != "test-invite" || first["enabled"] != true || first["default"] != true || int(first["uses"].(float64)) != 0 {
		t.Fatal("default import mismatch")
	}
	seen := map[string]bool{"test-invite": true}
	var generated map[string]any
	for i := range 3 {
		generated = root.post("/api/admin/invites", map[string]any{}, 201)
		code := generated["code"].(string)
		if !regexp.MustCompile(`^[a-f0-9]{32}$`).MatchString(code) || seen[code] || generated["default"] != false || generated["enabled"] != true {
			t.Fatal("generated code format, identity or state mismatch", i)
		}
		seen[code] = true
	}
	if len(inviteList(t, root)) != 4 {
		t.Fatal("multiple codes were not retained")
	}
	root.post("/api/admin/invites", map[string]string{"code": "manual-code"}, 400)
	player := newClient(t, ts.URL)
	u := inviteRegister(player, "InvitedPlayer", generated["code"].(string), 200)
	id := u["id"].(string)
	user := managed(t, root, id)
	if user["inviteCode"] != generated["code"] || user["inviteId"] != generated["id"] {
		t.Fatal("registration attribution lost")
	}
	for _, item := range inviteList(t, root) {
		v := item.(map[string]any)
		if v["id"] == generated["id"] && int(v["uses"].(float64)) != 1 {
			t.Fatal("usage count mismatch")
		}
	}
	root.post("/api/admin/invites/"+generated["id"].(string), map[string]string{"action": "disable"}, 200)
	inviteRegister(newClient(t, ts.URL), "DisabledInvitePlayer", generated["code"].(string), 403)
	player.post("/api/login", map[string]string{"name": "InvitedPlayer", "password": "test-password-123"}, 200)
	if managed(t, root, id)["inviteCode"] != generated["code"] {
		t.Fatal("disabling removed attribution")
	}
	root.post("/api/admin/invites/"+generated["id"].(string), map[string]string{"action": "enable"}, 200)
	inviteRegister(newClient(t, ts.URL), "EnabledPlayer", generated["code"].(string), 200)
	if managed(t, root, root.state()["user"].(map[string]any)["id"].(string))["inviteCode"] != "" {
		t.Fatal("historical source was fabricated")
	}
	for _, data := range []map[string]any{u, player.state()} {
		raw, _ := json.Marshal(data)
		if strings.Contains(string(raw), generated["code"].(string)) || strings.Contains(string(raw), "inviteCode") {
			t.Fatal("registration source leaked publicly")
		}
	}
}

func TestAdminInviteAuthorizationAndAudit(t *testing.T) {
	_, ts, root := adminServer(t)
	initial := inviteList(t, root)[0].(map[string]any)
	player, anonymous := newClient(t, ts.URL), newClient(t, ts.URL)
	player.register("InviteUnprivileged")
	for _, c := range []*testClient{anonymous, player} {
		want := 403
		if c == anonymous {
			want = 401
		}
		code, _ := c.request("GET", "/api/admin/invites", nil)
		if code != want {
			t.Fatal("list permission", code)
		}
		c.post("/api/admin/invites", map[string]any{}, want)
		c.post("/api/admin/invites/"+initial["id"].(string), map[string]string{"action": "disable"}, want)
	}
	playerID := player.state()["user"].(map[string]any)["id"].(string)
	root.post("/api/admin/users/"+playerID, map[string]string{"action": "role", "role": "admin"}, 200)
	player.post("/api/admin/invites", map[string]any{}, 201)
	inviteRegister(newClient(t, ts.URL), "MissingInvite", "", 403)
	inviteRegister(newClient(t, ts.URL), "UnknownInvite", "unknown-code", 403)
	root.post("/api/admin/invites/missing", map[string]string{"action": "disable"}, 404)
	root.post("/api/admin/invites/"+initial["id"].(string), map[string]string{"action": "delete"}, 400)
	req, _ := http.NewRequest("POST", ts.URL+"/api/admin/invites", strings.NewReader(`{}`))
	req.Header.Set("Origin", "https://evil.example")
	res, err := root.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatal("cross-origin creation allowed")
	}
	root.post("/api/admin/invites", map[string]any{}, 201)
	root.post("/api/admin/invites/"+initial["id"].(string), map[string]string{"action": "disable"}, 200)
	root.post("/api/admin/invites/"+initial["id"].(string), map[string]string{"action": "enable"}, 200)
	_, logs := root.request("GET", "/api/admin/audit", nil)
	actions := map[string]bool{}
	for _, item := range logs["entries"].([]any) {
		actions[item.(map[string]any)["action"].(string)] = true
	}
	for _, action := range []string{"invite_created", "invite_disable", "invite_enable"} {
		if !actions[action] {
			t.Fatal("missing audit action", action)
		}
	}
}

func TestAdminInviteMigrationRestart(t *testing.T) {
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", AdminUsername: "RootKeeper", AdminPassword: "root-test-password-123"}
	files := fstest.MapFS{}
	s, err := New(cfg, files)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	root := newClient(t, ts.URL)
	root.post("/api/login", map[string]string{"name": "RootKeeper", "password": "root-test-password-123"}, 200)
	initial := inviteList(t, root)[0].(map[string]any)
	root.post("/api/admin/invites/"+initial["id"].(string), map[string]string{"action": "disable"}, 200)
	generated := root.post("/api/admin/invites", map[string]any{}, 201)
	ts.Close()
	s.Close()
	for index, configured := range []string{"test-invite", "changed-env-code", ""} {
		cfg.InviteCode = configured
		s, err = New(cfg, files)
		if err != nil {
			t.Fatal("managed database did not restart", index, err)
		}
		ts = httptest.NewServer(s.Handler())
		root = newClient(t, ts.URL)
		root.post("/api/login", map[string]string{"name": "RootKeeper", "password": "root-test-password-123"}, 200)
		codes := inviteList(t, root)
		if len(codes) != 2 {
			t.Fatal("restart imported or removed codes", index, len(codes))
		}
		for _, item := range codes {
			v := item.(map[string]any)
			if v["id"] == initial["id"] && v["enabled"] != false {
				t.Fatal("restart resurrected disabled default")
			}
		}
		inviteRegister(newClient(t, ts.URL), "DisabledOnRestart", "test-invite", 403)
		inviteRegister(newClient(t, ts.URL), "ChangedEnvRejected", "changed-env-code", 403)
		code, _ := newClient(t, ts.URL).request("POST", "/api/register", map[string]string{"name": "PersistedInvite", "password": "test-password-123", "invite": generated["code"].(string)})
		if code != 200 && !(index > 0 && code == 409) {
			t.Fatal("generated code was not retained", index, code)
		}
		ts.Close()
		s.Close()
	}
	if fresh, err := New(Config{DataDir: t.TempDir()}, files); err == nil {
		fresh.Close()
		t.Fatal("fresh database without bootstrap code accepted")
	}
}

func TestAdminInviteRegistrationRollback(t *testing.T) {
	s, ts, root := adminServer(t)
	if _, err := s.db.Exec(`CREATE TRIGGER reject_invite_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'test-session-failure'); END`); err != nil {
		t.Fatal(err)
	}
	inviteRegister(newClient(t, ts.URL), "InviteRollbackPlayer", "test-invite", 500)
	var users, sources int
	s.db.QueryRow("SELECT count(*) FROM users WHERE name='InviteRollbackPlayer'").Scan(&users)
	s.db.QueryRow("SELECT count(*) FROM user_invites").Scan(&sources)
	if users != 0 || sources != 0 {
		t.Fatal("failed registration left user or source", users, sources)
	}
	if _, err := s.db.Exec("DROP TRIGGER reject_invite_session"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`CREATE TRIGGER reject_invite_source BEFORE INSERT ON user_invites BEGIN SELECT RAISE(ABORT,'test-source-failure'); END`); err != nil {
		t.Fatal(err)
	}
	inviteRegister(newClient(t, ts.URL), "InviteRollbackPlayer", "test-invite", 500)
	s.db.QueryRow("SELECT count(*) FROM users WHERE name='InviteRollbackPlayer'").Scan(&users)
	if users != 0 {
		t.Fatal("failed source write left account")
	}
	if _, err := s.db.Exec("DROP TRIGGER reject_invite_source"); err != nil {
		t.Fatal(err)
	}
	inviteRegister(newClient(t, ts.URL), "InviteRollbackPlayer", "test-invite", 200)
	generated := root.post("/api/admin/invites", map[string]any{}, 201)
	inviteRegister(newClient(t, ts.URL), "InviteRollbackPlayer", generated["code"].(string), 409)
	s.db.QueryRow("SELECT count(*) FROM user_invites").Scan(&sources)
	if sources != 1 {
		t.Fatal("duplicate registration changed source")
	}
	if _, err := s.db.Exec(`CREATE TRIGGER reject_invite_audit BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT,'test-audit-failure'); END`); err != nil {
		t.Fatal(err)
	}
	root.post("/api/admin/invites", map[string]any{}, 500)
	root.post("/api/admin/invites/"+generated["id"].(string), map[string]string{"action": "disable"}, 500)
	codes := inviteList(t, root)
	if len(codes) != 2 {
		t.Fatal("failed audit left generated code")
	}
	for _, item := range codes {
		if item.(map[string]any)["enabled"] != true {
			t.Fatal("failed audit left state change")
		}
	}
}

func TestAdminInviteConcurrentDisable(t *testing.T) {
	s, ts, root := adminServer(t)
	generated := root.post("/api/admin/invites", map[string]any{}, 201)
	player := newClient(t, ts.URL)
	var group sync.WaitGroup
	group.Add(2)
	status := 0
	go func() {
		defer group.Done()
		status, _ = player.request("POST", "/api/register", map[string]string{"name": "ConcurrentPlayer", "password": "test-password-123", "invite": generated["code"].(string)})
	}()
	go func() {
		defer group.Done()
		root.post("/api/admin/invites/"+generated["id"].(string), map[string]string{"action": "disable"}, 200)
	}()
	group.Wait()
	if status != 200 && status != 403 {
		t.Fatal("inconsistent concurrent result", status)
	}
	var users, sources int
	s.db.QueryRow("SELECT count(*) FROM users WHERE name='ConcurrentPlayer'").Scan(&users)
	s.db.QueryRow("SELECT count(*) FROM user_invites WHERE invite_id=?", generated["id"]).Scan(&sources)
	if users != sources || status == 200 && users != 1 || status == 403 && users != 0 {
		t.Fatal("concurrent registration was partial", status, users, sources)
	}
	inviteRegister(newClient(t, ts.URL), "AfterDisabledPlayer", generated["code"].(string), 403)
}
