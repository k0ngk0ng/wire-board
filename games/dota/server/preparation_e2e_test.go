package dota

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func checkPreparationSeconds(t *testing.T, raw json.RawMessage, want int) {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	value, present := fields["preparationSeconds"]
	if want == 60 {
		if present {
			t.Fatalf("default preparation time must be omitted, got %s", value)
		}
		return
	}
	if !present || string(value) != fmt.Sprint(want) {
		t.Fatalf("expected explicit preparationSeconds=%d, got %s", want, value)
	}
}

func TestPreparationSecondsConfiguration(t *testing.T) {
	m := Module()
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "preparation-go")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	records := []any{}
	defer func() {
		deadlineWrite(t, output, "configuration.json", map[string]any{"passed": !t.Failed(), "cases": records})
	}()
	for _, seconds := range []int{-1, 0, 30, 60, 90, 120, 180} {
		t.Run(fmt.Sprint(seconds), func(t *testing.T) {
			raw := map[string]any{"selection": "normal", "easy": true, "factions": []int{0, 1}}
			want := seconds
			if seconds >= 0 {
				raw["preparationSeconds"] = seconds
			} else {
				want = 60
			}
			body, err := json.Marshal(raw)
			if err != nil {
				t.Fatal(err)
			}
			configured, err := m.Configure(10, body)
			if err != nil {
				t.Fatal(err)
			}
			checkPreparationSeconds(t, configured, want)
			ctx := gameapi.PreparationContext{Actor: 0, Capacity: 10, Host: true, Bots: []bool{false, true}}
			forged := json.RawMessage(`{"type":"faction","team":1,"preparationSeconds":90}`)
			if _, err = m.Prepare(ctx, configured, forged); err == nil {
				t.Fatal("faction changed the preparation length")
			}
			changed, err := m.Prepare(ctx, configured, json.RawMessage(`{"type":"faction","team":1}`))
			if err != nil {
				t.Fatal(err)
			}
			checkPreparationSeconds(t, changed, want)
			reconciled, err := m.ReconcileSeats(gameapi.SeatChange{Capacity: 10, Previous: []int{0, 1, -1}, Bots: []bool{false, true, false}}, changed, changed)
			if err != nil {
				t.Fatal(err)
			}
			checkPreparationSeconds(t, reconciled, want)
			actors, err := teamOptions(3, reconciled)
			if err != nil {
				t.Fatal(err)
			}
			if actors.Selection != "normal" || !actors.Easy || !reflect.DeepEqual(actors.PlayerTeams, []int{1, 0, 0}) {
				t.Fatal("faction change lost setup", actors)
			}
			startPayload, err := json.Marshal(actors)
			if err != nil {
				t.Fatal(err)
			}
			checkPreparationSeconds(t, startPayload, want)
			records = append(records, map[string]any{"input": raw, "configured": configured, "changed": changed, "reconciled": reconciled, "start": json.RawMessage(startPayload)})
		})
	}
	for _, invalid := range []string{"null", "false", "true", `"60"`, `"0"`, "60.0", "30.5", "6e1", "-1", "1", "29", "31", "59", "61", "89", "91", "119", "121", "179", "181", "3600", "[]", "{}"} {
		raw := json.RawMessage(`{"preparationSeconds":` + invalid + `}`)
		if _, err := m.Configure(2, raw); err == nil {
			t.Errorf("configured invalid preparation time %s", invalid)
		}
		if _, err := teamOptions(2, raw); err == nil {
			t.Errorf("start options accepted invalid preparation time %s", invalid)
		}
	}
}

func TestPreparationSecondsEngine(t *testing.T) {
	m := Module()
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "preparation-go")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	cases := []any{}
	defer func() {
		deadlineWrite(t, output, "engine.json", map[string]any{"passed": !t.Failed(), "identity": rulesIdentity, "cases": cases})
	}()
	for _, selection := range []string{"ap", "normal", "ar", "sd"} {
		for _, seconds := range []int{0, 30, 60, 90, 120, 180} {
			t.Run(fmt.Sprintf("%s-%d", selection, seconds), func(t *testing.T) {
				ctx := gameapi.Context{Players: 2, Actor: 0, Now: time.UnixMilli(1800000000000), Automated: []bool{false, false}}
				raw := json.RawMessage(fmt.Sprintf(`{"selection":"%s","preparationSeconds":%d}`, selection, seconds))
				match, err := m.Start(ctx, raw)
				if err != nil {
					t.Fatal(err)
				}
				waveAt := seconds * 20
				if seconds == 0 {
					waveAt = map[string]int{"ap": 3020, "normal": 2120, "ar": 1820, "sd": 2420}[selection]
				}
				check := func(current gameapi.Match) {
					t.Helper()
					openingState(t, m, current, waveAt)
					game, err := decode(current)
					if err != nil {
						t.Fatal(err)
					}
					var checkpoint struct {
						Options json.RawMessage `json:"options"`
					}
					if err = json.Unmarshal(game.Data.State, &checkpoint); err != nil {
						t.Fatal(err)
					}
					checkPreparationSeconds(t, checkpoint.Options, seconds)
				}
				check(match)
				if seconds == 30 && (selection == "ap" || selection == "normal") {
					match = advanceOpening(t, m, &ctx, match, 299)
					match = openingAction(t, m, ctx, match, 0, input{Command: "pick", Arg: 0}, false)
					match = advanceOpening(t, m, &ctx, match, 300)
					match = openingAction(t, m, ctx, match, 0, input{Command: "pick", Arg: 0}, true)
					match = advanceOpening(t, m, &ctx, match, 302)
					state, heroes := openingState(t, m, match, waveAt)
					if state.Phase != "picking" || heroes[0].Key != "sven" || heroes[0].Gold != map[string]int{"ap": 4125, "normal": 4300}[selection] {
						t.Fatal("short preparation charged before stock", heroes)
					}
					check(match)
				}
				ctx.Now = ctx.Now.Add(time.Minute)
				restored, err := m.Restore(ctx, deadlineJSON(t, match))
				if err != nil {
					t.Fatal(err)
				}
				check(restored)
				if deadlineChecksum(t, m, restored) != deadlineChecksum(t, m, match) {
					t.Fatal("restore changed clock or setup")
				}
				cases = append(cases, map[string]any{"selection": selection, "seconds": seconds, "waveAt": waveAt, "checksum": deadlineChecksum(t, m, restored)})
			})
		}
	}
}
