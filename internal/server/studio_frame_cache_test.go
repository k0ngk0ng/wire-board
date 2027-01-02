package server

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioFrameCacheCoalescesSuccessAndRetainsOriginalFailures(t *testing.T) {
	var cache studioFrameCache
	gate, started := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	build := func() (studioFrameDocument, error) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-gate
		return studioFrameDocument{body: []byte("verified"), policy: "policy"}, nil
	}
	var wait sync.WaitGroup
	for range 12 {
		wait.Go(func() {
			value, err := cache.load("same", build)
			if err != nil || string(value.body) != "verified" || value.policy != "policy" {
				t.Error("changed cached response", err)
			}
		})
	}
	<-started
	close(gate)
	wait.Wait()
	if calls.Load() != 1 {
		t.Fatal("same immutable response was rebuilt", calls.Load())
	}
	failure := errors.New("controlled-invalid-package")
	for range 2 {
		_, err := cache.load("bad", func() (studioFrameDocument, error) { calls.Add(1); return studioFrameDocument{}, failure })
		if err != failure {
			t.Fatal("original failure replaced", err)
		}
	}
	if calls.Load() != 3 {
		t.Fatal("failed validation was cached")
	}
}

func TestStudioFrameCacheBoundsAndServerIsolation(t *testing.T) {
	var cache, independent studioFrameCache
	builds := 0
	build := func() (studioFrameDocument, error) {
		builds++
		return studioFrameDocument{body: make([]byte, 9<<20)}, nil
	}
	for i := range 12 {
		if _, err := cache.load(fmt.Sprint(i), build); err != nil {
			t.Fatal(err)
		}
		if len(cache.entries) > 8 || cache.bytes > 64<<20 {
			t.Fatal("unbounded immutable response retention")
		}
	}
	if _, err := cache.load("0", build); err != nil || builds != 13 {
		t.Fatal("old response was not evicted", err, builds)
	}
	if _, err := independent.load("0", build); err != nil || builds != 14 {
		t.Fatal("response crossed server ownership", err, builds)
	}
	for range 2 {
		_, err := cache.load("large", func() (studioFrameDocument, error) {
			builds++
			return studioFrameDocument{body: make([]byte, 32<<20+1)}, nil
		})
		if err != nil {
			t.Fatal("cache limit changed original request behavior", err)
		}
	}
	if builds != 16 || cache.bytes > 64<<20 {
		t.Fatal("oversized response was retained")
	}
}

func TestStudioFrameCacheHasEightEntriesAndFourPendingKeys(t *testing.T) {
	var cache studioFrameCache
	for i := range 9 {
		if _, err := cache.load(fmt.Sprint(i), func() (studioFrameDocument, error) { return studioFrameDocument{body: []byte("small")}, nil }); err != nil {
			t.Fatal(err)
		}
	}
	if len(cache.entries) != 8 {
		t.Fatal("incorrect entry limit")
	}
	gate, started := make(chan struct{}), make(chan struct{}, 4)
	var wait sync.WaitGroup
	for i := range 4 {
		wait.Go(func() {
			_, err := cache.load("pending"+fmt.Sprint(i), func() (studioFrameDocument, error) {
				started <- struct{}{}
				<-gate
				return studioFrameDocument{body: []byte("pending")}, nil
			})
			if err != nil {
				t.Error(err)
			}
		})
	}
	for range 4 {
		<-started
	}
	cache.mu.Lock()
	count := len(cache.pending)
	cache.mu.Unlock()
	if count != 4 {
		t.Fatal("pending requests were not registered")
	}
	if _, err := cache.load("overflow", func() (studioFrameDocument, error) { return studioFrameDocument{body: []byte("uncached")}, nil }); err != nil {
		t.Fatal(err)
	}
	cache.mu.Lock()
	count = len(cache.pending)
	cache.mu.Unlock()
	if count != 4 {
		t.Fatal("pending cache bound changed original fallback")
	}
	close(gate)
	wait.Wait()
}

func TestStudioFrameCacheRejectsAliasedBuildMemoryAndReleasesPanics(t *testing.T) {
	var cache studioFrameCache
	body := []byte("original")
	if _, err := cache.load("alias", func() (studioFrameDocument, error) { return studioFrameDocument{body: body}, nil }); err != nil {
		t.Fatal(err)
	}
	body[0] = 'x'
	value, err := cache.load("alias", func() (studioFrameDocument, error) {
		t.Fatal("immutable response was rebuilt")
		return studioFrameDocument{}, nil
	})
	if err != nil || string(value.body) != "original" {
		t.Fatal("builder retained mutable cache memory", err)
	}
	func() {
		defer func() {
			if recover() != "controlled-builder-panic" {
				t.Error("builder panic was changed")
			}
		}()
		_, _ = cache.load("panic", func() (studioFrameDocument, error) { panic("controlled-builder-panic") })
	}()
	if _, err := cache.load("panic", func() (studioFrameDocument, error) { return studioFrameDocument{body: []byte("recovered")}, nil }); err != nil {
		t.Fatal("builder panic left a pending key", err)
	}
}

func studioFrameCacheFixture(t *testing.T) ([]byte, studio.Output) {
	t.Helper()
	files := map[string]string{
		"studio.json": `{"id":"demo","source":"demo","title":"缓存测试","version":"1.0.0","api":1,"protocol":1,"license":"MITNC-1.0","description":"验证画面","players":[2],"options":{},"guide":"测试画面"}`,
		"LICENSE":     "license", "games/demo/server/module.go": "package demo", "games/demo/web/module.tsx": "export default {}", "games/demo/web/catalog.tsx": "export default {}",
	}
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	keys := make([]string, 0, len(files))
	for name := range files {
		keys = append(keys, name)
	}
	slices.Sort(keys)
	for _, name := range keys {
		value := files[name]
		file, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(file, value); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	raw := archive.Bytes()
	return raw, studio.Output{Digest: studio.Digest(raw), Toolchain: "sha256:" + strings.Repeat("a", 64), Program: []byte("rules"), Board: []byte("window.cacheFixture=true"), Style: []byte("body{color:white}")}
}

func TestStudioFrameCacheActualHTTPPreservesBindingStatusAndPermissions(t *testing.T) {
	app, host := setupServer(t)
	author, other := newClient(t, host.URL), newClient(t, host.URL)
	author.register("缓存作者")
	other.register("缓存访客")
	var owner string
	if err := app.db.QueryRow("SELECT id FROM users WHERE name=?", "缓存作者").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	raw, output := studioFrameCacheFixture(t)
	compiled, err := json.Marshal(output)
	if err != nil {
		t.Fatal(err)
	}
	_, err = app.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, output.Digest, "demo", "1.0.0", "缓存测试", owner, "published", output.Identity(), []byte("{}"), raw, compiled, 0)
	if err != nil {
		t.Fatal(err)
	}
	project, err := studio.ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := studio.Payload(project, output)
	if err != nil {
		t.Fatal(err)
	}
	request := func(client *http.Client, path string, status int) ([]byte, http.Header) {
		t.Helper()
		response, err := client.Get(host.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, err := io.ReadAll(response.Body)
		if err != nil || response.StatusCode != status {
			t.Fatalf("GET %s status=%d err=%v body=%s", path, response.StatusCode, err, body)
		}
		return body, response.Header
	}
	frame := "/api/studio/frame/" + output.Digest
	content := fmt.Sprintf("/studio-games/%s/%s/%d/game.json", output.Digest, studio.Digest(payload), len(payload))
	for _, path := range []string{frame, "/api/studio/shell/" + output.Digest, content} {
		before, header := request(http.DefaultClient, path, 200)
		after, next := request(http.DefaultClient, path, 200)
		if !bytes.Equal(before, after) || header.Get("Content-Security-Policy") != next.Get("Content-Security-Policy") || next.Get("Cache-Control") != "private, no-store" {
			t.Fatal("cache changed response bytes or security headers")
		}
	}
	if len(app.workshop.frames.entries) != 3 {
		t.Fatal("HTTP responses did not use the bounded server cache")
	}
	retained := 0
	for key, value := range app.workshop.frames.entries {
		retained += len(key) + len(value.body) + len(value.gzip) + len(value.policy) + len(value.digest)
	}
	if app.workshop.frames.bytes != retained {
		t.Fatal("response cache omitted retained metadata bytes")
	}
	request(http.DefaultClient, strings.Replace(content, studio.Digest(payload), strings.Repeat("b", 64), 1), 404)
	request(http.DefaultClient, strings.Replace(content, fmt.Sprint(len(payload)), fmt.Sprint(len(payload)+1), 1), 404)
	for _, patch := range []struct {
		field string
		value any
	}{{"source", []byte("tampered")}, {"compiled", []byte("{}")}, {"identity", strings.Repeat("b", 64)}} {
		_, err = app.db.Exec("UPDATE studio_builds SET "+patch.field+"=? WHERE hash=?", patch.value, output.Digest)
		if err != nil {
			t.Fatal(err)
		}
		request(http.DefaultClient, frame, 500)
		if _, err = app.db.Exec("UPDATE studio_builds SET source=?,compiled=?,identity=? WHERE hash=?", raw, compiled, output.Identity(), output.Digest); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = app.db.Exec("UPDATE studio_builds SET status='pending' WHERE hash=?", output.Digest); err != nil {
		t.Fatal(err)
	}
	request(http.DefaultClient, frame, 404)
	request(other.client, frame, 404)
	request(author.client, frame, 200)
	request(author.client, content, 404)
	request(author.client, "/api/studio/shell/"+output.Digest, 404)
	t.Logf("verified source=%s response=%s rows=%d", output.Digest, studio.Digest(payload), len(app.workshop.frames.entries))
}

func TestStudioFrameCacheServesGzipContentWithExactBytes(t *testing.T) {
	app, host := setupServer(t)
	author := newClient(t, host.URL)
	author.register("压缩作者")
	var owner string
	if err := app.db.QueryRow("SELECT id FROM users WHERE name=?", "压缩作者").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	raw, output := studioFrameCacheFixture(t)
	output.Board = []byte("window.cacheFixture=" + strings.Repeat("a", 8192))
	compiled, err := json.Marshal(output)
	if err != nil {
		t.Fatal(err)
	}
	_, err = app.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, output.Digest, "demo", "1.0.0", "缓存测试", owner, "published", output.Identity(), []byte("{}"), raw, compiled, 0)
	if err != nil {
		t.Fatal(err)
	}
	project, err := studio.ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := studio.Payload(project, output)
	if err != nil {
		t.Fatal(err)
	}
	content := fmt.Sprintf("/studio-games/%s/%s/%d/game.json", output.Digest, studio.Digest(payload), len(payload))
	client := &http.Client{Transport: &http.Transport{DisableCompression: true}}
	gzipReq, err := http.NewRequest(http.MethodGet, host.URL+content, nil)
	if err != nil {
		t.Fatal(err)
	}
	gzipReq.Header.Set("Accept-Encoding", "gzip")
	gzipRes, err := client.Do(gzipReq)
	if err != nil {
		t.Fatal(err)
	}
	compressed, err := io.ReadAll(gzipRes.Body)
	gzipRes.Body.Close()
	if err != nil || gzipRes.StatusCode != 200 {
		t.Fatalf("gzip request failed status=%d err=%v", gzipRes.StatusCode, err)
	}
	if gzipRes.Header.Get("Content-Encoding") != "gzip" || gzipRes.Header.Get("Vary") != "Accept-Encoding" || gzipRes.Header.Get("Cache-Control") != "private, no-store" || gzipRes.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("unexpected gzip headers: %v", gzipRes.Header)
	}
	if len(compressed) >= len(payload) {
		t.Fatalf("expected compressed payload smaller than %d, got %d", len(payload), len(compressed))
	}
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := io.ReadAll(reader)
	reader.Close()
	if err != nil || !bytes.Equal(decoded, payload) {
		t.Fatalf("gzip payload mismatch err=%v len=%d want=%d", err, len(decoded), len(payload))
	}
	plainReq, err := http.NewRequest(http.MethodGet, host.URL+content, nil)
	if err != nil {
		t.Fatal(err)
	}
	plainRes, err := client.Do(plainReq)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(plainRes.Body)
	plainRes.Body.Close()
	if err != nil || plainRes.StatusCode != 200 || plainRes.Header.Get("Content-Encoding") != "" || !bytes.Equal(plain, payload) {
		t.Fatalf("plain fallback mismatch status=%d encoding=%q len=%d", plainRes.StatusCode, plainRes.Header.Get("Content-Encoding"), len(plain))
	}
}

func TestStudioFrameRevisionCacheAndSynchronousNormal(t *testing.T) {
	app, host := setupServer(t)
	var syncMode int
	if err := app.db.QueryRow("PRAGMA synchronous").Scan(&syncMode); err != nil {
		t.Fatal(err)
	}
	if syncMode != 1 {
		t.Fatalf("expected PRAGMA synchronous=NORMAL (1), got %d", syncMode)
	}
	author := newClient(t, host.URL)
	author.register("版本缓存作者")
	var owner string
	if err := app.db.QueryRow("SELECT id FROM users WHERE name=?", "版本缓存作者").Scan(&owner); err != nil {
		t.Fatal(err)
	}
	raw, output := studioFrameCacheFixture(t)
	compiled, err := json.Marshal(output)
	if err != nil {
		t.Fatal(err)
	}
	var revBefore int64
	if err := app.db.QueryRow("SELECT rev FROM studio_builds_rev WHERE id=1").Scan(&revBefore); err != nil {
		t.Fatal(err)
	}
	_, err = app.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, output.Digest, "demo", "1.0.0", "缓存测试", owner, "published", output.Identity(), []byte("{}"), raw, compiled, 0)
	if err != nil {
		t.Fatal(err)
	}
	var revAfterInsert int64
	if err := app.db.QueryRow("SELECT rev FROM studio_builds_rev WHERE id=1").Scan(&revAfterInsert); err != nil {
		t.Fatal(err)
	}
	if revAfterInsert <= revBefore {
		t.Fatalf("expected insert trigger to advance rev: before=%d after=%d", revBefore, revAfterInsert)
	}
	project, err := studio.ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := studio.Payload(project, output)
	if err != nil {
		t.Fatal(err)
	}
	shellPath := "/api/studio/shell/" + output.Digest
	contentPath := fmt.Sprintf("/studio-games/%s/%s/%d/game.json", output.Digest, studio.Digest(payload), len(payload))
	get := func(path string, want int) []byte {
		t.Helper()
		res, reqErr := http.Get(host.URL + path)
		if reqErr != nil {
			t.Fatal(reqErr)
		}
		defer res.Body.Close()
		body, readErr := io.ReadAll(res.Body)
		if readErr != nil || res.StatusCode != want {
			t.Fatalf("GET %s status=%d want=%d err=%v", path, res.StatusCode, want, readErr)
		}
		return body
	}
	firstShell := get(shellPath, 200)
	firstContent := get(contentPath, 200)
	if !bytes.Equal(firstContent, payload) {
		t.Fatal("content mismatch")
	}
	if _, ok := app.workshop.frames.lookupMeta(output.Digest, output.Identity(), revAfterInsert); !ok {
		t.Fatal("expected metadata cache entry after verified load")
	}
	if !bytes.Equal(get(shellPath, 200), firstShell) || !bytes.Equal(get(contentPath, 200), payload) {
		t.Fatal("cached fast path changed response bytes")
	}
	if _, err := app.db.Exec("UPDATE studio_builds SET compiled=? WHERE hash=?", []byte("{}"), output.Digest); err != nil {
		t.Fatal(err)
	}
	var revAfterTamper int64
	if err := app.db.QueryRow("SELECT rev FROM studio_builds_rev WHERE id=1").Scan(&revAfterTamper); err != nil {
		t.Fatal(err)
	}
	if revAfterTamper <= revAfterInsert {
		t.Fatalf("expected update trigger to advance rev: before=%d after=%d", revAfterInsert, revAfterTamper)
	}
	get(shellPath, 500)
	if _, ok := app.workshop.frames.lookupMeta(output.Digest, output.Identity(), revAfterTamper); ok {
		t.Fatal("failed tamper check populated metadata cache")
	}
	if _, err := app.db.Exec("UPDATE studio_builds SET compiled=? WHERE hash=?", compiled, output.Digest); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(get(shellPath, 200), firstShell) {
		t.Fatal("recovered shell mismatch")
	}
	var cache studioFrameCache
	for i := range 12 {
		cache.rememberMeta(fmt.Sprintf("h%d", i), "id", 1, "s", "c")
	}
	if len(cache.meta) > 8 {
		t.Fatalf("metadata cache exceeded bound: %d", len(cache.meta))
	}
	cache.rememberMeta("fresh", "id", 2, "s", "c")
	if len(cache.meta) != 1 {
		t.Fatalf("metadata cache did not reset on revision change: %d", len(cache.meta))
	}
}
