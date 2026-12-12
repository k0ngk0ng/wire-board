package dota

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestTenSeatRuleLifecycle(t *testing.T) {
	module := Module()
	if module.MaxPlayers != 10 {
		t.Fatal("DotA must register its original ten seats")
	}
	for players := 2; players <= 10; players++ {
		if _, err := module.Configure(players, nil); err != nil {
			t.Fatal(players, err)
		}
	}
	for _, raw := range []json.RawMessage{json.RawMessage(`{"playerTeams":[0,0]}`), json.RawMessage(`{"playerTeams":[0,2]}`), json.RawMessage(`{"playerTeams":[0,0,0,0,0,0,1,1,1,1]}`)} {
		if _, err := module.Configure(10, raw); err == nil {
			t.Fatal("invalid faction configuration was accepted", string(raw))
		}
	}
	now := time.UnixMilli(1800000000000)
	automated := []bool{false, true, true, true, true, false, true, true, true, true}
	ctx := gameapi.Context{Players: 10, Actor: 0, Now: now, Automated: automated}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := decode(match)
	if err != nil || len(initial.Data.Sequences) != 10 || len(match.Actors) != 10 {
		t.Fatal("ten-seat initialization failed", initial, err)
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	now = ctx.Now
	ctx.Actor = 1
	if action, err := module.BotAction(ctx, match); err != nil || len(action) > 0 {
		t.Fatal("bot occupied an unchosen human hero", string(action), err)
	}
	for _, actor := range []int{0, 5} {
		ctx.Actor = actor
		raw, _ := json.Marshal(input{Type: "operation", Epoch: initial.Epoch, Command: "pick", Sequence: 1, Arg: actor})
		match, err = module.Apply(ctx, match, raw)
		if err != nil {
			t.Fatal(err)
		}
	}
	ctx.Now = now.Add(150 * time.Millisecond)
	match, err = module.OnTimer(ctx, match)
	if err != nil {
		t.Fatal(err)
	}
	for actor, bot := range automated {
		if !bot {
			continue
		}
		ctx.Actor = actor
		action, err := module.BotAction(ctx, match)
		if err != nil || len(action) == 0 {
			t.Fatal("bot could not choose an available original hero", actor, string(action), err)
		}
		match, err = module.Apply(ctx, match, action)
		if err != nil {
			t.Fatal(actor, err)
		}
	}
	ctx.Now = now.Add(300 * time.Millisecond)
	match, err = module.OnTimer(ctx, match)
	if err != nil {
		t.Fatal(err)
	}
	current, err := decode(match)
	if err != nil || current.Data.Phase != "playing" || len(current.Data.Players) != 10 {
		t.Fatal("mixed ten-seat picks did not begin", current.Data.Phase, err)
	}
	var checkpoint struct {
		PlayerTeams []int `json:"playerTeams"`
		Units       []struct {
			ID    int    `json:"id"`
			Kind  string `json:"kind"`
			Actor int    `json:"actor"`
			Team  int    `json:"team"`
		} `json:"units"`
	}
	if err = json.Unmarshal(current.Data.State, &checkpoint); err != nil || !reflect.DeepEqual(checkpoint.PlayerTeams, []int{0, 0, 0, 0, 0, 1, 1, 1, 1, 1}) {
		t.Fatal("checkpoint faction layout missing", checkpoint.PlayerTeams, err)
	}
	seen := 0
	for _, unit := range checkpoint.Units {
		if unit.Kind == "hero" {
			if unit.ID != unit.Actor+1 || unit.Team != checkpoint.PlayerTeams[unit.Actor] {
				t.Fatal("hero actor and faction mapping changed", unit)
			}
			seen++
		}
	}
	if seen != 10 {
		t.Fatal("some heroes disappeared from the checkpoint", seen)
	}
	ctx.Actor = 9
	action, _ := json.Marshal(input{Type: "operation", Epoch: initial.Epoch, Command: "hold", Sequence: current.Data.Sequences[9] + 1})
	if match, err = module.Apply(ctx, match, action); err != nil {
		t.Fatal("seat nine could not issue its own operation", err)
	}
	ctx.Actor = 10
	if _, err = module.Apply(ctx, match, action); err == nil {
		t.Fatal("unconfigured seat was accepted")
	}
	ctx.Actor = 9
	restored, err := module.Restore(ctx, match)
	if err != nil || len(restored.Actors) != 10 {
		t.Fatal("restoration lost the ten-seat roster", err)
	}
	view, err := module.StreamView(restored, 9, "")
	if err != nil {
		t.Fatal(err)
	}
	report := map[string]any{"passed": true, "scope": "Real embedded JS engine, ten-seat Go module and mixed human/bot operations", "heroes": seen, "actors": restored.Actors, "stream": view}
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "team-seats")
	if err = os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(report, "", "  ")
	if err = os.WriteFile(filepath.Join(output, "module.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestFactionVictoryMapsToAllOriginalSeats(t *testing.T) {
	for team := 0; team <= 1; team++ {
		sequences := make([]int, 10)
		data := ruleResult{Sequences: sequences, Phase: "ended", Winner: team, State: json.RawMessage(`{"playerTeams":[0,0,0,0,0,1,1,1,1,1]}`)}
		match, err := envelope(state{Data: data}, true)
		if err != nil || match.Result == nil || len(match.Result.Ranks) != 10 || len(match.Result.Winners) != 5 || !match.Result.Unrated || !match.Result.Team {
			t.Fatal("team outcome did not map to all original platform seats", match.Result, err)
		}
		for actor, rank := range match.Result.Ranks {
			winner := actor/5 == team
			if winner && rank != 1 || !winner && rank != 6 {
				t.Fatal("wrong faction rank", actor, rank, team)
			}
		}
		if err = match.Validate(10); err != nil {
			t.Fatal(err)
		}
	}
}

func TestRoomCapacityUsesActualOccupiedSeats(t *testing.T) {
	module := Module()
	configuration, err := module.Configure(10, nil)
	if err != nil {
		t.Fatal(err)
	}
	match, err := module.Start(gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000)}, configuration)
	if err != nil || len(match.Actors) != 2 {
		t.Fatal("a ten-capacity room cannot start two occupied seats", len(match.Actors), err)
	}
}
