package dota

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestPlatformMotionRoster(t *testing.T) {
	if os.Getenv("DOTA_PLATFORM_ROSTER") != "1" {
		t.Skip("set DOTA_PLATFORM_ROSTER=1 for the twelve platform rooms")
	}
	result, err := exec.Command("node", "../tests/platform_motion_roster.mjs").CombinedOutput()
	if err != nil {
		t.Fatalf("roster reference %v %.900s", err, result)
	}
	content := readRouteFile(t, filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-motion", "roster-reference.json"))
	var source struct {
		Identity string
		Batches  []struct {
			Keys, Moved []string
			Initial     string
			Ticks       []sceneTick
		}
		Operations, Payload, Maximum, Casts, Rejected int
	}
	if err = json.Unmarshal(content, &source); err != nil || source.Identity != rulesIdentity || len(source.Batches) != 12 || source.Casts != 448 || source.Maximum != 20 {
		t.Fatal("roster coverage", err)
	}
	module := Module()
	report := map[string]any{"reference": routeDigest(content), "attemptedSkillCommands": source.Casts, "rejectedOrders": source.Rejected}
	defer motionReport(t, "roster-platform", report)
	seen := map[string]bool{}
	var frames, orders, payload, records int
	var summaries []map[string]any
	for i, batch := range source.Batches {
		if !slices.Equal(batch.Keys, batch.Moved) || len(batch.Ticks) != 44 {
			t.Fatal("inactive roster", batch.Keys)
		}
		for _, key := range batch.Keys {
			if seen[key] {
				t.Fatal("repeated hero", key)
			}
			seen[key] = true
		}
		ctx := gameapi.Context{Players: len(batch.Keys), Actor: -1, Now: time.UnixMilli(1800000000000), Automated: make([]bool, len(batch.Keys))}
		current, err := module.Start(ctx, json.RawMessage(`{"selection":"ap","preparationSeconds":60}`))
		if err != nil {
			t.Fatal(err)
		}
		current = advanceOpening(t, module, &ctx, current, 1196)
		if deadlineChecksum(t, module, current) != batch.Initial {
			t.Fatal("initial state", i)
		}
		view, err := module.StreamView(current, 0, "")
		if err != nil {
			t.Fatal(err)
		}
		cursor := view.Cursor
		for _, tick := range batch.Ticks {
			prior := bytes.Clone(current.Data)
			old := current
			for _, op := range tick.Orders {
				if op.Frame != tick.Frame+1 {
					t.Fatal("wrong input delay", op)
				}
				current = openingAction(t, module, ctx, current, op.Actor, input{Command: op.Type, Arg: op.Arg, Target: op.Target, X: op.X, Y: op.Y, Queue: op.Queue}, true)
				payload += payloadFor(op.Type).length
				orders++
			}
			if tick.Frame == 1202 {
				readCell(current.Data).Store(nil)
				if _, err = module.Start(ctx, nil); err != nil {
					t.Fatal(err)
				}
				current, err = module.Restore(ctx, deadlineJSON(t, current))
				if err != nil {
					t.Fatal(err)
				}
			}
			ctx.Now = ctx.Now.Add(50 * time.Millisecond)
			current, err = module.OnTimer(ctx, current)
			if err != nil || !bytes.Equal(old.Data, prior) {
				t.Fatal("clock or state mutation", i, tick.Frame, err)
			}
			actual, err := decode(current)
			if err != nil || actual.Data.Frame != tick.Frame || actual.Data.Checksum != tick.Checksum || actual.Data.Phase != tick.Phase {
				t.Fatal("diverged", batch.Keys, tick.Frame, actual.Data.Checksum, tick.Checksum, err)
			}
			var body struct {
				Units []json.RawMessage
				Wave  int
			}
			if err = json.Unmarshal(actual.Data.State, &body); err != nil || body.Wave != tick.Wave {
				t.Fatal("wave", i, tick.Frame, err)
			}
			compareMotionFrame(t, actual.Data, tick, body.Units)
			encoded, err := packOperations(tick.Orders)
			if err != nil {
				t.Fatal(err)
			}
			for seat := range ctx.Players {
				view, err = module.StreamView(current, seat, cursor)
				if err != nil || len(tick.Orders) > 0 && (view.Unchanged || view.Data.(map[string]any)["operations"] != encoded) {
					t.Fatal("projection", seat, tick.Frame, err)
				}
			}
			cursor = view.Cursor
			records += len(body.Units)
			frames++
		}
		summaries = append(summaries, map[string]any{"keys": batch.Keys, "checksum": deadlineChecksum(t, module, current)})
	}
	if len(seen) != 112 || orders != source.Operations || payload != source.Payload {
		t.Fatal("incomplete platform roster", len(seen), orders, payload)
	}
	report["heroes"], report["batches"], report["frames"] = len(seen), summaries, frames
	report["orders"], report["payload"], report["positions"] = orders, payload, records
	t.Log(len(seen), orders, payload, frames, records)
}
