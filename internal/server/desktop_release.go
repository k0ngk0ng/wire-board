package server

import (
	"encoding/json"
	"io/fs"
	"net/http"
)

type desktopReleases struct {
	Platforms map[string]struct {
		Ticket struct {
			Payload   string `json:"payload"`
			Signature string `json:"signature"`
		} `json:"ticket"`
	} `json:"platforms"`
}

func (s *Server) desktopReleaseHandler(product string) http.HandlerFunc {
	var manifest struct {
		Desktop desktopReleases `json:"desktop"`
		Studio  desktopReleases `json:"studio"`
	}
	raw, err := fs.ReadFile(s.files, "game-load-manifest.json")
	available := err == nil && json.Unmarshal(raw, &manifest) == nil
	releases := manifest.Desktop
	if product == "studio" {
		releases = manifest.Studio
	}
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		platform := r.PathValue("platform")
		ticket := releases.Platforms[platform].Ticket
		if !available || (platform != "macos-aarch64" && platform != "windows-x86_64") || ticket.Payload == "" || ticket.Signature == "" {
			http.NotFound(w, r)
			return
		}
		respond(w, http.StatusOK, ticket)
	}
}
