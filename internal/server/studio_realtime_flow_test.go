package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioRealtimePublishedRoom(t *testing.T) {
	if os.Getenv("STUDIO_REALTIME_FLOW") != "1" {
		t.Skip("requires local Chromium, Playwright Core and web dependencies")
	}
	base := realtimeFlowCatalog(t)
	cfg := Config{DataDir: t.TempDir(), StudioCatalog: base, StudioToken: randomID(32), StudioActions: randomID(32), ClientLoading: true, InviteCode: "test-invite", AdminUsername: "Inspector", AdminPassword: randomID(12)}
	var app *Server
	var ts *httptest.Server
	start := func() {
		var err error
		app, err = New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio-realtime-flow")}})
		if err != nil {
			t.Fatal(err)
		}
		stopBotTicker(app)
		ts = httptest.NewServer(app.Handler())
	}
	stop := func() { ts.Close(); app.Close() }
	start()
	defer func() { stop() }()
	author, guest, admin := newClient(t, ts.URL), newClient(t, ts.URL), newClient(t, ts.URL)
	author.register("即时作者")
	guest.register("即时玩家")
	admin.post("/api/login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, 200)
	api := func(client *testClient, path string, body any, bearer string, want int) []byte {
		t.Helper()
		data, ok := body.([]byte)
		if !ok {
			data, _ = json.Marshal(body)
		}
		method := http.MethodPost
		if body == nil {
			method = http.MethodGet
			data = nil
		}
		req, err := http.NewRequest(method, ts.URL+"/api/studio/"+path, bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		res, err := client.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != want {
			t.Fatalf("%s: got %d want %d %v %.180s", path, res.StatusCode, want, err, b)
		}
		return b
	}
	approve := func(version string) string {
		t.Helper()
		raw := realtimeFlowRelease(t, base, version)
		id := studio.Digest(raw)
		api(author, "queue/"+id, raw, "", 202)
		api(guest, "queue/"+id, raw, "", 403)
		var ticket pipelineTicket
		if err := json.Unmarshal(api(guest, "ci/claim", struct{}{}, cfg.StudioActions, 200), &ticket); err != nil || !bytes.Equal(raw, ticket.Source) || ticket.Digest != id {
			t.Fatalf("wrong worker input: %v", err)
		}
		api(guest, "ci/claim", struct{}{}, cfg.StudioActions, 204)
		path := "ci/result/" + ticket.ID
		api(guest, path, pipelineResult{Lease: ticket.Lease, Digest: id}, cfg.StudioActions, 409)
		result := realtimeFlowWorker(t, app, ticket)
		api(guest, path, result, cfg.StudioActions, 204)
		api(guest, path, pipelineResult{Lease: ticket.Lease, Digest: id}, cfg.StudioActions, 409)
		if !bytes.Equal(raw, api(author, "source/"+id, nil, "", 200)) {
			t.Fatal("submission was replaced")
		}
		decision := map[string]any{"digest": id, "approve": true}
		api(author, "review/"+id, decision, "", 403)
		api(admin, "review/"+id, decision, "", 200)
		t.Logf("approved local fixture %s %s, rebuilt %s, probe moves %d", version, id, result.Rebuilt, result.Moves)
		return id
	}
	const kind = "ugc_flow_race"
	active := func(want string, locked ...string) {
		t.Helper()
		status, content := author.request("GET", "/api/games/"+kind+"/content", nil)
		if status != 200 || content["build"] != want {
			t.Fatalf("wrong active build: %d %+v", status, content)
		}
		var index gameContent
		if json.Unmarshal(flowJSON(t, content), &index) != nil || len(index.Files) != 1+len(locked) {
			t.Fatalf("unbound frame: %v", index)
		}
		for i, id := range append([]string{want}, locked...) {
			file := index.Files[i]
			if !strings.HasPrefix(file.Path, "/studio-games/"+id+"/") || file.Owned != (i == 0) || i > 0 && file.SHA256 == index.Files[0].SHA256 {
				t.Fatalf("incorrect active or pinned payload: %v", file)
			}
			response, e := guest.client.Get(ts.URL + file.Path)
			if e != nil {
				t.Fatal(e)
			}
			defer response.Body.Close()
			b, e := io.ReadAll(response.Body)
			if e != nil || response.StatusCode != 200 || !json.Valid(b) || int64(len(b)) != file.Bytes || studio.Digest(b) != file.SHA256 {
				t.Fatalf("published payload mismatch: %d %v", response.StatusCode, e)
			}
		}
		if !app.moduleSnapshot(kind).Realtime || app.moduleSnapshot(kind).Prepare == nil {
			t.Fatal("studio capabilities missing")
		}
	}
	before := approve("1.0.0")
	active(before)
	if !bytes.Contains(api(author, "try/"+before, map[string]string{"mode": "start"}, "", 422), []byte("桌面工作室")) {
		t.Fatal("legacy preview accepted realtime game")
	}
	if !bytes.Contains(api(author, "playtest", map[string]string{"mode": "create", "digest": before}, "", 403), []byte("桌面工作室")) {
		t.Fatal("legacy playtest accepted realtime game")
	}
	room := author.post("/api/rooms", map[string]any{"name": "四人计时", "kind": kind, "capacity": 4}, 201)
	guest.command(room, "join", nil, 200)
	for range 2 {
		author.command(current(author), "add_bot", nil, 200)
	}
	prep := map[string]any{"arena": 7}
	guest.command(current(guest), "prepare", prep, 400)
	author.command(current(author), "prepare", prep, 200)
	readyPlayerDataRoom(author, guest)
	author.command(current(author), "start", nil, 200)
	gate := loadInfo(t, author)
	for _, client := range []*testClient{author, guest} {
		for _, step := range []string{"load_begin", "load_ready"} {
			status, reply := loadingCommand(client, current(client), step, gate["token"].(string), gate["build"].(string), "local-client")
			if status != 200 {
				t.Fatalf("loading %s: %d %v", step, status, reply)
			}
		}
	}
	expect := func(actor *testClient, digest string, positions [4]int) {
		t.Helper()
		raw, err := json.Marshal(current(actor)["game"].(map[string]any)["data"])
		var state struct {
			Digest string
			View   struct {
				Arena    int
				Position [4]int
			}
		}
		if err != nil || json.Unmarshal(raw, &state) != nil || state.Digest != digest || state.View.Arena != 7 || state.View.Position != positions {
			t.Fatalf("expected %s %v, got %s", digest, positions, raw)
		}
	}
	tick := func() {
		t.Helper()
		app.mu.Lock()
		defer app.mu.Unlock()
		state := app.rooms[room["id"].(string)]
		at := time.UnixMilli(state.Module.SystemDeadline)
		now := time.Now()
		app.expireRealtimeModuleTimers(now.Add(at.Sub(state.gameNow(now))))
	}
	expect(author, before, [4]int{})
	move := map[string]any{"type": "move", "count": 1, "step": 0}
	author.command(current(author), "action", move, 200)
	author.command(current(author), "action", move, 400)
	tick()
	expect(guest, before, [4]int{1, 0, 1, 1})
	after := approve("1.0.1")
	active(after, before)
	expect(author, before, [4]int{1, 0, 1, 1})
	stop()
	start()
	author.base, guest.base, admin.base = ts.URL, ts.URL, ts.URL
	active(after, before)
	expect(author, before, [4]int{1, 0, 1, 1})
	api(guest, "activate/"+before, map[string]string{"current": after}, "", 403)
	api(author, "activate/"+before, map[string]string{"current": after}, "", 200)
	active(before)
	api(author, "activate/"+after, map[string]string{"current": before}, "", 200)
	active(after, before)
	for n := 0; n < 12 && current(author)["status"] == "playing"; n++ {
		tick()
	}
	finished := current(guest)
	if finished["status"] != "finished" {
		t.Fatalf("match did not settle: %+v", finished)
	}
	expect(author, before, [4]int{1, 0, 8, 8})
	var count int
	if err := app.db.QueryRow("SELECT COUNT(*) FROM match_history").Scan(&count); err != nil || count != 1 {
		t.Fatal("settlement count", count, err)
	}
	author.command(current(author), "rematch", nil, 200)
	readyPlayerDataRoom(author, guest)
	author.command(current(author), "start", nil, 200)
	expect(guest, after, [4]int{})
	active(after)
	t.Log("prepared arena 7, two humans and two bots, pinned through update/restart/rollback, settled once; rematch selected latest")
}

func flowRead(t *testing.T, file string) []byte {
	t.Helper()
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
func flowWrite(t *testing.T, name string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, data, 0600); err != nil {
		t.Fatal(err)
	}
}
func flowJSON(t *testing.T, obj any) []byte {
	t.Helper()
	b, e := json.Marshal(obj)
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func flowZip(t *testing.T, p *studio.Project) []byte {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	p.Files["studio.json"] = flowJSON(t, p.Meta)
	for _, name := range slices.Sorted(maps.Keys(p.Files)) {
		w, e := z.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = w.Write(p.Files[name]); e != nil {
			t.Fatal(e)
		}
	}
	if e := z.Close(); e != nil {
		t.Fatal(e)
	}
	return b.Bytes()
}

func realtimeFlowCatalog(t *testing.T) string {
	t.Helper()
	const starters = "../../sdk/studio/starters/"
	p := &studio.Project{Meta: studio.Spec{ID: "realtime", Source: "realtime", Title: "即时移动", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "起点", Guide: "向右", Players: []int{2}, Options: json.RawMessage("{}")}, Files: map[string][]byte{}}
	for name, file := range map[string]string{
		"LICENSE":                              "../../LICENSE",
		"games/realtime/server/module.go":      starters + "realtime/server/module.go.in",
		"games/realtime/server/module_test.go": starters + "harness_test.go.in",
		"games/realtime/web/module.tsx":        starters + "realtime/web/module.tsx",
		"games/realtime/web/catalog.tsx":       starters + "realtime/web/catalog.tsx",
		"AGENTS.md":                            starters + "AGENTS.md", "CLAUDE.md": starters + "CLAUDE.md", "rules/realtime.md": starters + "realtime/rules.md",
	} {
		p.Files[name] = flowRead(t, file)
	}
	base := t.TempDir()
	raw := flowZip(t, p)
	flowWrite(t, filepath.Join(base, "catalog.json"), flowJSON(t, []studio.Template{{Spec: p.Meta, Digest: studio.Digest(raw), Bytes: len(raw)}}))
	flowWrite(t, filepath.Join(base, "realtime.zip"), raw)
	return base
}

func realtimeFlowRelease(t *testing.T, base, version string) []byte {
	t.Helper()
	p, err := studio.ReadProject(flowRead(t, filepath.Join(base, "realtime.zip")))
	if err != nil {
		t.Fatal(err)
	}
	var picture bytes.Buffer
	if err = png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	file := "games/realtime/assets/public/realtime/studio/cover.png"
	p.Meta.ID = "flow_race"
	p.Meta.Title = "四人计时"
	p.Meta.Players = []int{4}
	p.Meta.Version = version
	p.Meta.Cover = file
	p.Meta.Artwork = map[string]studio.Artwork{file: {License: "MITNC-1.0", Digest: studio.Digest(picture.Bytes()), Bytes: picture.Len()}}
	p.Files[file] = picture.Bytes()
	p.Files["games/realtime/server/module.go"] = flowRead(t, "testdata/studio_realtime.go")
	if version == "1.0.1" {
		const server = "games/realtime/server/module.go"
		p.Files[server] = bytes.Replace(p.Files[server], []byte("r.Position[3] >= 8"), []byte("r.Position[3] >= 9"), 1)
	}
	const entry = "games/realtime/web/module.tsx"
	p.Files["games/realtime/web/race.tsx"] = p.Files[entry]
	p.Files[entry] = []byte(`import game from "./race";
import type { PreparationProps } from "../../../web/src/game-api/module";
function Preparation({ prepare, host }: PreparationProps) {
  return <button disabled={!host} onClick={() => prepare({arena:7})}>赛道 8</button>;
}
export default { ...game, Preparation };
`)
	const catalog = "games/realtime/web/catalog.tsx"
	p.Files[catalog] = bytes.ReplaceAll(p.Files[catalog], []byte("Players: 2"), []byte("Players: 4"))
	p.Files[catalog] = bytes.Replace(p.Files[catalog], []byte("即时移动"), []byte(p.Meta.Title+" "+version), 1)
	return flowZip(t, p)
}

func realtimeFlowWorker(t *testing.T, app *Server, ticket pipelineTicket) pipelineResult {
	t.Helper()
	original, e := studio.ReadProject(ticket.Template)
	if e != nil {
		t.Fatal(e)
	}
	p, e := studio.ReadProject(ticket.Source)
	if e != nil {
		t.Fatal(e)
	}
	if e = studio.CheckProject(original, p); e != nil {
		t.Fatal(e)
	}
	if !bytes.Equal(ticket.Source, realtimeFlowRelease(t, app.cfg.StudioCatalog, p.Meta.Version)) {
		t.Fatal("accept only the checked-in test fixture")
	}
	result := pipelineResult{Digest: p.Digest, Lease: ticket.Lease}
	for i := 0; i < 2; i++ {
		dir := t.TempDir()
		for file, data := range p.Files {
			flowWrite(t, filepath.Join(dir, file), data)
		}
		flowWrite(t, filepath.Join(dir, "go.mod"), []byte("module github.com/k0ngk0ng/wire-board\n\ngo 1.26.0\n"))
		names, e := filepath.Glob("../gameapi/*.go")
		if e != nil {
			t.Fatal(e)
		}
		for _, file := range names {
			if !strings.HasSuffix(file, "_test.go") {
				flowWrite(t, filepath.Join(dir, "internal/gameapi", filepath.Base(file)), flowRead(t, file))
			}
		}
		bridge := flowRead(t, "../../sdk/studio/build/bridge.go.in")
		flowWrite(t, filepath.Join(dir, "main.go"), bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte("realtime")))
		run := func(wasm bool, child *exec.Cmd) []byte {
			t.Helper()
			child.Dir = dir
			if wasm {
				child.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
			}
			out, err := child.CombinedOutput()
			if err != nil {
				t.Fatalf("%v %v %s", child.Args, err, out)
			}
			return out
		}
		helper, e := filepath.Abs("../../sdk/studio/tests/realtime-flow.mjs")
		if e != nil {
			t.Fatal(e)
		}
		run(false, exec.CommandContext(t.Context(), "go", "test", "-count=1", "./games/realtime/server"))
		run(true, exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", "rules.wasm", "main.go"))
		tools := run(false, exec.CommandContext(t.Context(), "node", helper, "build"))
		out := studio.Output{Digest: p.Digest, Program: flowRead(t, filepath.Join(dir, "rules.wasm")), Board: flowRead(t, filepath.Join(dir, "frame.js")), Style: flowRead(t, filepath.Join(dir, "frame.css")), Toolchain: "sha256:" + studio.Digest([]byte(runtime.Version()+studio.Digest(bridge)+string(tools)))}
		if i == 0 {
			result.Rebuilt = out.Identity()
		} else if result.Rebuilt != out.Identity() {
			t.Fatal("build differs")
		}
		rt, err := loadPublication(t.Context(), p, out)
		if err != nil {
			t.Fatal(err)
		}
		probe, err := studio.Probe(t.Context(), rt)
		if err != nil || !probe.Realtime || !probe.Preparation || probe.Players != 4 || probe.Moves < 1 {
			t.Fatalf("probe: %v %+v", err, probe)
		}
		frame, _, err := studio.Frame(p, out)
		if err != nil {
			t.Fatal(err)
		}
		flowWrite(t, filepath.Join(dir, "frame.html"), frame)
		flowWrite(t, filepath.Join(dir, "probe.json"), flowJSON(t, probe))
		t.Logf("local fixture device checks: %s", run(false, exec.CommandContext(t.Context(), "node", helper, "render")))
		err = app.checkStudioRoom(t.Context(), rt)
		rt.Close()
		if err != nil {
			t.Fatal(err)
		}
		result.Output = out
		result.Moves = probe.Moves
	}
	result.Room = true
	return result
}
