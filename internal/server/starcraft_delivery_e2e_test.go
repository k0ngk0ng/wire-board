package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestStarcraftDeliveryMetadataHTTP(t *testing.T) {
	base := "https://assets.example.test/bga/"
	manifest, _ := json.Marshal(deliveredAssets{Version: 1, AssetBase: base, Files: map[string]deliveredAsset{"/assets/probe.js": {URL: base + "starcraft/probe.js", Bytes: 3, SHA256: strings.Repeat("a", 64), MIME: "text/javascript"}}})
	metadata := []byte(`{"version":1,"assets":{},"runtime":{}}`)
	site := httptest.NewServer(staticFiles(fstest.MapFS{"cdn-assets-manifest.json": {Data: manifest}, "starcraft-delivery.json": {Data: metadata}}))
	defer site.Close()
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		request, _ := http.NewRequest(method, site.URL+"/starcraft-delivery.json", nil)
		response, err := site.Client().Do(request)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(response.Body)
		response.Body.Close()
		if response.StatusCode != http.StatusOK || response.Header.Get("Location") != "" || response.Header.Get("Cache-Control") != "no-cache" || method == http.MethodGet && string(body) != string(metadata) || method == http.MethodHead && len(body) != 0 {
			t.Fatal("metadata unavailable", method, response.StatusCode, response.Header, string(body))
		}
	}
	for _, prefix := range []string{"/bga", "/_media"} {
		response, err := site.Client().Get(site.URL + prefix + "/starcraft-delivery.json")
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusNotFound {
			t.Fatal("metadata alias exposed", prefix, response.StatusCode)
		}
	}
}
