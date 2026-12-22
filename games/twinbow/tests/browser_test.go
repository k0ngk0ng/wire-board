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
	if os.Getenv("UNO_UI_FIXTURE") == "1" {
		start := m.Start
		m.Start = func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
			match, err := start(c, o)
			if err != nil {
				return match, err
			}
			var state map[string]any
			json.Unmarshal(match.Data, &state)
			hands := make([][]int, c.Players)
			hands[0] = []int{101, 105}
			available := []int{}
			for id := 1; id <= 108; id++ {
				if id != 3 && id != 101 && id != 105 {
					available = append(available, id)
				}
			}
			for seat := 1; seat < c.Players; seat++ {
				hands[seat] = append([]int{}, available[:7]...)
				available = available[7:]
			}
			scores := make([]int, c.Players)
			for i := range scores {
				scores[i] = 495
			}
			state["hands"], state["stock"], state["discard"] = hands, available, []int{}
			state["top"], state["color"], state["turn"], state["direction"] = 3, "red", 0, 1
			state["dealer"], state["scores"], state["phase"], state["drawn"] = c.Players-1, scores, "play", 0
			match.Data, _ = json.Marshal(state)
			match.Actors, match.Attention, match.TimeoutActors = []int{0}, []int{0}, []int{0}
			return match, nil
		}
	}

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
