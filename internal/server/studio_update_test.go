package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestStudioUpdateRoutesHTTP(t *testing.T) {
	files := fstest.MapFS{"index.html": {Data: []byte("site")}, "game-load-manifest.json": {Data: []byte(`{"desktop":{"platforms":{"macos-aarch64":{"ticket":{"payload":"player","signature":"p"}}}},"studio":{"platforms":{"macos-aarch64":{"ticket":{"payload":"mac","signature":"s"}},"windows-x86_64":{"ticket":{"payload":"win","signature":"w"}}}}}`)}}
	srv, err := New(Config{DataDir: t.TempDir(), InviteCode: "isolated", Version: "test"}, files)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	web := httptest.NewServer(srv.Handler())
	defer web.Close()
	for path, expected := range map[string]string{"desktop/stable/macos-aarch64": "player", "studio/stable/macos-aarch64": "mac", "studio/stable/windows-x86_64": "win", "studio/stable/windows-arm64": "", "desktop/stable/windows-x86_64": ""} {
		resp, e := http.Get(web.URL + "/" + path + "/latest.json")
		if e != nil {
			t.Fatal(e)
		}
		var ticket struct{ Payload, Signature string }
		json.NewDecoder(resp.Body).Decode(&ticket)
		resp.Body.Close()
		if resp.Header.Get("Cache-Control") != "no-store" || ticket.Payload != expected || expected == "" && resp.StatusCode != 404 || expected != "" && (resp.StatusCode != 200 || ticket.Signature == "") {
			t.Fatal(path, resp.Status, ticket)
		}
	}
}
