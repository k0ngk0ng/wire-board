package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

type extensionOverrideTransport struct {
	base       http.RoundTripper
	extensions string
}

func (t extensionOverrideTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.Header.Set("Sec-WebSocket-Extensions", t.extensions)
	return t.base.RoundTrip(clone)
}

func TestStreamSocketCompressionNegotiationByClientE2E(t *testing.T) {
	table := newUnchangedTable(t, unchangedFixture(false))
	cases := []struct {
		name               string
		userAgent          string
		extensions         string
		wantDeflateEnabled bool
	}{
		{
			name:               "iPhone Chrome iOS",
			userAgent:          "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.8127.35 Mobile/15E148 Safari/604.1",
			wantDeflateEnabled: false,
		},
		{
			name:               "iPhone Safari",
			userAgent:          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1",
			wantDeflateEnabled: false,
		},
		{
			name:               "iPadOS Desktop Safari",
			userAgent:          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15",
			wantDeflateEnabled: false,
		},
		{
			name:               "iPad Chrome iOS",
			userAgent:          "Mozilla/5.0 (iPad; CPU OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/133.0.0.0 Mobile/15E148 Safari/604.1",
			wantDeflateEnabled: false,
		},
		{
			name:               "iOS Firefox",
			userAgent:          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/135.0 Mobile/15E148 Safari/605.1.15",
			wantDeflateEnabled: false,
		},
		{
			name:               "iOS Edge",
			userAgent:          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 EdgiOS/133.0.0.0 Mobile/15E148 Safari/605.1.15",
			wantDeflateEnabled: false,
		},
		{
			name:               "iOS WKWebView",
			userAgent:          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
			wantDeflateEnabled: false,
		},
		{
			name:               "Apple CFNetwork",
			userAgent:          "wire-board-ios/1 CFNetwork/3826.400.120 Darwin/25.6.0",
			wantDeflateEnabled: false,
		},
		{
			name:               "Legacy WebKit Extension Header",
			userAgent:          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
			extensions:         "permessage-deflate, x-webkit-deflate-frame",
			wantDeflateEnabled: false,
		},
		{
			name:               "Desktop Chrome",
			userAgent:          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
			wantDeflateEnabled: true,
		},
		{
			name:               "Android Chrome",
			userAgent:          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36",
			wantDeflateEnabled: true,
		},
		{
			name:               "Desktop Edge",
			userAgent:          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0",
			wantDeflateEnabled: true,
		},
		{
			name:               "Desktop Firefox",
			userAgent:          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0",
			wantDeflateEnabled: true,
		},
		{
			name:               "Go HTTP Client",
			userAgent:          "Go-http-client/1.1",
			wantDeflateEnabled: true,
		},
	}

	wsURL := "ws" + strings.TrimPrefix(table.ts.URL, "http") + "/api/ws?stream=1"
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			header := make(http.Header)
			header.Set("User-Agent", tc.userAgent)
			httpClient := table.a.client
			if tc.extensions != "" {
				base := httpClient.Transport
				if base == nil {
					base = http.DefaultTransport
				}
				cloned := *httpClient
				cloned.Transport = extensionOverrideTransport{base: base, extensions: tc.extensions}
				httpClient = &cloned
			}
			conn, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
				HTTPClient:      httpClient,
				HTTPHeader:      header,
				CompressionMode: websocket.CompressionNoContextTakeover,
			})
			if err != nil {
				t.Fatalf("dial failed: %v", err)
			}
			defer conn.CloseNow()
			negotiated := strings.ToLower(resp.Header.Get("Sec-WebSocket-Extensions"))
			hasDeflate := strings.Contains(negotiated, "permessage-deflate")
			if hasDeflate != tc.wantDeflateEnabled {
				t.Fatalf("client %s: Sec-WebSocket-Extensions=%q wantDeflate=%t", tc.name, negotiated, tc.wantDeflateEnabled)
			}
			first := streamUntil(t, conn, "state")
			if first["type"] != "state" {
				t.Fatalf("expected initial state packet, got %v", first["type"])
			}
			version := current(table.a)["version"]
			for step := 1; step <= 3; step++ {
				nonce := tc.name + "-" + string(rune('0'+step))
				payload, err := json.Marshal(map[string]any{
					"type":    "input",
					"roomId":  table.id,
					"version": version,
					"nonce":   nonce,
					"action":  map[string]any{"drive": 1, "advance": true},
				})
				if err != nil {
					t.Fatal(err)
				}
				if err := conn.Write(ctx, websocket.MessageText, payload); err != nil {
					t.Fatalf("write input %d failed: %v", step, err)
				}
				gotAck, gotGame := false, false
				for !gotAck || !gotGame {
					_, raw, err := conn.Read(ctx)
					if err != nil {
						t.Fatalf("read after input %d failed: %v", step, err)
					}
					var packet map[string]any
					if err := json.Unmarshal(raw, &packet); err != nil {
						t.Fatal(err)
					}
					if packet["type"] == "ack" && packet["nonce"] == nonce {
						if int(packet["status"].(float64)) != 200 {
							t.Fatalf("unexpected ack status: %v", packet)
						}
						version = packet["version"]
						gotAck = true
					}
					if packet["type"] == "game" {
						gotGame = true
					}
				}
			}
		})
	}
}
