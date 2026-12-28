package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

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
	hash := studio.Digest(source)
	post := "studio/queue/" + hash
	token := cfg.StudioActions
	api(user, post, source, "", 401)
	api(user, "studio/ci/ready", nil, "bad", 404)
	api(user, "studio/ci/ready", nil, token, 204)
	for client, name := range map[*http.Client]string{user: "Owner", other: "Visitor"} {
		api(client, "register", map[string]string{"name": name, "password": "tester-888", "invite": cfg.InviteCode}, "", 200)
	}
	if !bytes.Contains(api(user, "studio/templates", nil, "", 200), []byte("github")) {
		t.Fatal("no desktop pipeline")
	}
	api(user, "studio/queue/"+strings.Repeat("b", 64), source, "", 409)
	api(user, "studio/check", source, "", 503)
	for range 2 {
		if !bytes.Contains(api(user, post, source, "", 202), []byte("queued")) {
			t.Fatal("queue receipt")
		}
	}
	api(other, post, source, "", 403)
	history := "studio/entries?project=turnbased"
	if bytes.Contains(api(other, history, nil, "", 200), []byte(hash)) {
		t.Fatal("private queue exposed")
	}
	host.Close()
	app.Close()
	start()
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("queued")) {
		t.Fatal("queue lost on restart")
	}
	api(user, "studio/ci/ready", nil, token, 200)
	const claim = "studio/ci/claim"
	api(other, claim, struct{}{}, "", 404)
	var ticket pipelineTicket
	if json.Unmarshal(api(other, claim, struct{}{}, token, 200), &ticket) != nil || !bytes.Equal(source, ticket.Source) || !bytes.Equal(source, ticket.Template) {
		t.Fatal("wrong source")
	}
	api(other, claim, struct{}{}, token, 204)
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("running")) {
		t.Fatal("missing running status")
	}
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
		t.Fatal("isolated verification failed", err)
	}
	api(other, result, invalid, token, 409)
	api(other, claim, struct{}{}, token, 204)
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("pending")) {
		t.Fatal("result never queued for review")
	}
	api(other, "studio/source/"+hash, nil, "", 403)
	if !bytes.Equal(api(user, "studio/source/"+hash, nil, "", 200), source) {
		t.Fatal("changed archive")
	}
	api(admin, "login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, "", 200)
	decision := map[string]any{"digest": hash, "approve": true}
	api(user, "studio/review/"+hash, decision, "", 403)
	api(admin, "studio/review/"+hash, decision, "", 200)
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
	if !bytes.Contains(api(user, history, nil, "", 200), []byte("published")) {
		t.Fatal("publication missing on restart")
	}
}
