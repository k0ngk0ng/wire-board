package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalEightBotsNaturalGameE2E(t *testing.T) {
	if err := os.MkdirAll(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), 0755); err != nil {
		t.Fatal(err)
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Minute)
	defer cancel()
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_WORLD_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(context.Background())
	options := engine.WorldOptions{}
	players := 8
	if configured := os.Getenv("REDALERT_BOT_PLAYERS"); configured != "" {
		players, err = strconv.Atoi(configured)
		if err != nil || players < 2 || players > 8 {
			t.Fatal("invalid original bot player count", configured)
		}
	}
	if os.Getenv("REDALERT_BOT_TEAMS") == "1" {
		for seat := 0; seat < players; seat++ {
			team := 0
			if seat >= players/2 {
				team = 1
			}
			options.Factions = append(options.Factions, seat%2)
			options.Teams = append(options.Teams, team)
		}
	}
	options, err = engine.NormalizeWorldOptions(players, options)
	if err != nil {
		t.Fatal(err)
	}
	if err = world.StartConfigured(ctx, players, 95, options); err != nil {
		t.Fatal(err)
	}
	states := make([]engine.BotState, players)
	counts := map[string]int{}
	frames := []engine.WorldOverview{}
	finished := false
	for frame := 0; frame < 72000; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < players; seat++ {
				view, err := world.ControlView(ctx, seat)
				if err != nil {
					t.Fatalf("frame %d seat %d: %v", frame, seat, err)
				}
				action, ok := engine.BotDecision(view, seat, &states[seat])
				if ok {
					if action.Kind == "cancel" && counts["cancel"] == 0 {
						data, _ := json.MarshalIndent(view, "", "  ")
						path := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "bot-placement.json")
						if err = os.WriteFile(path, append(data, '\n'), 0644); err != nil {
							t.Fatal(err)
						}
					}
					if err = world.Action(ctx, seat, action); err != nil {
						t.Fatalf("frame %d seat %d action %+v: %v", frame, seat, action, err)
					}
					counts[action.Kind]++
				}
			}
		}
		if err = world.Advance(ctx); err != nil {
			t.Fatalf("frame %d: %v", frame, err)
		}
		if frame%1500 == 0 {
			overview, err := world.Overview(ctx)
			if err != nil {
				t.Fatal(err)
			}
			frames = append(frames, overview)
			firstView, _ := world.View(ctx, 0)
			names := map[string]int{}
			for _, object := range firstView.Objects {
				if object.Owner == 12 && object.Sub == 0 {
					names[object.Name]++
				}
			}
			alive := 0
			liveTeams := map[int]bool{}
			for seat, player := range overview.Players {
				if !player.Defeated {
					alive++
					liveTeams[options.Teams[seat]] = true
				}
			}
			t.Logf("frame %d alive %d entities %d", frame, alive, overview.Entities)
			t.Logf("seat 0 credits=%d power=%d demand=%d owned=%v actions=%v", firstView.Credits, firstView.Power, firstView.Demand, names, counts)
			if frame == 6000 && counts["command"] <= players {
				t.Fatalf("bots stalled before scouting: %+v buildables=%+v", names, firstView.Buildables)
			}
			if len(liveTeams) <= 1 {
				finished = true
				break
			}
		}
	}
	final, err := world.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	liveTeams := map[int]bool{}
	for seat, player := range final.Players {
		if !player.Defeated {
			liveTeams[options.Teams[seat]] = true
		}
	}
	finished = len(liveTeams) <= 1
	debug, err := world.DebugUnits(ctx)
	if err != nil {
		t.Fatal(err)
	}
	checkpoint, err := world.Checkpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "bots-final.bin"), checkpoint, 0644); err != nil {
		t.Fatal(err)
	}
	data, _ := json.MarshalIndent(map[string]any{"passed": finished, "players": players, "teams": options.Teams, "factions": options.Factions, "actions": counts, "frames": frames, "final": final, "debug": debug, "bots": states}, "", "  ")
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "eight-bots.json")
	if err = os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	if !finished {
		t.Fatalf("eight original-rule bots did not naturally finish: %+v", final)
	}
	if counts["build"] < players || counts["place"] < players || counts["command"] < players {
		t.Fatal("bots did not use complete production and movement interfaces")
	}
}
