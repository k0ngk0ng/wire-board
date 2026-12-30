package server

import (
	"context"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	starfort "github.com/k0ngk0ng/wire-board/games/starfort/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioPublication(t *testing.T) {
	dir := os.Getenv("STUDIO_PUBLICATION_FIXTURE")
	if dir == "" {
		t.Skip("requires approved private Starfort fixture")
	}
	read := func(name string) []byte {
		t.Helper()
		v, e := os.ReadFile(filepath.Join(dir, name))
		if e != nil {
			t.Fatal(e)
		}
		return v
	}
	source, compiled, identity := read("original.zip"), read("compiled.json"), string(read("identity"))
	p, out, err := studioArtifact(source, compiled, studio.Digest(source), identity)
	if err != nil || p.Meta.Source != "starfort" || p.Meta.Version != "1.0.2" {
		t.Fatal("wrong release", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	rt, err := loadPublication(ctx, p, out)
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	t.Log("running isolated full matches")
	probe, err := studio.Probe(ctx, rt)
	if err != nil {
		t.Fatal(err)
	}
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", AdminUsername: "Inspector", AdminPassword: "reviewer-test-1234", StudioToken: strings.Repeat("z", 48), StudioActions: strings.Repeat("y", 48), StudioCatalog: os.Getenv("STUDIO_CATALOG")}
	site := os.DirFS("../../.local/_common/studio/tmp/site")
	start := func() (*Server, *httptest.Server) {
		t.Helper()
		app, e := New(cfg, site)
		if e != nil {
			t.Fatal(e)
		}
		ts := httptest.NewServer(app.Handler())
		t.Cleanup(func() { ts.Close(); app.Close() })
		return app, ts
	}
	browser := func(ts *httptest.Server, phase string) {
		t.Helper()
		t.Log("browser", phase)
		cmd := exec.Command("node", "../../sdk/studio/tests/publication.mjs", ts.URL, phase)
		if log, e := cmd.CombinedOutput(); e != nil {
			t.Fatalf("%v: %s", e, log)
		}
	}
	app, ts := start()
	t.Log("checking real room lifecycle", probe.Moves)
	if e := app.checkStudioRoom(ctx, rt); e != nil {
		t.Fatal(e)
	}
	var owner string
	if e := app.db.QueryRow("SELECT user_id FROM user_controls WHERE role='superadmin'").Scan(&owner); e != nil {
		t.Fatal(e)
	}
	seed := func(status string) {
		proof := app.studioProof(p, out, probe.Moves, owner, true)
		storageExec(t, app, "INSERT INTO studio_builds(hash,project,title,version,owner,status,report,identity,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)", p.Digest, p.Meta.ID, p.Meta.Title, p.Meta.Version, owner, status, proof, identity, source, compiled, time.Now().Unix())
	}
	seed("pending")
	admin := newClient(t, ts.URL)
	admin.post("/api/login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, 200)
	route := "/api/studio/review/" + p.Digest
	decision := map[string]any{"digest": p.Digest, "approve": true}
	storageExec(t, app, "UPDATE studio_builds SET report='{}'")
	admin.post(route, decision, 409)
	storageExec(t, app, "UPDATE studio_builds SET report=?", app.studioProof(p, out, probe.Moves, owner, true))
	admin.post(route, map[string]any{"digest": p.Digest, "reason": "试退回"}, 200)
	storageExec(t, app, "DELETE FROM studio_builds WHERE status='rejected'")
	seed("pending")
	browser(ts, "review")
	admin.post(route, decision, 409)
	var audit int
	if e := app.db.QueryRow("SELECT COUNT(*) FROM admin_audit WHERE actor=? AND action IN ('studio_published','studio_rejected')", owner).Scan(&audit); e != nil || audit != 2 {
		t.Fatal("missing audit", e)
	}
	ts.Close()
	app.Close()
	cfg.RequireLibrary = true
	cfg.ClientLoading = true
	app, ts = start()
	browser(ts, "standalone")
	ts.Close()
	app.Close()
	cfg.RequireLibrary = false
	cfg.ClientLoading = false
	cfg.Modules = []gameapi.Module{starfort.Module()}
	cfg.DataDir = t.TempDir()
	app, ts = start()
	old := newClient(t, ts.URL)
	old.register("老玩家")
	old.post("/api/rooms", map[string]any{"kind": "starfort", "capacity": 1}, 201)
	old.command(current(old), "ready", nil, 200)
	old.command(current(old), "start", nil, 200)
	oldID := current(old)["id"].(string)
	var otherID string
	if e := app.db.QueryRow("SELECT user_id FROM user_controls WHERE role='superadmin'").Scan(&owner); e != nil {
		t.Fatal(e)
	}
	other := newClient(t, ts.URL)
	other.register("副本玩家")
	if e := app.db.QueryRow("SELECT id FROM users WHERE name='副本玩家'").Scan(&otherID); e != nil {
		t.Fatal(e)
	}
	seed("published")
	duplicate, err := loadPublication(ctx, p, out)
	if err != nil {
		t.Fatal(err)
	}
	app.mu.Lock()
	app.installRuntime(duplicate)
	app.mu.Unlock()
	priorUser := newClient(t, ts.URL)
	priorUser.register("副本旧局")
	priorUser.post("/api/rooms", map[string]any{"kind": p.Meta.Kind(), "capacity": 1}, 201)
	priorUser.command(current(priorUser), "ready", nil, 200)
	priorUser.command(current(priorUser), "start", nil, 200)
	priorRoomID := current(priorUser)["id"]
	storageExec(t, app, "INSERT INTO studio_active(project,hash) VALUES(?,?)", p.Meta.ID, p.Digest)
	storageExec(t, app, "CREATE TABLE library_games(user_id TEXT NOT NULL,kind TEXT NOT NULL,source TEXT NOT NULL,acquired INTEGER NOT NULL,PRIMARY KEY(user_id,kind))")
	storageExec(t, app, "INSERT INTO library_games VALUES(?,?,'free',1)", otherID, p.Meta.Kind())
	ts.Close()
	app.Close()
	cfg.RequireLibrary = true
	cfg.ClientLoading = true
	for _, invalid := range []string{"starfort=" + strings.Repeat("0", 64), "other=" + p.Digest, "starfort=" + p.Digest + ",starfort=" + p.Digest} {
		cfg.StudioOriginals = invalid
		if bad, e := New(cfg, site); e == nil {
			bad.Close()
			t.Fatal("invalid binding accepted")
		}
	}
	cfg.StudioOriginals = "starfort=" + p.Digest
	for pass := range 2 {
		if pass == 1 {
			cfg.StudioOriginals = ""
		}
		app, ts = start()
		old.base, other.base, priorUser.base = ts.URL, ts.URL, ts.URL
		previous := current(priorUser)
		if previous["id"] != priorRoomID || previous["kind"] != "starfort" || previous["game"].(map[string]any)["data"].(map[string]any)["digest"] != p.Digest {
			t.Fatal("second entry lost its room")
		}
		for actor, want := range map[string]string{owner: "owner", otherID: "taken"} {
			if relation, e := app.studioRelationship(actor, p.Meta.ID); e != nil || relation != want {
				t.Fatal("wrong successor", e)
			}
		}
		if !slices.Contains(app.availableGames(), "starfort") || slices.Contains(app.availableGames(), p.Meta.Kind()) || !app.library.owned[otherID]["starfort"] {
			t.Fatal("duplicate or lost purchase")
		}
		if code, _ := other.request("GET", "/api/games/"+p.Meta.Kind()+"/content", nil); code != 404 {
			t.Fatal("duplicate still addressable", code)
		}
		if code, data := other.request("GET", "/api/games/starfort/content", nil); code != 200 || data["build"] != p.Digest || !strings.HasPrefix(data["version"].(string), "1.0.2+") {
			t.Fatal("wrong content", code)
		}
		if pass == 0 {
			for _, enabled := range []bool{true, false} {
				room := current(old)
				old.post("/api/rooms/"+oldID, map[string]any{"type": "autoplay", "nonce": randomID(12), "enabled": enabled, "version": room["version"]}, 200)
			}
			prior := current(old)
			data := prior["game"].(map[string]any)["data"].(map[string]any)
			if prior["id"] != oldID || data["digest"] != nil || data["epoch"] == nil {
				t.Fatal("old room reinterpreted")
			}
			old.command(prior, "action", map[string]any{"type": "ready", "epoch": data["epoch"]}, 200)
			if current(old)["version"] == prior["version"] {
				t.Fatal("old room stalled")
			}
			browser(ts, "bound")
		}
		var locked int
		if err := app.db.QueryRow("SELECT count(*) FROM rooms WHERE json_extract(snapshot,'$.kind')='starfort' AND json_extract(snapshot,'$.module.data.digest')=?", p.Digest).Scan(&locked); err != nil || locked < 3 {
			t.Fatal("new rooms were not pinned", locked, err)
		}
		ts.Close()
		app.Close()
	}
	t.Log("verified original and pinned rooms", p.Meta.Version, p.Digest[:12], probe.Moves)
}

func TestStudioTitleConflicts(t *testing.T) {
	app, _ := setupServer(t)
	for _, name := range []string{"Ｓｔａｒ １", "sTar\u200b1", "ＳＴＡＲ1"} {
		app.gameNames["taken"] = "Star1"
		app.hiddenGames["taken"] = true
		m := studio.Spec{ID: "newgame", Title: name}
		if app.checkStudioTitle(m) == nil {
			t.Fatal("allowed duplicate", name)
		}
		m.Title = "Star 2"
		if err := app.checkStudioTitle(m); err != nil {
			t.Fatal(err)
		}
	}
}

func TestStudioReviewPermissions(t *testing.T) {
	for _, v := range []struct {
		role, actor string
		allowed     bool
	}{{"player", "a", false}, {"admin", "a", false}, {"admin", "b", true}, {"superadmin", "a", true}, {"superadmin", "b", true}, {"unknown", "b", false}} {
		if canReviewStudio(v.role, v.actor, "a") != v.allowed {
			t.Fatalf("role %s actor %s", v.role, v.actor)
		}
	}
}
