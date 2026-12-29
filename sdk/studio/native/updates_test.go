package main

import (
	"archive/zip"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestStudioUpdateFlowHTTP(t *testing.T) {
	key, sign, _ := ed25519.GenerateKey(rand.Reader)
	appKey, appSign, _ := ed25519.GenerateKey(rand.Reader)
	encode := base64.StdEncoding.EncodeToString
	app := []byte("isolated signed program")
	zipBytes := func(extra string) []byte {
		var b bytes.Buffer
		writer := zip.NewWriter(&b)
		for _, name := range []string{"Joyverse Studio/Studio.exe", "Joyverse Studio/Resources/studio-core.exe", extra} {
			if name == "" {
				continue
			}
			f, err := writer.Create(name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = f.Write(app); err != nil {
				t.Fatal(err)
			}
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	raw := zipBytes("")
	var ticket, download []byte
	var redirect string
	hits := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Cookie") != "" {
			t.Error("unexpected session")
		}
		if redirect == r.URL.Path {
			http.Redirect(w, r, "/elsewhere", 302)
			return
		}
		if r.URL.Path == "/studio/stable/windows-x86_64/latest.json" {
			w.Write(ticket)
			return
		}
		if r.URL.Path == "/bga/_common/"+studio.Digest(raw)+".zip" {
			hits++
			w.Write(download)
			return
		}
		t.Error("unexpected URL", r.URL.Path)
		w.WriteHeader(404)
	}))
	defer ts.Close()
	feed := releaseFeed{site: ts.URL, assets: ts.URL, platform: "windows-x86_64", version: "0.9.0", cache: t.TempDir(), verification: key, packages: appKey}
	build := func(ver string, change func(*releaseInfo)) {
		m := releaseInfo{Product: "studio", Channel: "stable", Platform: feed.platform, Version: ver, Bytes: int64(len(raw)), SHA256: studio.Digest(raw), PackageSignature: encode(ed25519.Sign(appSign, raw)), ApplicationSignature: encode(ed25519.Sign(appSign, app))}
		if change != nil {
			change(&m)
		}
		payload, _ := json.Marshal(m)
		ticket, _ = json.Marshal(updateEnvelope{Payload: encode(payload), Signature: encode(ed25519.Sign(sign, payload))})
		download = raw
	}
	fail := func(label string) {
		t.Helper()
		if _, err := feed.check(nil); err == nil {
			t.Fatal("accepted", label)
		}
		if _, err := os.Stat(filepath.Join(feed.cache, "ready.json")); err == nil {
			t.Fatal("invalid staged update", label)
		}
	}
	build("0.9.0", nil)
	if r, e := feed.check(nil); e != nil || r["state"] != "current" || hits != 0 {
		t.Fatal(r, e)
	}
	for _, v := range []string{"0.8.9", "0.9.00", "-2.3.1", "1.2", "1.2.3.4", "1.2.3+test"} {
		build(v, nil)
		fail(v)
	}
	for _, mutate := range []func(*releaseInfo){
		func(m *releaseInfo) { m.Product = "player" },
		func(m *releaseInfo) { m.Channel = "preview" },
		func(m *releaseInfo) { m.Platform = "macos-aarch64" },
		func(m *releaseInfo) { m.SHA256 = "../invalid" },
		func(m *releaseInfo) { m.Bytes = 512<<20 + 1 },
		func(m *releaseInfo) { m.PackageSignature = encode(ed25519.Sign(sign, raw)) },
		func(m *releaseInfo) { m.ApplicationSignature = encode(ed25519.Sign(appSign, []byte("wrong"))) },
	} {
		build("0.10.0", mutate)
		fail("metadata")
	}
	build("0.10.0", nil)
	ticket[20] ^= 1
	fail("signature")
	build("0.10.0", nil)
	redirect = "/studio/stable/windows-x86_64/latest.json"
	fail("redirect")
	redirect = "/bga/_common/" + studio.Digest(raw) + ".zip"
	fail("asset redirect")
	redirect = ""
	download = raw[:len(raw)/2]
	fail("interrupted transfer")
	download = bytes.Clone(raw)
	download[10] ^= 1
	fail("corrupt bytes")
	saved := raw
	for _, name := range []string{"Joyverse Studio/../escape", "../bad", "Joyverse Studio/Studio.exe", "Joyverse Studio/Resources/other:stream", "Joyverse Studio/Resources/not\\safe"} {
		raw = zipBytes(name)
		build("0.10.0", nil)
		fail(name)
	}
	raw = saved
	build("0.10.0", nil)
	hits = 0
	progress := 0
	r, err := feed.check(func(n int, _ string) {
		if n < progress {
			t.Error("progress reversed")
		}
		progress = n
	})
	if err != nil || r["state"] != "ready" || progress != 100 || hits != 1 {
		t.Fatal(r, err, progress, hits)
	}
	if r, err = feed.check(nil); err != nil || r["state"] != "ready" || hits != 1 {
		t.Fatal("redownload", r, err, hits)
	}
	launched := ""
	run := func(path string, m releaseInfo) error {
		b, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(b, app) {
			t.Fatal("not verified", err)
		}
		launched = m.Version
		return nil
	}
	if !feed.activate(run) || launched != "0.10.0" {
		t.Fatal("not activated")
	}
	build("0.11.0", nil)
	if _, err = feed.check(nil); err != nil {
		t.Fatal(err)
	}
	launched = ""
	if !feed.activate(func(path string, m releaseInfo) error {
		if m.Version == "0.11.0" {
			return errors.New("launch failed")
		}
		return run(path, m)
	}) || launched != "0.10.0" {
		t.Fatal("no rollback")
	}
	if feed.activate(func(string, releaseInfo) error { return errors.New("all unavailable") }) {
		t.Fatal("no original fallback")
	}
}
