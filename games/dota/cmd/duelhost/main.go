package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/k0ngk0ng/wire-board/games"
	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func main() {
	if err := serve(); err != nil {
		log.Fatal(err)
	}
}

func serve() error {
	id := os.Getenv("DOTA_DUEL_RUN")
	if !strings.HasPrefix(id, "run-") || filepath.Base(id) != id {
		return errors.New("invalid duel folder")
	}
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	local := filepath.Join(root, ".local", "dota")
	folder := filepath.Join(local, "validation", "platform-duel", id)
	if err = os.MkdirAll(folder, 0700); err != nil {
		return err
	}
	temp := filepath.Join(local, "tmp")
	if err = os.MkdirAll(temp, 0700); err != nil {
		return err
	}
	work, err := os.MkdirTemp(temp, "duel-host-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	public := filepath.Join(work, "web")
	assets := http.StripPrefix("/bga/", http.FileServer(http.Dir(public)))
	cdn := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Timing-Allow-Origin", "*")
		assets.ServeHTTP(w, r)
	}))
	defer cdn.Close()
	build := exec.Command("node", "games/dota/build/platform-preview.mjs")
	build.Env = append(os.Environ(), "DOTA_CDN_BASE_URL="+cdn.URL+"/bga/dota/", "CDN_ORIGIN="+cdn.URL, "DOTA_LOCAL_CDN_DIRECTORY=")
	body, err := build.CombinedOutput()
	if saveErr := os.WriteFile(filepath.Join(folder, "build.log"), body, 0600); saveErr != nil {
		return saveErr
	}
	if err != nil {
		return err
	}
	if err = os.CopyFS(public, os.DirFS(filepath.Join(local, "platform", "web-dist"))); err != nil {
		return err
	}
	module, err := dota.NewModule()
	if err != nil {
		return err
	}
	module.Controls = games.ControllerDefinitionFor(module.ID)
	app, err := server.New(server.Config{DataDir: filepath.Join(work, "data"), InviteCode: os.Getenv("DOTA_DUEL_INVITE"), ClientLoading: true, Modules: []gameapi.Module{module}}, os.DirFS(public))
	if err != nil {
		return err
	}
	defer app.Close()
	host := httptest.NewServer(app.Handler())
	defer host.Close()
	raw, err := json.Marshal(map[string]string{"url": host.URL})
	if err != nil {
		return err
	}
	ready := filepath.Join(folder, "server.json")
	if err = os.WriteFile(ready+".tmp", raw, 0600); err != nil {
		return err
	}
	if err = os.Rename(ready+".tmp", ready); err != nil {
		return err
	}
	defer os.Remove(ready)
	bufio.NewScanner(os.Stdin).Scan()
	return nil
}
