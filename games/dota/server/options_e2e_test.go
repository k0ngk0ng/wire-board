package dota

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type optionsReceipt struct {
	Selection   string `json:"selection"`
	Easy        *bool  `json:"easy"`
	PlayerTeams []int  `json:"playerTeams,omitempty"`
}

func checkOptions(t *testing.T, raw json.RawMessage, selection string, easy bool, teams []int) {
	t.Helper()
	var got optionsReceipt
	if err := json.Unmarshal(raw, &got); err != nil || got.Selection != selection || got.Easy == nil || *got.Easy != easy || !reflect.DeepEqual(got.PlayerTeams, teams) {
		t.Fatalf("expected selection=%s easy=%t teams=%v, received %s (%v)", selection, easy, teams, raw, err)
	}
}

func checkOptionsSnapshot(t *testing.T, match gameapi.Match, selection string, easy bool, teams []int) {
	t.Helper()
	snapshot, err := Module().SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	raw := snapshot.(map[string]any)["state"].(json.RawMessage)
	var checkpoint struct {
		PlayerTeams []int           `json:"playerTeams"`
		Options     json.RawMessage `json:"options"`
	}
	if err := json.Unmarshal(raw, &checkpoint); err != nil || !reflect.DeepEqual(checkpoint.PlayerTeams, teams) {
		t.Fatalf("wrong teams after start %v %v", checkpoint.PlayerTeams, err)
	}
	checkOptions(t, checkpoint.Options, selection, easy, nil)
}

func TestRoomOptionsConfiguration(t *testing.T) {
	m := Module()
	for _, input := range []string{"", "{}", `{"easy":false}`, `{"selection":"ap"}`} {
		configured, err := m.Configure(10, json.RawMessage(input))
		if err != nil {
			t.Fatal(err)
		}
		checkOptions(t, configured, "ap", false, nil)
	}
	for _, selection := range []string{"ap", "ar", "normal", "sd"} {
		for _, easy := range []bool{false, true} {
			raw := json.RawMessage(fmt.Sprintf(`{"selection":"%s","easy":%t}`, selection, easy))
			configured, err := m.Configure(10, raw)
			if err != nil {
				t.Fatal(err)
			}
			checkOptions(t, configured, selection, easy, nil)
			adjusted, err := m.Configure(3, configured)
			if err != nil {
				t.Fatal(err)
			}
			checkOptions(t, adjusted, selection, easy, nil)
		}
	}
	explicit, err := m.Configure(3, json.RawMessage(`{"selection":"normal","easy":true,"playerTeams":[1,0,1]}`))
	if err != nil {
		t.Fatal(err)
	}
	checkOptions(t, explicit, "normal", true, []int{1, 0, 1})
}

func TestRoomOptionsMalformedSettings(t *testing.T) {
	m := Module()
	invalid := []string{
		`null`, `[]`, `"ar"`, `{"selection":""}`, `{"selection":"AR"}`, `{"selection":"apem"}`, `{"selection":" ap"}`, `{"selection":"unknown"}`,
		`{"selection":null}`, `{"selection":1}`, `{"easy":"false"}`, `{"easy":null}`, `{"easy":1}`, `{"easy":[]}`,
		`{"selection":"sd","playerTeams":[0,0]}`, `{"easy":true,"playerTeams":[0]}`, `{"selection":"ap","playerTeams":[0,3]}`,
	}
	for _, text := range invalid {
		if _, err := m.Configure(2, json.RawMessage(text)); err == nil {
			t.Errorf("configured invalid settings %s", text)
		}
		if _, err := m.Start(gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000)}, json.RawMessage(text)); err == nil {
			t.Errorf("started invalid settings %s", text)
		}
	}
}

func TestRandomSelectionBoundToRoom(t *testing.T) {
	seeds := map[uint32]bool{}
	for i := 0; i < 3; i++ {
		match, err := Module().Start(gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000)}, json.RawMessage(`{"selection":"ar","roomSeed":684}`))
		if err != nil {
			t.Fatal(err)
		}
		data, err := decode(match)
		if err != nil {
			t.Fatal(err)
		}
		var checkpoint struct {
			RoomSeed *uint32 `json:"roomSeed"`
		}
		if err = json.Unmarshal(data.Data.State, &checkpoint); err != nil || checkpoint.RoomSeed == nil {
			t.Fatal("missing authority RNG seed", err)
		}
		seeds[*checkpoint.RoomSeed] = true
	}
	if len(seeds) < 2 {
		t.Fatal("all rooms reused the same random draft")
	}
}

func TestRoomOptionsEngineLock(t *testing.T) {
	m := Module()
	cases := []any{}
	for _, selection := range []string{"ap", "ar", "normal", "sd"} {
		for _, easy := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s-%t", selection, easy), func(t *testing.T) {
				now := time.UnixMilli(1800000000000)
				teams := []int{0, 0, 1}
				ctx := gameapi.Context{Players: len(teams), Actor: 0, Now: now, Automated: []bool{false, true, true}}
				capacity := 10
				request := map[string]any{"selection": selection, "easy": easy}
				if selection == "normal" {
					capacity = len(teams)
					teams = []int{1, 0, 1}
					request["playerTeams"] = teams
				}
				raw, err := json.Marshal(request)
				if err != nil {
					t.Fatal(err)
				}
				configured, err := m.Configure(capacity, raw)
				if err != nil {
					t.Fatal(err)
				}
				match, err := m.Start(ctx, configured)
				if err != nil {
					t.Fatal(err)
				}
				checkOptionsSnapshot(t, match, selection, easy, teams)
				first, err := decode(match)
				if err != nil {
					t.Fatal(err)
				}
				if first.Data.Phase != "picking" {
					t.Fatal("All modes begin before the first hero is assigned", selection)
				}
				initialView, err := m.StreamView(match, 0, "")
				if err != nil {
					t.Fatal(err)
				}
				for _, cmd := range []string{"options", "setMode", "mode", "restart"} {
					op, err := json.Marshal(map[string]any{"type": "operation", "epoch": first.Epoch, "sequence": 1, "command": cmd, "selection": "ar", "easy": !easy})
					if err != nil {
						t.Fatal(err)
					}
					rejected, err := m.Apply(ctx, match, op)
					if err == nil || !reflect.DeepEqual(match.Data, rejected.Data) {
						t.Fatalf("invalid in-game mode change %s", cmd)
					}
				}
				baseFrame := 0
				if selection == "ap" || selection == "normal" {
					baseFrame = tavernUnlockFrame
					match = advanceOpening(t, m, &ctx, match, baseFrame)
				}
				if selection == "ap" {
					op, err := json.Marshal(map[string]any{"type": "operation", "epoch": first.Epoch, "sequence": 1, "command": "pick", "arg": 0, "selection": "ar", "easy": !easy})
					if err != nil {
						t.Fatal(err)
					}
					match, err = m.Apply(ctx, match, op)
					if err != nil {
						t.Fatal(err)
					}
				}
				match = advanceOpening(t, m, &ctx, match, baseFrame+3)
				checkOptionsSnapshot(t, match, selection, easy, teams)
				if selection != "ar" {
					ctx.Automated = []bool{true, true, true}
					for actor := range teams {
						if selection == "ap" && actor == 0 {
							continue
						}
						ctx.Actor = actor
						order, err := m.BotAction(ctx, match)
						if err != nil || len(order) == 0 {
							t.Fatalf("Missing legal choice for seat %d (%s): %v", actor, selection, err)
						}
						match, err = m.Apply(ctx, match, order)
						if err != nil {
							t.Fatal(err)
						}
					}
					delta, err := m.StreamView(match, 0, initialView.Cursor)
					if err != nil {
						t.Fatal(err)
					}
					stream := delta.Data.(map[string]any)
					bytes, err := base64.StdEncoding.DecodeString(stream["operations"].(string))
					if err != nil || len(bytes) != 12*len(teams) {
						t.Fatal("Picking must use one 12-byte operation per actor", len(bytes), err)
					}
					if stream["options"] != nil || stream["selection"] != nil || stream["easy"] != nil || stream["preparationSeconds"] != nil {
						t.Fatal("Match options leaked into an operation delta")
					}
				}
				finalFrame := baseFrame + 6
				if selection == "ar" {
					finalFrame = 60
				}
				match = advanceOpening(t, m, &ctx, match, finalFrame)
				checkOptionsSnapshot(t, match, selection, easy, teams)
				ctx.Now = now.Add(60 * time.Second)
				match, err = m.Restore(ctx, match)
				if err != nil {
					t.Fatal(err)
				}
				match, err = m.Reclaim(ctx, match)
				if err != nil {
					t.Fatal(err)
				}
				checkOptionsSnapshot(t, match, selection, easy, teams)
				stream, err := m.StreamView(match, 1, "")
				if err != nil {
					t.Fatal(err)
				}
				for _, field := range []string{"options", "selection", "easy", "preparationSeconds"} {
					if _, present := stream.Data.(map[string]any)[field]; present {
						t.Fatal("ordinary stream included room options", field)
					}
				}
				final, err := decode(match)
				if err != nil || final.Epoch != first.Epoch || final.Data.Frame != finalFrame || final.Data.Phase != "playing" {
					t.Fatal("restore changed epoch or frame", err)
				}
				cases = append(cases, map[string]any{"selection": selection, "easy": easy, "teams": teams, "phase": final.Data.Phase, "frame": final.Data.Frame, "checksum": final.Data.Checksum, "players": final.Data.Players, "pickBytes": 12 * len(final.Operations)})
			})
		}
	}
	path := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-options")
	if err := os.MkdirAll(path, 0755); err != nil {
		t.Fatal(err)
	}
	body, err := json.MarshalIndent(map[string]any{"passed": !t.Failed() && len(cases) == 8, "cases": cases}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(path, "engine.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestRoomOptionsLegacyRestore(t *testing.T) {
	m := Module()
	ctx := gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000)}
	match, err := m.Start(ctx, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	state, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	var checkpoint map[string]json.RawMessage
	if err = json.Unmarshal(state.Data.State, &checkpoint); err != nil {
		t.Fatal(err)
	}
	for _, option := range []string{"", `{"selection":"wrong","easy":false}`, `{"selection":"ap","easy":3}`, `{"selection":"ar","preparationSeconds":null}`, `{"preparationSeconds":90.0}`, `{"preparationSeconds":150}`, `null`} {
		if option == "" {
			delete(checkpoint, "options")
		} else {
			checkpoint["options"] = json.RawMessage(option)
		}
		state.Data.State, err = json.Marshal(checkpoint)
		if err != nil {
			t.Fatal(err)
		}
		match.Data, err = json.Marshal(state)
		if err != nil {
			t.Fatal(err)
		}
		restored, err := m.Restore(ctx, match)
		if option != "" {
			if err == nil {
				t.Fatal("restored invalid settings", option)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		checkOptionsSnapshot(t, restored, "ap", false, []int{0, 1})
	}
}
