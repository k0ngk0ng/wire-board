package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func pipelineFixture(t *testing.T, base []byte, version, test string, identity ...string) []byte {
	t.Helper()
	p, err := studio.ReadProject(base)
	if err != nil {
		t.Fatal(err)
	}
	var picture bytes.Buffer
	if png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 4, 4))) != nil {
		t.Fatal("cover")
	}
	prefix := "games/" + p.Meta.Source
	file := prefix + "/assets/public/" + p.Meta.Source + "/studio/show.png"
	p.Meta.Version = version
	if len(identity) == 2 {
		p.Meta.ID, p.Meta.Title = identity[0], identity[1]
	}
	p.Meta.Cover = file
	p.Meta.Artwork = map[string]studio.Artwork{file: {License: "MITNC-1.0", Bytes: picture.Len(), Digest: studio.Digest(picture.Bytes())}}
	if version == "1.0.2" {
		p.Meta.Cover = ""
		p.Meta.Artwork = nil
	} else {
		p.Files[file] = picture.Bytes()
	}
	p.Files["studio.json"], _ = json.Marshal(p.Meta)
	p.Files[prefix+"/web/score.ts"] = []byte("export const score=7")
	p.Files[prefix+"/web/boss-notice.test.ts"] = []byte("import test from 'node:test';import assert from 'node:assert/strict';import {score} from './score.ts';test('score',()=>assert.equal(score," + test + "))")
	var raw bytes.Buffer
	z := zip.NewWriter(&raw)
	for k, v := range p.Files {
		f, err := z.Create(k)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write(v); err != nil {
			t.Fatal(err)
		}
	}
	if z.Close() != nil {
		t.Fatal("ZIP")
	}
	return raw.Bytes()
}

func TestStudioRealtimeQueue(t *testing.T) {
	spec := studio.Spec{ID: "realtime", Source: "realtime", Title: "即时测试", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "即时", Guide: "按方向键移动", Players: []int{2}, Options: json.RawMessage("{}")}
	data, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for name, body := range map[string]string{"studio.json": string(data), "LICENSE": "license", "games/realtime/server/module.go": "package server", "games/realtime/web/module.tsx": "export default {}", "games/realtime/web/catalog.tsx": "export default {}"} {
		f, e := z.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = io.WriteString(f, body); e != nil {
			t.Fatal(e)
		}
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	catalog, err := json.Marshal([]studio.Template{{Spec: spec, Digest: studio.Digest(buf.Bytes()), Bytes: buf.Len()}})
	if err != nil {
		t.Fatal(err)
	}
	for file, data := range map[string][]byte{"catalog.json": catalog, "realtime.zip": buf.Bytes()} {
		if err = os.WriteFile(filepath.Join(dir, file), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	cfg := Config{StudioCatalog: dir, DataDir: t.TempDir(), InviteCode: "test-invite", StudioToken: strings.Repeat("p", 48), StudioActions: strings.Repeat("w", 48)}
	app, err := New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	server := httptest.NewServer(app.Handler())
	defer server.Close()
	c := newClient(t, server.URL)
	c.register("实时作者")
	post := func(raw []byte, want int) {
		t.Helper()
		resp, e := c.client.Post(server.URL+"/api/studio/queue/"+studio.Digest(raw), "application/zip", bytes.NewReader(raw))
		if e != nil {
			t.Fatal(e)
		}
		defer resp.Body.Close()
		body, e := io.ReadAll(resp.Body)
		if e != nil || resp.StatusCode != want {
			t.Fatalf("%d %s %v", resp.StatusCode, body, e)
		}
	}
	post(buf.Bytes(), 400)
	packageData := pipelineFixture(t, buf.Bytes(), "1.0.0", "7", "realtime_sample", "测试实时工程")
	post(packageData, 400)
	project, err := studio.ReadProject(packageData)
	if err != nil {
		t.Fatal(err)
	}
	measured, _, _ := measuredStudioFixture()
	project.Meta.Prediction = true
	project.Meta.Fluency = measured.Meta.Fluency
	project.Files["studio.json"], err = json.Marshal(project.Meta)
	if err != nil {
		t.Fatal(err)
	}
	var declared bytes.Buffer
	archive := zip.NewWriter(&declared)
	for name, content := range project.Files {
		file, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = file.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err = archive.Close(); err != nil {
		t.Fatal(err)
	}
	packageData = declared.Bytes()
	post(packageData, 202)
	post(packageData, 202)
	var count int
	if err = app.db.QueryRow("SELECT COUNT(*) FROM studio_jobs WHERE state='queued' AND hash=?", studio.Digest(packageData)).Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
}

func TestStudioRealtimeRoomClock(t *testing.T) {
	app := &Server{cfg: Config{DataDir: t.TempDir()}}
	for _, failure := range []string{"", "deadline", "timer"} {
		m := realtimeFixture(true, time.Second, 0, failure)
		rt := &studio.Runtime{Meta: studio.Spec{Players: []int{4}, Options: json.RawMessage("{}")}, Code: studio.Digest([]byte("isolated-realtime")), Module: m}
		err := app.checkStudioRoom(t.Context(), rt)
		if (err == nil) != (failure == "") {
			t.Errorf("clock %q: %v", failure, err)
		}
	}
}

func TestStudioRealtimeActivity(t *testing.T) {
	m := realtimeFixture(true, time.Second, 0, "")
	count := 0
	m.IsPlayerInput = func(c gameapi.Context, last gameapi.Match, a json.RawMessage) bool {
		count++
		return c.Actor == 0 && bytes.Contains(last.Data, []byte(`"inputs":[0,0,0,0]`)) && string(a) == `{"drive":1}`
	}
	m.AcceptStale = func(_ gameapi.Context, _ gameapi.Match, a json.RawMessage) bool { return string(a) == `{"drive":1}` }
	s := &studio.Slot{}
	s.Activate(&studio.Runtime{Code: studio.Digest([]byte("legacy")), Module: m})
	f := newRealtimeTable(t, s.Module(), false)
	room := f.s.rooms[f.id]
	now := time.Now()
	room.recordPlayerActivity(now.Add(-time.Minute))
	room.Version++
	before := room.LastActiveMS
	for _, tc := range []struct {
		raw                       string
		delta, status, classified int
		active                    bool
	}{
		{`{"drive":2}`, -1, 409, 0, false},
		{`{"drive":2}`, 0, 400, 0, false},
		{`{"drive":1,"idle":true}`, 0, 200, 1, false},
		{`{"drive":1}`, -1, 200, 2, true},
		{`{"drive":1}`, 0, 200, 3, true},
	} {
		msg := streamInput{Nonce: randomID(12), Action: json.RawMessage(tc.raw), Version: room.Version + tc.delta}
		next, _, status, e := f.s.prepareRealtimeInput(room, s, User{ID: room.Seats[0].ID}, msg, now, now)
		if status != tc.status || (e == nil) != (status == 200) || count != tc.classified || room.LastActiveMS != before {
			t.Fatal(tc, status, e, count)
		}
		if next != nil && (next.LastActiveMS == now.UnixMilli()) != tc.active {
			t.Fatal(tc, next.LastActiveMS)
		}
	}
}

func TestStudioPipeline(t *testing.T) {
	image := os.Getenv("STUDIO_TEST_IMAGE")
	if image == "" {
		t.Skip("isolated runner required")
	}
	work := t.TempDir()
	cfg := Config{DataDir: work, ClientLoading: true, InviteCode: "queue-invite", AdminUsername: "Inspector", AdminPassword: "reviewer-test-1234", StudioToken: strings.Repeat("p", 48), StudioActions: strings.Repeat("w", 48), StudioCatalog: os.Getenv("STUDIO_CATALOG")}
	var app *Server
	var host *httptest.Server
	start := func() {
		var err error
		app, err = New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio-pipeline")}})
		if err != nil {
			t.Fatal(err)
		}
		host = httptest.NewServer(app.Handler())
	}
	start()
	defer func() { host.Close(); app.Close() }()
	customer := func() *http.Client { jar, _ := cookiejar.New(nil); return &http.Client{Jar: jar} }
	api := func(client *http.Client, route string, body any, auth string, expected int) []byte {
		t.Helper()
		raw, ok := body.([]byte)
		if !ok {
			raw, _ = json.Marshal(body)
		}
		method := "POST"
		if body == nil {
			method = "GET"
			raw = nil
		}
		req, _ := http.NewRequest(method, host.URL+"/api/"+route, bytes.NewReader(raw))
		if auth != "" {
			req.Header.Set("Authorization", "Bearer "+auth)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		content, _ := io.ReadAll(res.Body)
		if res.StatusCode != expected {
			t.Fatalf("%s got %d, want %d", route, res.StatusCode, expected)
		}
		return content
	}
	user, other, admin := customer(), customer(), customer()
	source, err := os.ReadFile(filepath.Join(cfg.StudioCatalog, "turnbased.zip"))
	if err != nil {
		t.Fatal(err)
	}
	original := source
	source = pipelineFixture(t, original, "1.0.0", "7")
	hash := studio.Digest(source)
	post := "studio/queue/" + hash
	token := cfg.StudioActions
	api(user, post, source, "", 401)
	api(user, "studio/progress", nil, "", 401)
	api(user, "studio/ci/ready", nil, "bad", 404)
	api(user, "studio/ci/ready", nil, token, 204)
	for client, name := range map[*http.Client]string{user: "Owner", other: "Visitor"} {
		api(client, "register", map[string]string{"name": name, "password": "tester-888", "invite": cfg.InviteCode}, "", 200)
	}
	if !bytes.Contains(api(user, "studio/templates", nil, "", 200), []byte("github")) {
		t.Fatal("no desktop pipeline")
	}
	api(user, "studio/queue/"+strings.Repeat("b", 64), source, "", 409)
	api(user, "studio/queue/"+studio.Digest(original), original, "", 400)
	api(user, "studio/check", source, "", 503)
	conflict := func(id, title string, status int) {
		t.Helper()
		copy := pipelineFixture(t, original, "1.0.0", "7", id, title)
		api(other, "studio/queue/"+studio.Digest(copy), copy, "", status)
	}
	for _, title := range []string{"三国杀", "三 国　杀", "三\u200b国杀"} {
		conflict("borrowed", title, 409)
	}
	conflict("sanguosha", "独立发布", 403)
	conflict("ugc_turnbased", "独立发布", 403)
	copy, err := studio.ReadProject(source)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if !bytes.Contains(api(user, post, source, "", 202), []byte("queued")) {
			t.Fatal("queue receipt")
		}
	}
	api(other, post, source, "", 403)
	conflict("another", copy.Meta.Title, 409)
	progress := func(want string) {
		t.Helper()
		b := api(user, "studio/progress", nil, "", 200)
		var result struct {
			User  string
			Items []struct{ Project, Status, Title, Version, Digest string }
		}
		if json.Unmarshal(b, &result) != nil || result.User != "Owner" || len(result.Items) < 1 || result.Items[0].Status != want || result.Items[0].Project != "turnbased" || result.Items[0].Title == "" || result.Items[0].Version == "" || len(result.Items[0].Digest) != 64 {
			t.Fatal("invalid progress", want, string(b))
		}
		for _, key := range []string{"source", "report", "compiled", "lease", "owner", "identity"} {
			if bytes.Contains(b, []byte(`"`+key+`":`)) {
				t.Fatal("sensitive fields", key)
			}
		}
		if bytes.Contains(api(other, "studio/progress", nil, "", 200), []byte(hash)) {
			t.Fatal("private record leaked")
		}
	}
	progress("queued")
	history := "studio/entries?project=turnbased"
	if bytes.Contains(api(other, history, nil, "", 200), []byte(hash)) {
		t.Fatal("private queue exposed")
	}
	if _, err := app.db.Exec("ALTER TABLE studio_jobs DROP COLUMN title"); err != nil {
		t.Fatal(err)
	}
	host.Close()
	app.Close()
	start()
	progress("queued")
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("queued")) {
		t.Fatal("queue lost on restart")
	}
	api(user, "studio/ci/ready", nil, token, 200)
	const claim = "studio/ci/claim"
	api(other, claim, struct{}{}, "", 404)
	var ticket pipelineTicket
	if json.Unmarshal(api(other, claim, struct{}{}, token, 200), &ticket) != nil || !bytes.Equal(source, ticket.Source) || !bytes.Equal(original, ticket.Template) {
		t.Fatal("wrong source")
	}
	api(other, claim, struct{}{}, token, 204)
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("running")) {
		t.Fatal("missing running status")
	}
	progress("running")
	result := "studio/ci/result/" + ticket.ID
	invalid := pipelineResult{Lease: ticket.Lease, Digest: hash}
	api(other, result, invalid, "", 404)
	api(other, result, invalid, token, 409)
	invalid.Lease = "bad"
	invalid.Reason = "fake"
	api(other, result, invalid, token, 409)
	invalid.Lease = ticket.Lease
	if _, err := app.db.Exec("UPDATE studio_jobs SET expires=1"); err != nil {
		t.Fatal(err)
	}
	api(other, result, invalid, token, 409)
	api(other, claim, struct{}{}, token, 200)
	api(other, result, invalid, token, 409)
	if _, err := app.db.Exec("UPDATE studio_jobs SET expires=1"); err != nil {
		t.Fatal(err)
	}
	docker := studio.Docker{Image: image, Work: t.TempDir()}
	ran, err := RunStudioJob(context.Background(), host.URL, token, docker)
	if err != nil || !ran {
		var diagnostic string
		if app.db.QueryRow("SELECT reason FROM studio_jobs WHERE hash=?", hash).Scan(&diagnostic) == nil {
			t.Log(diagnostic)
		}
		t.Fatal("isolated verification failed", err)
	}
	api(other, result, invalid, token, 409)
	api(other, claim, struct{}{}, token, 204)
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("pending")) {
		t.Fatal("result never queued for review")
	}
	progress("pending")
	blocked := pipelineFixture(t, original, "1.1.0", "7")
	api(user, "studio/queue/"+studio.Digest(blocked), blocked, "", 409)
	api(user, post, source, "", 200)
	api(other, "studio/source/"+hash, nil, "", 403)
	if !bytes.Equal(api(user, "studio/source/"+hash, nil, "", 200), source) {
		t.Fatal("changed archive")
	}
	api(admin, "login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, "", 200)
	decision := map[string]any{"digest": hash, "approve": true}
	api(user, "studio/review/"+hash, decision, "", 403)
	conflict("another", copy.Meta.Title, 409)
	storageExec(t, app, "UPDATE user_controls SET role='admin' WHERE user_id IN (SELECT id FROM users WHERE name IN ('Owner','Visitor'))")
	checkPermission := func(client *http.Client, want bool) {
		t.Helper()
		var response struct {
			Items []struct {
				CanReview *bool
				Digest    string
			}
		}
		if json.Unmarshal(api(client, "studio/entries", nil, "", 200), &response) != nil || len(response.Items) != 1 || response.Items[0].Digest != hash || response.Items[0].CanReview == nil || *response.Items[0].CanReview != want {
			t.Fatal("review rights")
		}
	}
	checkPermission(user, false)
	checkPermission(other, true)
	checkPermission(admin, true)
	api(user, "studio/review/"+hash, decision, "", 403)
	api(user, "studio/review/"+hash, map[string]any{"digest": hash, "approve": false, "reason": "退回"}, "", 403)
	storageExec(t, app, "UPDATE user_controls SET role='player' WHERE role='admin'")
	api(other, "studio/review/"+hash, decision, "", 403)
	storageExec(t, app, "UPDATE user_controls SET role='admin' WHERE user_id=(SELECT id FROM users WHERE name='Visitor')")
	api(other, "studio/review/"+hash, decision, "", 200)
	storageExec(t, app, "UPDATE user_controls SET role='player' WHERE role='admin'")
	api(admin, "studio/review/"+hash, decision, "", 409)
	conflict("another", copy.Meta.Title, 409)
	conflict("ugc_turnbased", "独立发布", 403)
	progress("published")
	if !bytes.Contains(api(other, "store", nil, "", 200), []byte("ugc_turnbased")) {
		t.Fatal("approved game not activated")
	}
	if !bytes.Contains(api(user, post, source, "", 200), []byte("published")) {
		t.Fatal("duplicate after approval")
	}
	if live, err := RunStudioJob(context.Background(), host.URL, token, docker); err != nil || live {
		t.Fatal("unexpected duplicate")
	}
	host.Close()
	app.Close()
	start()
	if slot := app.workshop.slots["ugc_turnbased"]; slot == nil || slot.Current().Code != hash {
		t.Fatal("active version not loaded")
	}
	if !bytes.Contains(api(user, history, nil, "", 200), []byte(`"relationship":"owner"`)) || !bytes.Contains(api(other, history, nil, "", 200), []byte(`"relationship":"taken"`)) {
		t.Fatal("ownership")
	}
	next := pipelineFixture(t, original, "1.0.1", "8")
	api(other, "studio/queue/"+studio.Digest(next), next, "", 403)
	api(user, "studio/queue/"+studio.Digest(next), next, "", 202)
	ran, err = RunStudioJob(context.Background(), host.URL, token, docker)
	if !ran || err == nil || !bytes.Contains(api(user, history, nil, "", 200), []byte("failed")) {
		t.Fatal("failing assertion bypassed")
	}
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("published")) {
		t.Fatal("publication missing on restart")
	}
	progress("failed")
	firstPicture := api(other, "studio/cover/"+hash, nil, "", 200)
	update := pipelineFixture(t, original, "1.0.2", "7")
	revision := studio.Digest(update)
	api(other, "studio/queue/"+revision, update, "", 403)
	api(user, "studio/queue/"+revision, update, "", 202)
	ran, err = RunStudioJob(context.Background(), host.URL, token, docker)
	if !ran || err != nil {
		t.Fatal("update without new artwork", err)
	}
	api(admin, "studio/review/"+revision, map[string]any{"digest": revision, "approve": true}, "", 200)
	if !bytes.Equal(update, api(user, "studio/source/"+revision, nil, "", 200)) {
		t.Fatal("source changed during inheritance")
	}
	for range 2 {
		if !bytes.Equal(api(other, "studio/cover/"+revision, nil, "", 200), firstPicture) {
			t.Fatal("cover not retained")
		}
		if !bytes.Contains(api(other, "store", nil, "", 200), []byte(revision)) {
			t.Fatal("cover version not active")
		}
		host.Close()
		app.Close()
		start()
	}
	api(user, "studio/activate/"+hash, map[string]string{"current": revision}, "", 200)
	api(user, "studio/activate/"+revision, map[string]string{"current": hash}, "", 200)
	if !bytes.Equal(api(other, "studio/cover/"+revision, nil, "", 200), firstPicture) {
		t.Fatal("rollback broke cover")
	}

}
