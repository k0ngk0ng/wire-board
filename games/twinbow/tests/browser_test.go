package twinbow_test

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"testing"

	game "github.com/k0ngk0ng/wire-board/games/twinbow/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestTwinbowBrowser(t *testing.T) {
	if os.Getenv("TWINBOW_BROWSER") != "1" {
		t.Skip("local browser acceptance")
	}
	m := game.Module()
	controls, err := os.ReadFile("../controls.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(controls, &m.Controls); err != nil {
		t.Fatal(err)
	}
	build := exec.Command("node", "browser.mjs", "build")
	build.Stdout, build.Stderr = os.Stdout, os.Stderr
	if err = build.Run(); err != nil {
		t.Fatal(err)
	}
	app, err := server.New(server.Config{DataDir: t.TempDir(), InviteCode: "twinbow-local", AdminUsername: "本机验收", AdminPassword: "twinbow-local-only", ClientLoading: true, Modules: []gameapi.Module{m}}, os.DirFS("../../../.local/twinbow/tmp/dist"))
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	host := httptest.NewServer(app.Handler())
	defer host.Close()
	cmd := exec.Command("node", "browser.mjs", host.URL)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err = cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
