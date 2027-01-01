package server

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func evidenceCatalogue(t *testing.T) string {
	t.Helper()
	p, _, _ := measuredStudioFixture()
	p.Meta.ID, p.Meta.Title, p.Meta.Version = "realtime", "即时证据模板", "1.0.0"
	p.Meta.API, p.Meta.Protocol, p.Meta.License = 1, 1, "MITNC-1.0"
	p.Meta.Description, p.Meta.Guide, p.Meta.Options = "证据测试", "按方向移动", json.RawMessage("{}")
	meta, _ := json.Marshal(p.Meta)
	var archive bytes.Buffer
	w := zip.NewWriter(&archive)
	for name, body := range map[string]string{"studio.json": string(meta), "LICENSE": "license", "games/realtime/server/module.go": "package server", "games/realtime/web/module.tsx": "export default {}", "games/realtime/web/catalog.tsx": "export default {}"} {
		file, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(file, body); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	catalog, _ := json.Marshal([]studio.Template{{Spec: p.Meta, Digest: studio.Digest(archive.Bytes()), Bytes: archive.Len()}})
	for name, data := range map[string][]byte{"catalog.json": catalog, "realtime.zip": archive.Bytes()} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestStudioFailureEvidenceHTTP(t *testing.T) {
	catalog, data := evidenceCatalogue(t), t.TempDir()
	legacy, err := sql.Open("sqlite", filepath.Join(data, "wire-board.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, err = legacy.Exec(`CREATE TABLE studio_jobs(id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,project TEXT NOT NULL,version TEXT NOT NULL,state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',source BLOB,created INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,lease TEXT NOT NULL DEFAULT '',expires INTEGER NOT NULL DEFAULT 0)`)
	if err != nil || legacy.Close() != nil {
		t.Fatal(err)
	}
	cfg := Config{DataDir: data, StudioCatalog: catalog, StudioToken: strings.Repeat("p", 48), StudioActions: strings.Repeat("w", 48), InviteCode: "test-invite", AdminUsername: "EvidenceAdmin", AdminPassword: "evidence-test-1234"}
	app, err := New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	host := httptest.NewServer(app.Handler())
	defer host.Close()
	author, other, admin := newClient(t, host.URL), newClient(t, host.URL), newClient(t, host.URL)
	author.register("证据作者")
	other.register("另一作者")
	admin.post("/api/login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, 200)
	base, err := os.ReadFile(filepath.Join(catalog, "realtime.zip"))
	if err != nil {
		t.Fatal(err)
	}
	source := pipelineFixture(t, base, "1.0.0", "7", "evidence_game", "流畅度证据游戏")
	hash := studio.Digest(source)
	queue := func() pipelineTicket {
		t.Helper()
		response, err := author.client.Post(host.URL+"/api/studio/queue/"+hash, "application/zip", bytes.NewReader(source))
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
		if response.StatusCode != 202 {
			t.Fatal("queue", response.StatusCode)
		}
		request, _ := http.NewRequest("POST", host.URL+"/api/studio/ci/claim", strings.NewReader("{}"))
		request.Header.Set("Authorization", "Bearer "+cfg.StudioActions)
		claim, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer claim.Body.Close()
		var ticket pipelineTicket
		if claim.StatusCode != 200 || json.NewDecoder(claim.Body).Decode(&ticket) != nil {
			t.Fatal("claim", claim.StatusCode)
		}
		return ticket
	}
	finish := func(ticket pipelineTicket, measurement *studio.FluencyReport, want int) {
		t.Helper()
		_, out, _ := measuredStudioFixture()
		out.Digest, out.Program, out.Board = hash, []byte("not-published"), []byte("not-published")
		measurement.Identity = out.Identity()
		body, _ := json.Marshal(pipelineResult{Lease: ticket.Lease, Digest: hash, Reason: "fluency.response P95=120000µs，预算≤50000µs", Output: out, Realtime: true, Fluency: measurement})
		request, _ := http.NewRequest("POST", host.URL+"/api/studio/ci/result/"+ticket.ID, bytes.NewReader(body))
		request.Header.Set("Authorization", "Bearer "+cfg.StudioActions)
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != want {
			raw, _ := io.ReadAll(response.Body)
			t.Fatalf("finish=%d want=%d %s", response.StatusCode, want, raw)
		}
	}
	project, _ := studio.ReadProject(source)
	_, _, report := measuredStudioFixture()
	report.Source, report.Scenario = hash, project.Meta.Fluency.Digest()
	report.Cases[0].Events[0].PixelUS += 100001
	report.Samples = report.SampleDigest()
	ticket := queue()
	finish(ticket, report, 204)
	var state, digest string
	var saved []byte
	if err = app.db.QueryRow("SELECT state,evidence,evidence_hash FROM studio_jobs WHERE hash=?", hash).Scan(&state, &saved, &digest); err != nil || state != "failed" || len(saved) == 0 || studio.Digest(saved) != digest {
		t.Fatal("failed measurement was discarded", state, err)
	}
	if bytes.Contains(saved, []byte(cfg.StudioActions)) || bytes.Contains(saved, []byte(cfg.StudioToken)) {
		t.Fatal("credential entered evidence")
	}
	get := func(client *http.Client, want int) []byte {
		t.Helper()
		response, err := client.Get(host.URL + "/api/studio/evidence/" + hash)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, _ := io.ReadAll(response.Body)
		if response.StatusCode != want {
			t.Fatalf("download=%d want=%d %s", response.StatusCode, want, body)
		}
		if want == 200 && (response.Header.Get("Cache-Control") != "private, no-store" || studio.Digest(body) != digest || !strings.Contains(response.Header.Get("Content-Disposition"), "attachment")) {
			t.Fatal("private evidence integrity or cache policy lost")
		}
		return body
	}
	get(http.DefaultClient, 401)
	get(other.client, 404)
	get(author.client, 200)
	get(admin.client, 200)
	_, progress := author.request("GET", "/api/studio/progress", nil)
	rawProgress, _ := json.Marshal(progress)
	if !bytes.Contains(rawProgress, []byte(`"evidence":true`)) || bytes.Contains(rawProgress, []byte(`"frames"`)) || bytes.Contains(rawProgress, []byte(`"before"`)) {
		t.Fatal("progress must expose only a lightweight evidence reference", string(rawProgress))
	}
	var owner string
	if err = app.db.QueryRow("SELECT id FROM users WHERE name='证据作者'").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	_, approvedOutput, approved := measuredStudioFixture()
	approvedOutput.Digest = hash
	approved.Source, approved.Identity, approved.Scenario = hash, approvedOutput.Identity(), project.Meta.Fluency.Digest()
	fullProof := app.studioMeasuredProof(project, approvedOutput, 3, owner, false, approved)
	if len(fullProof) == 0 {
		t.Fatal("proof fixture was invalid")
	}
	storageExec(t, app, "INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,'checked',?,?,?,x'00',0)", hash, project.Meta.ID, project.Meta.Version, project.Meta.Title, owner, approvedOutput.Identity(), fullProof, source)
	for _, client := range []*testClient{author, admin} {
		_, listing := client.request("GET", "/api/studio/entries", nil)
		raw, _ := json.Marshal(listing)
		if !bytes.Contains(raw, []byte(`"evidence":true`)) || !bytes.Contains(raw, []byte(`"project":"evidence_game"`)) || !bytes.Contains(raw, []byte(`"author":"证据作者"`)) || bytes.Contains(raw, []byte(`"frames"`)) {
			t.Fatal("review listing lost private failure reference or loaded raw samples")
		}
	}
	var preserved []byte
	if err = app.db.QueryRow("SELECT report FROM studio_builds WHERE hash=?", hash).Scan(&preserved); err != nil || !bytes.Equal(preserved, fullProof) || !app.validStudioProof(project, approvedOutput, preserved, owner, false) {
		t.Fatal("summary listing changed the sealed proof", err)
	}
	storageExec(t, app, "DELETE FROM studio_builds WHERE hash=?", hash)
	storageExec(t, app, "UPDATE studio_jobs SET evidence=? WHERE hash=?", append(bytes.Clone(saved), 'x'), hash)
	get(author.client, 500)
	storageExec(t, app, "UPDATE studio_jobs SET evidence=? WHERE hash=?", saved, hash)
	ticket = queue()
	var remains int
	if err = app.db.QueryRow("SELECT length(coalesce(evidence,x'')) FROM studio_jobs WHERE hash=?", hash).Scan(&remains); err != nil || remains != 0 {
		t.Fatal("retry retained old failed evidence", remains, err)
	}
	oversized := append(bytes.Clone(saved), bytes.Repeat([]byte(" "), 8<<20)...)
	var large studio.FluencyReport
	_ = json.Unmarshal(saved, &large)
	large.Cases[0].Events[0].Trial.Before = oversized
	finish(ticket, &large, 409)
	wrong := *report
	wrong.Source = strings.Repeat("c", 64)
	finish(ticket, &wrong, 409)
	finish(ticket, report, 204)
	get(author.client, 200)
	var pending int
	if err = app.db.QueryRow("SELECT count(*) FROM studio_builds WHERE status='pending'").Scan(&pending); err != nil || pending != 0 {
		t.Fatal("failure was signed as a passing publication", pending, err)
	}
}
