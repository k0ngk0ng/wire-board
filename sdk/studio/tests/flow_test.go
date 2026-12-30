package tests

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"github.com/k0ngk0ng/wire-board/games"
	gomoku "github.com/k0ngk0ng/wire-board/games/gomoku/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

type record = map[string]any
type caller struct {
	t      *testing.T
	client *http.Client
	url    *string
}

func (c caller) send(path string, data any, status int) []byte {
	c.t.Helper()
	var content []byte
	method := "GET"
	if data != nil {
		method = "POST"
		if raw, ok := data.([]byte); ok {
			content = raw
		} else {
			content, _ = json.Marshal(data)
		}
	}
	req, _ := http.NewRequest(method, *c.url+"/api/"+path, bytes.NewReader(content))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", *c.url)
	res, err := c.client.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode != status {
		c.t.Fatalf("%s: got %d want %d %s", path, res.StatusCode, status, string(raw[:min(len(raw), 640)]))
	}
	return raw
}
func (c caller) api(path string, data any, status int) record {
	c.t.Helper()
	var r record
	if err := json.Unmarshal(c.send(path, data, status), &r); err != nil {
		c.t.Fatal(err)
	}
	return r
}
func changed(t *testing.T, raw []byte, id, version string, patches ...string) []byte {
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	buffer := new(bytes.Buffer)
	w := zip.NewWriter(buffer)
	cover := "games/gomoku/assets/public/gomoku/studio/thumb.png"
	var picture []byte
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, "/game-covers/gomoku.png") {
			reader, _ := f.Open()
			picture, _ = io.ReadAll(reader)
			reader.Close()
		}
	}
	if len(picture) == 0 {
		t.Fatal("cover missing")
	}
	if version != "1.0.0" {
		coverWriter, _ := w.Create(cover)
		coverWriter.Write(picture)
	}
	for _, f := range z.File {
		r, _ := f.Open()
		v, _ := io.ReadAll(r)
		r.Close()
		switch f.Name {
		case "studio.json":
			var m studio.Spec
			json.Unmarshal(v, &m)
			m.ID = id
			if version != "1.0.0" {
				m.Cover = cover
				m.Artwork = map[string]studio.Artwork{cover: {Bytes: len(picture), Digest: studio.Digest(picture), License: "MITNC-1.0"}}
			}
			m.Title = "云上连珠"
			m.Version = version
			v, _ = json.Marshal(m)
		case "games/gomoku/server/module.go":
			v = bytes.ReplaceAll(v, []byte("无禁手规则"), []byte("云上连珠"))
		case "games/gomoku/web/Board.tsx":
			v = bytes.ReplaceAll(v, []byte("空点"), []byte("云上落点"))
		}
		if f.Name == "games/gomoku/web/Board.tsx" && len(patches) > 0 {
			v = append(v, []byte(patches[0])...)
		}
		item, _ := w.Create(f.Name)
		item.Write(v)
	}
	w.Close()
	return buffer.Bytes()
}
func TestStudioDirect(t *testing.T) {
	image := os.Getenv("STUDIO_TEST_IMAGE")
	if image == "" {
		t.Skip("requires approved isolated compiler")
	}
	data := t.TempDir()
	key := strings.Repeat("a", 48)
	broker := httptest.NewServer(studio.Worker(studio.Docker{Image: image, Work: t.TempDir()}, os.Getenv("STUDIO_CATALOG"), key))
	defer broker.Close()
	cfg := server.Config{DataDir: data, Modules: []gameapi.Module{gomoku.Module()}, InviteCode: "studio-fixture", AdminUsername: "Inspector", AdminPassword: "reviewer-fixture-123", StudioURL: broker.URL, StudioToken: key, ClientLoading: true}
	var app *server.Server
	var ts *httptest.Server
	var addr string
	start := func() {
		var err error
		app, err = server.New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio-host")}})
		if err != nil {
			t.Fatal(err)
		}
		ts = httptest.NewServer(app.Handler())
		addr = ts.URL
	}
	start()
	defer func() { ts.Close(); app.Close() }()
	person := func(name string) caller {
		jar, _ := cookiejar.New(nil)
		c := caller{t, &http.Client{Jar: jar, Timeout: 180 * time.Second}, &addr}
		if name == "Inspector" {
			c.api("login", record{"name": name, "password": cfg.AdminPassword}, 200)
		} else if name != "" {
			c.api("register", record{"name": name, "password": "author-2026", "invite": cfg.InviteCode}, 200)
		}
		return c
	}
	guest := person("")
	author := person("Creator")
	other := person("OtherPerson")
	admin := person("Inspector")
	base := guest.send("studio/templates/gomoku", nil, 200)
	guest.send("studio/templates/pal", nil, 404)
	duplicate := authorCopy(t, base, "五子棋")
	if result := author.api("studio/check", duplicate, 409); !strings.Contains(fmt.Sprint(result), "project.title") {
		t.Fatal("duplicate was not blocked by name", result)
	}
	raw := changed(t, base, "cloudfive", "1.0.0")
	hash := studio.Digest(raw)
	guest.api("studio/check", raw, 401)
	author.api("studio/check", []byte("bad"), 400)
	author.api("studio/submit/"+hash, raw, 409)
	if bytes.Contains(guest.send("store", nil, 200), []byte("ugc_cloudfive")) {
		t.Fatal("visible before review")
	}
	blocked := author.api("studio/check", changed(t, base, "cloudfive", "1.0.0", "\nwindow.parent.postMessage({}, '*');"), 422)
	if !strings.Contains(fmt.Sprint(blocked), "project.lint") {
		t.Fatal(blocked)
	}
	check := author.api("studio/check", raw, 200)
	if check["digest"] != hash || check["status"] != "checked" {
		t.Fatal(check)
	}
	author.api("studio/activate/"+hash, record{"current": hash}, 409)
	other.api("studio/playtest", record{"mode": "create", "digest": hash}, 403)
	guest.api("studio/playtest", record{"mode": "create", "digest": hash}, 401)
	invite := author.api("studio/playtest", record{"mode": "create", "digest": hash}, 200)
	code := invite["code"].(string)
	if len(code) < 16 || invite["digest"] != hash {
		t.Fatal("missing private invite")
	}
	client := func(who caller, mode string, status int, values ...record) record {
		data := record{"mode": mode, "code": code}
		if len(values) > 0 {
			for k, v := range values[0] {
				data[k] = v
			}
		}
		return who.api("studio/playtest", data, status)
	}
	other.api("studio/playtest", record{"mode": "join", "code": "bad"}, 404)
	client(other, "state", 403)
	other.send("studio/frame/"+hash, nil, 404)
	client(other, "join", 200)
	client(other, "join", 200)
	client(admin, "join", 409)
	client(other, "stop", 403)
	other.send("studio/source/"+hash, nil, 403)
	other.send("studio/frame/"+hash, nil, 200)
	state := func(c caller) record { return client(c, "state", 200)["room"].(record) }
	if state(author)["you"] == state(other)["you"] {
		t.Fatal("shared seat")
	}
	for i := 0; i < 2; i++ {
		a, b := author, other
		if !state(a)["game"].(record)["data"].(record)["canPlace"].(bool) {
			a, b = b, a
		}
		current := state(a)
		view := current["game"].(record)["data"].(record)
		act := record{"version": current["version"], "action": record{"type": "place", "x": 7 + i, "y": 7, "round": view["round"], "ply": view["ply"]}}
		client(b, "action", 409, act)
		client(a, "action", 200, act)
		client(a, "action", 409, act)
		if state(b)["version"] != float64(i+2) {
			t.Fatal("action not shared")
		}
	}
	client(author, "stop", 200)
	client(other, "state", 404)
	other.send("studio/frame/"+hash, nil, 404)
	author.api("studio/submit/"+hash, base, 409)
	other.api("studio/submit/"+hash, raw, 403)
	other.send("studio/source/"+hash, nil, 403)
	guest.send("studio/frame/"+hash, nil, 404)
	author.api("studio/submit/"+hash, raw, 200)
	for _, check := range []struct {
		person caller
		path   string
		count  int
	}{{admin, "studio/entries", 1}, {admin, "studio/entries?project=cloudfive", 0}, {author, "studio/entries?project=other", 0}, {author, "studio/entries?project=cloudfive", 1}} {
		if len(check.person.api(check.path, nil, 200)["items"].([]any)) != check.count {
			t.Fatal("author history scope", check.path)
		}
	}
	if !bytes.Equal(admin.send("studio/source/"+hash, nil, 200), raw) {
		t.Fatal("modified during upload")
	}
	approve := record{"approve": true, "digest": hash}
	author.api("studio/review/"+hash, approve, 403)
	admin.api("studio/review/"+hash, record{"approve": true, "digest": strings.Repeat("0", 64)}, 409)
	admin.api("studio/review/"+hash, approve, 200)
	if !bytes.Contains(guest.send("store", nil, 200), []byte("ugc_cloudfive")) {
		t.Fatal("not visible")
	}
	cover := guest.send("studio/cover/"+hash, nil, 200)
	if !bytes.HasPrefix(cover, []byte{137, 80, 78, 71}) {
		t.Fatal("missing original template cover")
	}
	frameBytes := guest.send("studio/frame/"+hash, nil, 200)
	if !bytes.Equal(frameBytes, guest.send("studio/frame/"+hash, nil, 200)) || !bytes.Contains(frameBytes, []byte("Content-Security-Policy")) {
		t.Fatal("not isolated")
	}
	content := guest.api("games/ugc_cloudfive/content", nil, 200)
	file := content["files"].([]any)[0].(record)
	if file["mime"] != "application/json" || !strings.HasPrefix(file["url"].(string), "/studio-games/") {
		t.Fatal("invalid desktop content")
	}
	body, err := guest.client.Get(addr + file["url"].(string))
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := io.ReadAll(body.Body)
	body.Body.Close()
	if studio.Digest(payload) != file["sha256"] || len(payload) != int(file["bytes"].(float64)) || !json.Valid(payload) {
		t.Fatal("invalid cached document")
	}
	shell := guest.send("studio/shell/"+hash, nil, 200)
	if len(shell) > 4096 || !bytes.Contains(shell, []byte("receive-project")) {
		t.Fatal("invalid bootstrap")
	}
	makeRoom := func(c caller) record {
		return c.api("rooms", record{"kind": "ugc_cloudfive", "name": "测试", "capacity": 2}, 201)
	}
	room := makeRoom(author)
	cmd := func(c caller, name string, extra record, status int) {
		old := author.api("state", nil, 200)["room"].(record)
		req := record{"version": old["version"], "nonce": fmt.Sprintf("test-%d", time.Now().UnixNano()), "type": name}
		for k, v := range extra {
			req[k] = v
		}
		c.api("rooms/"+room["id"].(string), req, status)
	}
	cmd(other, "join", nil, 200)
	cmd(author, "ready", nil, 200)
	cmd(other, "ready", nil, 200)
	cmd(author, "start", nil, 200)
	snapshot := func(c caller) record { return c.api("state", nil, 200)["room"].(record) }
	gate := snapshot(author)["loading"].(record)
	for _, c := range []caller{author, other} {
		body := record{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": "test-window"}
		cmd(c, "load_begin", body, 200)
		cmd(c, "load_ready", body, 200)
	}
	roomState := func(c caller) record { return snapshot(c)["game"].(record)["data"].(record) }
	for _, c := range []caller{author, other} {
		s := roomState(c)
		v := s["view"].(record)
		if s["digest"] != hash || s["frameHash"] != file["sha256"] || s["frameSize"] != file["bytes"] {
			t.Fatal("unbound release")
		}
		if v["canPlace"] == true {
			cmd(c, "action", record{"action": record{"type": "place", "x": 7, "y": 7, "round": v["round"], "ply": v["ply"]}}, 200)
			break
		}
	}
	if roomState(author)["view"].(record)["ply"] != float64(1) {
		t.Fatal(roomState(author))
	}
	other.api("studio/check", changed(t, base, "cloudfive", "1.0.1"), 403)
	author.api("studio/check", changed(t, base, "cloudfive", "0.9.0"), 409)
	next := changed(t, base, "cloudfive", "1.0.1")
	updated := studio.Digest(next)
	author.api("studio/check", next, 200)
	author.api("studio/submit/"+updated, next, 200)
	admin.api("studio/review/"+updated, record{"approve": true, "digest": updated}, 200)
	if roomState(author)["digest"] != hash {
		t.Fatal("switched active room")
	}
	ts.Close()
	app.Close()
	start()
	if roomState(author)["digest"] != hash || roomState(author)["view"].(record)["ply"] != float64(1) {
		t.Fatal("restart did not restore original game")
	}
	if !bytes.Contains(guest.send("store", nil, 200), []byte(updated)) {
		t.Fatal("new version not active")
	}
	switchVersion := func(who caller, to, from string, status int) {
		who.api("studio/activate/"+to, record{"current": from}, status)
	}
	switchVersion(other, hash, updated, 403)
	switchVersion(author, hash, hash, 409)
	switchVersion(author, hash, updated, 200)
	if !bytes.Contains(guest.send("store", nil, 200), []byte(hash)) {
		t.Fatal("rollback failed")
	}
	ts.Close()
	app.Close()
	start()
	active := guest.api("games/ugc_cloudfive/content", nil, 200)
	if active["build"] != hash || roomState(author)["digest"] != hash || roomState(author)["view"].(record)["ply"] != float64(1) {
		t.Fatal("rollback not durable", active)
	}
	if !bytes.Contains(author.send("studio/entries", nil, 200), []byte(`"active":true`)) {
		t.Fatal("no live version")
	}
	if !bytes.Contains(author.send("studio/entries?project=cloudfive", nil, 200), []byte(updated)) {
		t.Fatal("cold version missing from history")
	}
	switchVersion(author, updated, hash, 200)
	if roomState(author)["digest"] != hash || guest.api("games/ugc_cloudfive/content", nil, 200)["build"] != updated {
		t.Fatal("rollback replaced old game")
	}
	t.Log("raw ZIP", hash, "upgraded", updated, "old game retained, previously running server accepted new game without a restart")
}

func authorCopy(t *testing.T, raw []byte, title string) []byte {
	t.Helper()
	p, err := studio.ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	p.Meta.ID = "author_" + p.Meta.Source
	p.Meta.Title = title
	p.Files["studio.json"], _ = json.Marshal(p.Meta)
	var data bytes.Buffer
	zw := zip.NewWriter(&data)
	for name, b := range p.Files {
		f, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write(b); err != nil {
			t.Fatal(err)
		}
	}
	if err = zw.Close(); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}
func TestPublicTemplatesOnHost(t *testing.T) {
	if os.Getenv("STUDIO_HOST_MATRIX") != "yes" {
		t.Skip("requires isolated full catalog")
	}
	key := strings.Repeat("k", 48)
	broker := httptest.NewServer(studio.Worker(studio.Docker{Image: os.Getenv("STUDIO_TEST_IMAGE"), Work: t.TempDir()}, os.Getenv("STUDIO_CATALOG"), key))
	defer broker.Close()
	cfg := server.Config{DataDir: t.TempDir(), Modules: games.Modules(), InviteCode: "test-templates", ClientLoading: true, StudioURL: broker.URL, StudioToken: key}
	app, err := server.New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio-host")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	site := httptest.NewServer(app.Handler())
	defer site.Close()
	jar, _ := cookiejar.New(nil)
	author := caller{t, &http.Client{Jar: jar, Timeout: 200 * time.Second}, &site.URL}
	author.api("register", record{"name": "Creator", "password": "author-test-fixture", "invite": cfg.InviteCode}, 200)
	listing := author.api("studio/templates", nil, 200)
	passed := 0
	for _, item := range listing["templates"].([]any) {
		row := item.(record)
		if row["limitation"] != "" {
			continue
		}
		id := row["source"].(string)
		if t.Run(id, func(t *testing.T) {
			c := author
			c.t = t
			raw := authorCopy(t, c.send("studio/templates/"+id, nil, 200), "验收作品 "+id)
			proof := c.api("studio/check", raw, 200)
			r := proof["report"].(record)
			if proof["status"] != "checked" || r["sha256"] != studio.Digest(raw) || len(r["checks"].([]any)) < 13 {
				t.Fatal("invalid receipt")
			}
			t.Logf("source=%s sha256=%s moves=%v seats=%v checks=%v", id, r["sha256"], r["moves"], r["seats"], r["checks"])
		}) {
			passed++
		}
	}
	if passed < 8 {
		t.Fatalf("expected six complete projects and two starters, got %d", passed)
	}
}

func TestStudioWithoutWorker(t *testing.T) {
	app, err := server.New(server.Config{DataDir: t.TempDir(), InviteCode: "distribution-local", Modules: []gameapi.Module{gomoku.Module()}}, fstest.MapFS{"index.html": {Data: []byte("studio-host")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	site := httptest.NewServer(app.Handler())
	defer site.Close()
	guest := caller{t, site.Client(), &site.URL}
	result := guest.api("studio/templates", nil, 200)
	if result["online"] != false || !strings.Contains(fmt.Sprint(result["available"]), "gomoku") || strings.Contains(fmt.Sprint(result["available"]), "nineball") {
		t.Fatal(result)
	}
	guest.send("studio/templates/kit.zip", nil, 404)
}
