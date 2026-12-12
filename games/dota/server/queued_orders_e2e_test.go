package dota

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestPlatformQueuedOrders(t *testing.T) {
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "queued-operations")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	report := map[string]any{"passed": false, "scope": "Actual platform JSON input, embedded Goja rules, authoritative FIFO, immediate cancellation and compact operation stream", "nativeRuntimeObserved": false}
	defer func() {
		report["passed"] = !t.Failed()
		raw, err := json.MarshalIndent(report, "", "  ")
		if err != nil {
			t.Error(err)
			return
		}
		if err = os.WriteFile(filepath.Join(output, "go-platform.json"), raw, 0644); err != nil {
			t.Error(err)
		}
	}()
	module := Module()
	start := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Players: 2, Actor: 0, Now: start, Automated: []bool{false, false}}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	action := func(actor int, command string, sequence int, fields map[string]any) {
		t.Helper()
		ctx.Actor = actor
		values := map[string]any{"type": "operation", "epoch": initial.Epoch, "sequence": sequence, "command": command}
		for key, value := range fields {
			values[key] = value
		}
		raw, e := json.Marshal(values)
		if e != nil {
			t.Fatal(e)
		}
		match, e = module.Apply(ctx, match, raw)
		if e != nil {
			t.Fatal(e)
		}
	}
	advance := func(milliseconds int) state {
		t.Helper()
		ctx.Actor = -1
		ctx.Now = start.Add(time.Duration(milliseconds) * time.Millisecond)
		var e error
		match, e = module.OnTimer(ctx, match)
		if e != nil {
			t.Fatal(e)
		}
		current, e := decode(match)
		if e != nil {
			t.Fatal(e)
		}
		return current
	}
	type unitProjection struct {
		ID         int            `json:"id"`
		Order      map[string]any `json:"order"`
		SkillState struct {
			Queue []Operation `json:"orderQueue"`
		} `json:"skillState"`
	}
	hero := func(current state) unitProjection {
		t.Helper()
		var snapshot struct {
			Units []unitProjection `json:"units"`
		}
		if e := json.Unmarshal(current.Data.State, &snapshot); e != nil {
			t.Fatal(e)
		}
		for _, unit := range snapshot.Units {
			if unit.ID == 1 {
				return unit
			}
		}
		t.Fatal("platform hero missing")
		return unitProjection{}
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	start = ctx.Now
	action(0, "pick", 1, map[string]any{"arg": 0})
	action(1, "pick", 1, map[string]any{"arg": 1})
	advance(100)
	action(0, "move", 2, map[string]any{"x": -960, "y": 832})
	action(0, "move", 3, map[string]any{"x": -660, "y": 832, "queue": true})
	queued := advance(200)
	unit := hero(queued)
	report["queuedFrame"] = queued.Data.Frame
	report["queuedHero"] = unit
	if unit.Order["type"] != "move" || unit.Order["x"] != float64(-960) || len(unit.SkillState.Queue) != 1 || unit.SkillState.Queue[0].X != -660 {
		t.Fatal("platform Shift order replaced active move instead of entering authoritative FIFO")
	}
	action(0, "stop", 4, nil)
	stopped := advance(300)
	unit = hero(stopped)
	if len(unit.SkillState.Queue) != 0 || len(unit.Order) != 0 {
		t.Fatal("immediate platform stop did not clear active and queued orders")
	}
	stream, err := packOperations(stopped.Operations)
	if err != nil {
		t.Fatal(err)
	}
	bytes, err := base64.StdEncoding.DecodeString(stream)
	if err != nil {
		t.Fatal(err)
	}
	queuedCount := 0
	for _, operation := range stopped.Operations {
		if operation.Queue {
			queuedCount++
		}
	}
	if queuedCount != 1 || len(bytes) != 76 {
		t.Fatal("platform compact stream lost queue flag or changed ordinary operation lengths", queuedCount, len(bytes))
	}
	report["stream"] = stream
	report["streamBytes"] = len(bytes)
	report["operations"] = stopped.Operations
	report["stopFrame"] = stopped.Data.Frame
	report["checksum"] = stopped.Data.Checksum
}
