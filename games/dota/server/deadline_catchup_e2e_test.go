package dota

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type deadlineUnit struct {
	ID     int    `json:"id"`
	Key    string `json:"key"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Skills []int  `json:"skills"`
}

type deadlineSnapshot struct {
	Epoch    string `json:"epoch"`
	Frame    int    `json:"frame"`
	Revision int    `json:"revision"`
	State    struct {
		Frame     int               `json:"frame"`
		Phase     string            `json:"phase"`
		Units     []deadlineUnit    `json:"units"`
		Pending   []json.RawMessage `json:"pending"`
		Sequences []int             `json:"sequences"`
	} `json:"state"`
}

func deadlineRead(t *testing.T, module gameapi.Module, match gameapi.Match) deadlineSnapshot {
	t.Helper()
	value, err := module.SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var result deadlineSnapshot
	if err = json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func deadlineChecksum(t *testing.T, module gameapi.Module, match gameapi.Match) string {
	t.Helper()
	value, err := module.View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		Checksum string `json:"checksum"`
	}
	if err = json.Unmarshal(raw, &result); err != nil || result.Checksum == "" {
		t.Fatal("missing public rule checksum", err)
	}
	return result.Checksum
}

func deadlineJSON(t *testing.T, match gameapi.Match) gameapi.Match {
	t.Helper()
	raw, err := json.Marshal(match)
	if err != nil {
		t.Fatal(err)
	}
	var result gameapi.Match
	if err = json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func deadlineAnchor(t *testing.T, match gameapi.Match) int64 {
	t.Helper()
	var result struct {
		Started int64 `json:"started"`
	}
	if err := json.Unmarshal(match.Data, &result); err != nil {
		t.Fatal(err)
	}
	return result.Started
}

func deadlineWrite(t *testing.T, output, name string, value any) {
	t.Helper()
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Error(err)
		return
	}
	if err = os.WriteFile(filepath.Join(output, name), append(raw, '\n'), 0644); err != nil {
		t.Error(err)
	}
}

func TestDeadlineCatchupPublicModule(t *testing.T) {
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "deadline-catchup")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	report := map[string]any{"passed": false, "scope": "Public Module Start/Apply/OnTimer/SyncSnapshot, bounded catch-up, persisted JSON and one-frame checksum reference", "embeddedIdentity": rulesIdentity, "nativeRuntimeObserved": false}
	defer func() {
		report["passed"] = !t.Failed()
		deadlineWrite(t, output, "result.json", report)
	}()
	sourceHashes := map[string]string{}
	for _, name := range []string{"module.go", "deadline_catchup_e2e_test.go", "rules_data.go"} {
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256(raw)
		sourceHashes[name] = hex.EncodeToString(sum[:])
	}
	report["sourceHashes"] = sourceHashes
	module := Module()
	start := time.UnixMilli(1800000000000)
	context := gameapi.Context{Players: 2, Actor: 0, Now: start, Automated: []bool{false, false}}
	base, err := module.Start(context, nil)
	if err != nil {
		t.Fatal(err)
	}
	base = advanceOpening(t, module, &context, base, tavernUnlockFrame)
	opened := context.Now
	initial := deadlineRead(t, module, base)
	report["openingFrame"] = initial.Frame
	applyInput := func(current *testing.T, match gameapi.Match, now time.Time, actor int, command string, fields map[string]any) gameapi.Match {
		current.Helper()
		checkpoint := deadlineRead(current, module, match)
		values := map[string]any{"type": "operation", "epoch": checkpoint.Epoch, "sequence": checkpoint.State.Sequences[actor] + 1, "command": command}
		for key, value := range fields {
			values[key] = value
		}
		raw, e := json.Marshal(values)
		if e != nil {
			current.Fatal(e)
		}
		ctx := context
		ctx.Actor, ctx.Now = actor, now
		next, e := module.Apply(ctx, match, raw)
		if e != nil {
			current.Fatal(e)
		}
		return next
	}
	for actor := 0; actor < 2; actor++ {
		base = applyInput(t, base, opened, actor, "pick", map[string]any{"arg": actor})
	}
	deadlineWrite(t, output, "initial-checkpoint.json", base)
	reference := deadlineJSON(t, base)
	forks := map[int]gameapi.Match{}
	trace := []map[string]any{}
	for frame := 1; frame <= 120; frame++ {
		ctx := context
		ctx.Actor, ctx.Now = -1, opened.Add(time.Duration(frame)*50*time.Millisecond)
		reference, err = module.OnTimer(ctx, reference)
		if err != nil {
			t.Fatal(err)
		}
		if deadlineRead(t, module, reference).Frame != initial.Frame+frame {
			t.Fatal("one-frame reference did not execute exactly one frame", frame)
		}
		trace = append(trace, map[string]any{"frame": initial.Frame + frame, "checksum": deadlineChecksum(t, module, reference)})
		if frame >= 119 {
			forks[frame] = deadlineJSON(t, reference)
		}
	}
	report["initialReferenceFrames"] = trace
	cases := []map[string]any{}
	for _, debt := range []int{119, 120, 121, 239, 240, 241} {
		entry := map[string]any{"debtFrames": debt, "passed": false}
		cases = append(cases, entry)
		t.Run(fmt.Sprintf("frames-%d", debt), func(t *testing.T) {
			defer func() { entry["passed"] = !t.Failed() }()
			match := deadlineJSON(t, base)
			ctx := context
			ctx.Actor, ctx.Now = -1, opened.Add(time.Duration(debt)*50*time.Millisecond)
			before := deadlineRead(t, module, match)
			deadlineWrite(t, output, fmt.Sprintf("before-%d.json", debt), match)
			match, err = module.OnTimer(ctx, match)
			if err != nil {
				t.Fatal(err)
			}
			after := deadlineRead(t, module, match)
			firstFrame := min(debt, 120)
			entry["firstFrame"], entry["firstDeadline"], entry["firstNow"] = after.Frame, match.SystemDeadline, ctx.Now.UnixMilli()
			deadlineWrite(t, output, fmt.Sprintf("first-%d.json", debt), match)
			if after.Frame-before.Frame != firstFrame || deadlineAnchor(t, match) != start.UnixMilli() || after.Epoch != initial.Epoch {
				t.Fatal("catch-up skipped frames or changed Started/epoch", before.Frame, after.Frame, deadlineAnchor(t, match))
			}
			if match.SystemDeadline <= ctx.Now.UnixMilli() {
				t.Fatalf("uncommittable timer result: debt=%d frame=%d deadline=%d now=%d", debt, after.Frame, match.SystemDeadline, ctx.Now.UnixMilli())
			}
			if match.SystemDeadline != ctx.Now.UnixMilli()+50 {
				t.Fatal("next timer must be exactly one50ms service interval ahead")
			}
			if deadlineChecksum(t, module, match) != deadlineChecksum(t, module, forks[firstFrame]) {
				t.Fatal("bounded batch differs from real one-frame reference")
			}
			peer := deadlineJSON(t, match)
			reference = deadlineJSON(t, forks[firstFrame])
			futureDeadline := match.SystemDeadline
			for _, action := range []struct {
				command string
				fields  map[string]any
			}{{"learn", map[string]any{"arg": 0}}, {"move", map[string]any{"x": -6200, "y": -6400}}} {
				match = applyInput(t, match, ctx.Now, 0, action.command, action.fields)
				peer = applyInput(t, peer, ctx.Now, 0, action.command, action.fields)
				reference = applyInput(t, reference, ctx.Now, 0, action.command, action.fields)
				if match.SystemDeadline != futureDeadline || peer.SystemDeadline != futureDeadline {
					t.Fatal("Apply resurrected an old logical deadline instead of preserving requeue")
				}
			}
			peer = deadlineJSON(t, peer)
			deadlineWrite(t, output, fmt.Sprintf("pending-%d.json", debt), peer)
			chunks := []map[string]any{}
			frameChecks := []map[string]any{}
			for index := 0; index < 5; index++ {
				before = deadlineRead(t, module, match)
				ctx.Now = time.UnixMilli(match.SystemDeadline)
				match, err = module.OnTimer(ctx, match)
				if err != nil {
					t.Fatal(err)
				}
				peer, err = module.OnTimer(ctx, peer)
				if err != nil {
					t.Fatal(err)
				}
				after = deadlineRead(t, module, match)
				advanced := after.Frame - before.Frame
				chunks = append(chunks, map[string]any{"beforeFrame": before.Frame, "afterFrame": after.Frame, "now": ctx.Now.UnixMilli(), "deadline": match.SystemDeadline})
				if advanced < 1 || advanced > 120 || deadlineAnchor(t, match) != start.UnixMilli() || match.SystemDeadline <= ctx.Now.UnixMilli() {
					t.Fatal("catch-up violated bounded progress or future deadline", chunks)
				}
				if err = module.ValidateMatch(match, 2); err != nil {
					t.Fatal(err)
				}
				for frame := before.Frame + 1; frame <= after.Frame; frame++ {
					step := context
					step.Actor, step.Now = -1, start.Add(time.Duration(frame)*50*time.Millisecond)
					reference, err = module.OnTimer(step, reference)
					if err != nil {
						t.Fatal(err)
					}
					if deadlineRead(t, module, reference).Frame != frame {
						t.Fatal("reference lost an intervening frame", frame)
					}
					frameChecks = append(frameChecks, map[string]any{"frame": frame, "checksum": deadlineChecksum(t, module, reference)})
				}
				checksum := deadlineChecksum(t, module, match)
				if checksum != deadlineChecksum(t, module, peer) || checksum != deadlineChecksum(t, module, reference) || !reflect.DeepEqual(after, deadlineRead(t, module, peer)) {
					t.Fatal("JSON-recovered or one-frame reference diverged after accepted inputs")
				}
				if after.Frame == int((ctx.Now.UnixMilli()-start.UnixMilli())/50) && len(after.State.Pending) == 0 {
					break
				}
			}
			entry["chunks"], entry["oneFrameChecksums"] = chunks, frameChecks
			if after.Frame != int((ctx.Now.UnixMilli()-start.UnixMilli())/50) || len(after.State.Pending) != 0 {
				t.Fatal("bounded scheduling never completed debt or pending input")
			}
			var hero deadlineUnit
			for _, unit := range after.State.Units {
				if unit.ID == 1 {
					hero = unit
				}
			}
			if hero.Key != "sven" || len(hero.Skills) != 4 || hero.Skills[0] != 1 || hero.X <= -6864*256 {
				t.Fatal("accepted learn/move remained invisible after catch-up", hero)
			}
			stable, e := module.OnTimer(ctx, match)
			if e != nil || !reflect.DeepEqual(stable, match) {
				t.Fatal("no-debt callback invented state or scheduling", e)
			}
			entry["finalFrame"], entry["checksum"], entry["hero"] = after.Frame, deadlineChecksum(t, module, match), hero
			deadlineWrite(t, output, fmt.Sprintf("final-%d.json", debt), match)
		})
	}
	report["cases"] = cases
	t.Run("no-debt-and-zero-deadline", func(t *testing.T) {
		for _, milliseconds := range []int{0, 49} {
			for _, zero := range []bool{false, true} {
				match := deadlineJSON(t, base)
				if zero {
					match.SystemDeadline = 0
				}
				ctx := context
				ctx.Actor, ctx.Now = -1, opened.Add(time.Duration(milliseconds)*time.Millisecond)
				next, e := module.OnTimer(ctx, match)
				if e != nil || !reflect.DeepEqual(next, match) {
					t.Fatal("no-debt callback changed frame/deadline", milliseconds, zero, e)
				}
			}
		}
		report["noDebtZeroDeadline"] = true
	})
	t.Run("public-restore-pending-json", func(t *testing.T) {
		match := applyInput(t, deadlineJSON(t, forks[120]), opened.Add(120*50*time.Millisecond), 0, "learn", map[string]any{"arg": 0})
		ctx := context
		ctx.Actor, ctx.Now = -1, start.Add(time.Hour)
		restored, e := module.Restore(ctx, deadlineJSON(t, match))
		if e != nil {
			t.Fatal(e)
		}
		peer, e := module.Restore(ctx, deadlineJSON(t, match))
		if e != nil {
			t.Fatal(e)
		}
		anchor := ctx.Now.UnixMilli() - int64(initial.Frame+120)*50
		if deadlineAnchor(t, restored) != anchor || restored.SystemDeadline != ctx.Now.UnixMilli()+50 || deadlineChecksum(t, module, restored) != deadlineChecksum(t, module, match) {
			t.Fatal("public Restore changed its explicit offline rebase contract")
		}
		for index := 0; index < 2; index++ {
			ctx.Now = time.UnixMilli(restored.SystemDeadline)
			restored, e = module.OnTimer(ctx, restored)
			if e != nil {
				t.Fatal(e)
			}
			peer, e = module.OnTimer(ctx, peer)
			if e != nil || !bytes.Equal(restored.Data, peer.Data) || deadlineAnchor(t, restored) != anchor {
				t.Fatal("JSON public Restore diverged or timer rebased Started", e)
			}
		}
		checkpoint := deadlineRead(t, module, restored)
		if checkpoint.Frame != initial.Frame+122 || len(checkpoint.State.Pending) != 0 || checkpoint.State.Sequences[0] != 2 {
			t.Fatal("restored pending operation was lost or repeated")
		}
		report["publicRestore"] = map[string]any{"frame": checkpoint.Frame, "checksum": deadlineChecksum(t, module, restored), "started": anchor}
		deadlineWrite(t, output, "restored-final.json", restored)
	})
	t.Run("ended-zero-deadline-fixture", func(t *testing.T) {
		match := deadlineJSON(t, forks[120])
		var outer map[string]json.RawMessage
		var data map[string]json.RawMessage
		var checkpoint map[string]json.RawMessage
		if err = json.Unmarshal(match.Data, &outer); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(outer["data"], &data); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(data["state"], &checkpoint); err != nil {
			t.Fatal(err)
		}
		checkpoint["phase"], checkpoint["winner"] = json.RawMessage(`"ended"`), json.RawMessage(`0`)
		data["state"], err = json.Marshal(checkpoint)
		if err != nil {
			t.Fatal(err)
		}
		data["phase"], data["winner"] = json.RawMessage(`"ended"`), json.RawMessage(`0`)
		outer["data"], err = json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		match.Data, err = json.Marshal(outer)
		if err != nil {
			t.Fatal(err)
		}
		match.SystemDeadline = 0
		ctx := context
		ctx.Actor, ctx.Now = -1, opened.Add(241*50*time.Millisecond)
		next, e := module.OnTimer(ctx, match)
		if e != nil || next.SystemDeadline != 0 || next.Result == nil || !reflect.DeepEqual(next.Result.Winners, []int{0}) || deadlineAnchor(t, next) != start.UnixMilli() {
			t.Fatal("ended fixture rearmed its timer or lost platform winners", e)
		}
		if e = module.ValidateMatch(next, 2); e != nil {
			t.Fatal(e)
		}
		report["endedFixture"] = map[string]any{"deadline": next.SystemDeadline, "frame": deadlineRead(t, module, next).Frame, "winners": next.Result.Winners, "explicitPhaseFixture": true}
		deadlineWrite(t, output, "ended-final.json", next)
	})
}
