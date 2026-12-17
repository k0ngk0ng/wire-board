package dota

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type hostTestView struct {
	Hosted                              bool
	Host, Term, Revision, Frame, Winner int
	Epoch, Checksum, Operations, Queue  string
	Sequences                           []int
}

func TestBrowserHostRelay(t *testing.T) {
	dir := filepath.Join("..", "..", "..", ".local", "dota", "validation", "browser-host")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	report := map[string]any{"identity": rulesIdentity}
	defer func() { report["passed"] = !t.Failed(); deadlineWrite(t, dir, "relay.json", report) }()
	now := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Now: now, Players: 3, Actor: 1, Automated: []bool{false, false, true}}
	start := time.Now()
	module, err := NewModule()
	if err != nil {
		t.Fatal(err)
	}
	if module.Validate() != nil || module.IsHostControl == nil || module.OnAutomationChange == nil {
		t.Fatal("browser host registration")
	}
	initial, err := module.Start(ctx, json.RawMessage(`{"selection":"sd","preparationSeconds":30,"playerTeams":[1,0,0]}`))
	cold := time.Since(start).Microseconds()
	report["coldUs"] = cold
	report["initialBytes"] = len(initial.Data)
	if err != nil || cold >= 100000 || initial.SystemDeadline != 0 || len(initial.Data) > 2048 || bytes.Contains(initial.Data, []byte("units")) || !initial.HasComputerPlayers {
		t.Fatal("cold host start", err, cold, initial.SystemDeadline, len(initial.Data))
	}
	if err = module.ValidateMatch(initial, 3); err != nil {
		t.Fatal(err)
	}
	read := func(match gameapi.Match, actor int) hostTestView {
		v, e := module.SyncSnapshot(match, actor)
		if e != nil {
			t.Fatal(e)
		}
		raw, _ := json.Marshal(v)
		var result hostTestView
		if json.Unmarshal(raw, &result) != nil || !result.Hosted || bytes.Contains(raw, []byte(`"state":`)) || !bytes.Contains(raw, []byte(`"preparationSeconds":30`)) {
			t.Fatal("non-relay snapshot", string(raw))
		}
		return result
	}
	first := read(initial, 0)
	if first.Host != 1 || first.Term != 1 || first.Frame != 0 || first.Epoch == "" || first.Winner != -1 {
		t.Fatal(first)
	}
	apply := func(m gameapi.Match, actor int, ms int64, msg map[string]any, ok bool) gameapi.Match {
		input := map[string]any{"epoch": first.Epoch, "term": 1}
		for k, v := range msg {
			input[k] = v
		}
		b, _ := json.Marshal(input)
		c := ctx
		c.Actor = actor
		c.Now = now.Add(time.Duration(ms) * time.Millisecond)
		before := bytes.Clone(m.Data)
		next, e := module.Apply(c, m, b)
		if !bytes.Equal(before, m.Data) || (e == nil) != ok || module.AcceptStale(c, m, b) != ok {
			t.Fatalf("actor %d at %d %+v ok %v error %v", actor, ms, msg, ok, e)
		}
		if !ok {
			return m
		}
		if e = module.ValidateMatch(next, 3); e != nil {
			t.Fatal(e)
		}
		if next.SystemDeadline != 0 {
			t.Fatal("simulation clock scheduled")
		}
		return next
	}
	initialView, _ := module.StreamView(initial, 0, "")
	order := map[string]any{"type": "operation", "command": "move", "sequence": 1, "x": -140, "y": 400}
	queued := apply(initial, 0, 10, order, true)
	apply(queued, 0, 10, order, false)
	apply(initial, 0, 10, map[string]any{"type": "operation", "command": "move", "sequence": 1, "x": 8192}, false)
	apply(initial, 0, 10, map[string]any{"type": "operation", "command": "learn", "sequence": 1, "queue": true}, false)
	apply(initial, 0, 10, map[string]any{"type": "operation", "command": "restart", "sequence": 1}, false)
	apply(initial, 0, 10, map[string]any{"type": "operation", "command": "stop", "sequence": 1, "epoch": "stale"}, false)
	if read(queued, 1).Queue == "" || read(queued, -1).Queue != "" {
		t.Fatal("pending delivery")
	}
	pack := func(ops ...Operation) string {
		value, e := packOperations(ops)
		if e != nil {
			t.Fatal(e)
		}
		return value
	}
	op := Operation{Type: "move", Sequence: 1, Frame: 2, Actor: 0, X: -140, Y: 400}
	bot := Operation{Type: "stop", Sequence: 1, Frame: 3, Actor: 2}
	packet := func(data string) map[string]any {
		return map[string]any{"type": "hostFrame", "base": 0, "frame": 10, "checksum": "12345678", "operations": data}
	}
	bad := op
	bad.X++
	apply(queued, 1, 500, packet(pack(bad)), false)
	apply(queued, 0, 500, packet(pack(op)), false)
	apply(initial, 1, 500, packet(pack(op)), false)
	apply(queued, 1, 500, packet("AAAA"), false)
	apply(queued, 1, 500, packet(pack(op, op)), false)
	apply(queued, 1, 500, packet(pack(bot, op)), false)
	for k, v := range map[string]any{"frame": 121, "checksum": "no", "base": 1, "term": 2, "epoch": "another"} {
		p := packet("")
		p[k] = v
		apply(queued, 1, 500, p, false)
	}
	good := packet(pack(op, bot))
	auto := ctx
	auto.Automated = []bool{false, true, true}
	trial, err := module.OnAutomationChange(auto, queued)
	if err != nil {
		t.Fatal(err)
	}
	manual, _ := json.Marshal(map[string]any{"epoch": first.Epoch, "term": 1, "type": "operation", "sequence": 1, "command": "stop"})
	if module.IsHostControl(auto, trial, manual) {
		t.Fatal("manual input through automation")
	}
	active := apply(queued, 1, 500, good, true)
	apply(active, 1, 501, good, false)
	view := read(active, 1)
	if view.Frame != 10 || view.Revision != 2 || view.Queue != "" || view.Operations != good["operations"] || !reflect.DeepEqual(view.Sequences, []int{1, 0, 1}) {
		t.Fatal(view)
	}
	delta, e := module.StreamView(active, 0, initialView.Cursor)
	if e != nil || delta.Unchanged || delta.Data.(map[string]any)["operations"] != good["operations"] {
		t.Fatal(delta, e)
	}
	if same, _ := module.StreamView(active, 0, delta.Cursor); !same.Unchanged {
		t.Fatal("duplicate stream traffic")
	}
	if none, e := module.BotAction(ctx, active); e != nil || none != nil {
		t.Fatal("server planned a bot turn")
	}
	restored, e := module.Restore(ctx, deadlineJSON(t, active))
	if e != nil || read(restored, 0).Operations != view.Operations || restored.SystemDeadline != 0 {
		t.Fatal("restore", e)
	}
	claim := map[string]any{"type": "hostClaim", "frame": 10, "checksum": "12345678"}
	apply(active, 0, 2999, claim, false)
	apply(active, 0, 3001, map[string]any{"type": "hostClaim", "frame": 10, "checksum": "00000000"}, false)
	apply(active, -1, 3001, claim, false)
	apply(active, 2, 3001, claim, false)
	apply(active, 0, 3001, claim, true)
	moved := apply(active, 0, 3000, claim, true)
	if v := read(moved, 0); v.Host != 0 || v.Term != 2 || v.Frame != 10 || v.Operations != view.Operations {
		t.Fatal(v)
	}
	apply(moved, 1, 3001, claim, false)
	finish := map[string]any{"type": "hostFrame", "term": 2, "frame": 11, "base": 10, "checksum": "33445566", "winner": 0}
	apply(moved, 1, 3050, finish, false)
	ending := apply(moved, 0, 3050, finish, true)
	if ending.Result != nil {
		t.Fatal("accepted unilateral result")
	}
	vote := map[string]any{"type": "hostResult", "term": 2, "frame": 11, "winner": 0, "checksum": "33445566"}
	apply(ending, 0, 3100, vote, false)
	vote["winner"] = 1
	apply(ending, 1, 3100, vote, false)
	vote["winner"] = 0
	finished := apply(ending, 1, 3100, vote, true)
	if finished.Result == nil || !finished.Result.Unrated || !reflect.DeepEqual(finished.Result.Winners, []int{1, 2}) {
		t.Fatal(finished.Result)
	}
	apply(finished, 1, 3200, vote, false)
	report["last"] = read(finished, 0)
	report["checks"] = []string{"cold-start", "authenticated-commands", "packed-delta", "idle-server", "isolated-host", "lease-boundaries", "restored-log", "verified-result"}
}

func TestBrowserHostParallelRooms(t *testing.T) {
	module, err := NewModule()
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	epochs := sync.Map{}
	for i := range 16 {
		wg.Go(func() {
			c := gameapi.Context{Players: 2, Actor: 0, Now: time.UnixMilli(1800000000000), Automated: []bool{false, true}}
			m, e := module.Start(c, nil)
			if e != nil {
				t.Error(e)
				return
			}
			v, e := module.View(m, 0)
			if e != nil {
				t.Error(e)
				return
			}
			row := v.(map[string]any)
			epoch := row["epoch"]
			if _, seen := epochs.LoadOrStore(epoch, true); seen {
				t.Error("duplicate epoch")
			}
			for frame := 10; frame <= 200; frame += 10 {
				c.Now = c.Now.Add(500 * time.Millisecond)
				packet := map[string]any{"type": "hostFrame", "term": 1, "base": frame - 10, "frame": frame, "epoch": epoch, "checksum": "fedcba98"}
				if frame == 200 {
					packet["winner"] = i % 2
				}
				b, _ := json.Marshal(packet)
				m, e = module.Apply(c, m, b)
				if e != nil || m.SystemDeadline != 0 {
					t.Error(i, e)
					return
				}
			}
			if m.Result == nil || !m.Result.Unrated || !reflect.DeepEqual(m.Result.Winners, []int{i % 2}) {
				t.Error(i, "solo result", m.Result)
			}
		})
	}
	wg.Wait()
}

func TestBrowserHostPlayerInput(t *testing.T) {
	module := HostedModule()
	if module.IsPlayerInput == nil {
		t.Fatal("missing player input classifier")
	}
	ctx := gameapi.Context{Now: time.UnixMilli(1800000000000), Players: 3, Actor: 0, Automated: []bool{false, false, true}}
	m, err := module.Start(ctx, json.RawMessage(`{"selection":"ap","playerTeams":[0,1,1]}`))
	if err != nil {
		t.Fatal(err)
	}
	state, err := readRelay(m)
	if err != nil {
		t.Fatal(err)
	}
	epoch := state.Epoch
	check := func(actor int, input relayMessage, active bool) {
		t.Helper()
		ctx.Actor = actor
		input.Epoch = epoch
		if input.Term == 0 {
			input.Term = 1
		}
		raw, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		next, err := module.Apply(ctx, m, raw)
		if err != nil || module.IsPlayerInput(ctx, m, raw) != active {
			t.Fatalf("actor %d %s at %d: expected active=%v, error %v", actor, input.Type, input.Frame, active, err)
		}
		m = next
	}
	frame := func(index int, active bool, ops ...Operation) {
		t.Helper()
		ctx.Now = ctx.Now.Add(50 * time.Millisecond)
		packed, err := packOperations(ops)
		if err != nil {
			t.Fatal(err)
		}
		body, err := base64.StdEncoding.DecodeString(packed)
		if err != nil {
			t.Fatal(err)
		}
		check(0, relayMessage{input: input{Type: "hostFrame"}, Checksum: "12345678", Operations: body, Base: index - 1, Frame: index}, active)
	}
	frame(1, false)
	frame(2, false, Operation{Type: "move", Actor: 2, Frame: 2, Sequence: 1})
	check(1, relayMessage{input: input{Type: "operation", Command: "move", Sequence: 1}}, true)
	frame(3, false, Operation{Type: "move", Actor: 1, Frame: 3, Sequence: 1})
	frame(4, true, Operation{Type: "hold", Actor: 2, Frame: 4, Sequence: 2}, Operation{Type: "move", Actor: 0, Frame: 4, Sequence: 1})
	ctx.Automated[0] = true
	m, err = module.OnAutomationChange(ctx, m)
	if err != nil {
		t.Fatal(err)
	}
	frame(5, false, Operation{Type: "move", Actor: 0, Frame: 5, Sequence: 2})
	ctx.Now = ctx.Now.Add(3 * time.Second)
	check(1, relayMessage{input: input{Type: "hostClaim"}, Frame: 5, Checksum: "12345678"}, false)
	winner := 0
	check(1, relayMessage{input: input{Type: "hostFrame"}, Term: 2, Base: 5, Frame: 6, Checksum: "12345678", Winner: &winner}, false)
	check(0, relayMessage{input: input{Type: "hostResult"}, Term: 2, Frame: 6, Checksum: "12345678", Winner: &winner}, false)
	ctx.Actor = 1
	if !module.IsPlayerInput(ctx, gameapi.Match{Schema: 1}, json.RawMessage(`{"type":"operation","command":"move"}`)) {
		t.Fatal("legacy operation lost")
	}
}
