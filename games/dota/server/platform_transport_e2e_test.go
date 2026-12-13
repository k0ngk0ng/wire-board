package dota

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"testing/synctest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func transportReceipt(t *testing.T, name string, report map[string]any) {
	t.Helper()
	dir := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-transport")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	report["passed"] = !t.Failed()
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, name), data, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestIdleRuntimeExpiry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var slot runtimeSlot
		first, replacement := &ruleRuntime{}, &ruleRuntime{}
		if slot.take() != nil || !slot.put(first) || slot.put(replacement) {
			t.Fatal("idle runtime retention exceeded one instance")
		}
		time.Sleep(30*time.Second - time.Nanosecond)
		if slot.take() != first || slot.take() != nil || !slot.put(replacement) {
			t.Fatal("runtime was evicted early or borrowed twice")
		}
		time.Sleep(time.Nanosecond)
		synctest.Wait()
		if slot.take() != replacement || !slot.put(first) {
			t.Fatal("stale expiry removed a different instance")
		}
		time.Sleep(30 * time.Second)
		synctest.Wait()
		if slot.take() != nil {
			t.Fatal("idle runtime remained reachable at the deadline")
		}
		time.Sleep(time.Nanosecond)
		if slot.take() != nil {
			t.Fatal("expired runtime became reachable again")
		}
	})
}

func TestPlatformRuntimeReuse(t *testing.T) {
	report := map[string]any{"scope": "First input after garbage collection and two concurrent rooms"}
	defer transportReceipt(t, "runtime.json", report)
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	report["heapBeforeBytes"] = before.HeapAlloc
	if _, err := newRuntime(); err != nil {
		t.Fatal(err)
	}
	runtime.ReadMemStats(&after)
	cold := after.TotalAlloc - before.TotalAlloc
	report["initializationBytes"] = cold
	module := Module()
	ctx := gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000), Automated: []bool{false, false}}
	type command struct {
		context gameapi.Context
		match   gameapi.Match
		action  json.RawMessage
	}
	var commands [2]command
	var expected [2]gameapi.Match
	for seat := range commands {
		match, err := module.Start(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		inputContext := ctx
		match = advanceOpening(t, module, &inputContext, match, tavernUnlockFrame)
		snapshot, err := module.SyncSnapshot(match, seat)
		if err != nil {
			t.Fatal(err)
		}
		epoch := snapshot.(map[string]any)["epoch"]
		inputContext.Actor = seat
		action := json.RawMessage(fmt.Sprintf(`{"type":"operation","epoch":%q,"sequence":1,"command":"pick","arg":%d}`, epoch, seat))
		commands[seat] = command{inputContext, match, action}
		expected[seat], err = module.Apply(inputContext, match, action)
		if err != nil {
			t.Fatal(err)
		}
	}
	runtime.GC()
	runtime.GC()
	runtime.ReadMemStats(&before)
	report["heapAfterCollectionBytes"] = before.HeapAlloc
	began := time.Now()
	first := commands[0]
	replayed, err := module.Apply(first.context, first.match, first.action)
	report["inputMicroseconds"] = time.Since(began).Microseconds()
	runtime.ReadMemStats(&after)
	allocated := after.TotalAlloc - before.TotalAlloc
	report["inputBytes"] = allocated
	if err != nil || !bytes.Equal(replayed.Data, expected[0].Data) {
		t.Fatal("garbage collection changed the operation result", err)
	}
	if allocated >= cold/2 {
		t.Errorf("first input allocated %d bytes after collection, interpreter initialization costs %d", allocated, cold)
	}
	type response struct {
		seat  int
		match gameapi.Match
		err   error
	}
	ready := make(chan struct{})
	results := make(chan response, len(commands))
	for seat, cmd := range commands {
		go func() {
			<-ready
			match, err := module.Apply(cmd.context, cmd.match, cmd.action)
			results <- response{seat, match, err}
		}()
	}
	close(ready)
	for range commands {
		result := <-results
		if result.err != nil || !bytes.Equal(result.match.Data, expected[result.seat].Data) {
			t.Errorf("concurrent result diverged for seat %d: %v", result.seat, result.err)
		}
	}
}

func TestPlatformCatchupYieldsBetweenFrames(t *testing.T) {
	module := Module()
	start := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Players: 2, Actor: -1, Now: start, Automated: []bool{false, false}}
	base, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	base = advanceOpening(t, module, &ctx, base, tavernUnlockFrame)
	opened := ctx.Now
	initial := deadlineRead(t, module, base)
	for seat := range 2 {
		ctx.Actor = seat
		action := json.RawMessage(fmt.Sprintf(`{"type":"operation","epoch":%q,"sequence":1,"command":"pick","arg":%d}`, initial.Epoch, seat))
		base, err = module.Apply(ctx, base, action)
		if err != nil {
			t.Fatal(err)
		}
	}
	ctx.Actor = -1
	report := map[string]any{"scope": "Cooperative server timer, independent full-step reference, persisted recovery"}
	defer transportReceipt(t, "yield.json", report)
	reference := []gameapi.Match{base}
	for frame := 1; frame <= 12; frame++ {
		ctx.Now = opened.Add(time.Duration(frame) * 50 * time.Millisecond)
		next, err := module.OnTimer(ctx, reference[frame-1])
		if err != nil {
			t.Fatal(err)
		}
		reference = append(reference, next)
	}
	for _, probe := range []struct {
		debt, signalAt, want int
	}{{1, 1, 1}, {2, 1, 1}, {3, 4, 3}, {4, 4, 4}, {5, 4, 4}, {11, 1, 1}, {11, 4, 4}, {11, 8, 8}, {11, 0, 11}, {12, 0, 12}, {13, 0, 12}, {119, 0, 12}, {120, 0, 12}, {121, 0, 12}, {120, 3, 3}} {
		name := fmt.Sprintf("debt-%d-signal-%d", probe.debt, probe.signalAt)
		t.Run(name, func(t *testing.T) {
			calls := 0
			current := ctx
			current.Now = opened.Add(time.Duration(probe.debt) * 50 * time.Millisecond)
			current.YieldRequested = func() bool {
				calls++
				return calls == probe.signalAt
			}
			out, err := module.OnTimer(current, base)
			if err != nil {
				t.Fatal(err)
			}
			got := deadlineRead(t, module, out)
			report[name] = map[string]any{"frame": got.Frame, "expected": initial.Frame + probe.want, "checks": calls}
			if got.Frame != initial.Frame+probe.want || deadlineAnchor(t, out) != start.UnixMilli() || out.SystemDeadline != current.Now.UnixMilli()+50 {
				t.Fatal("yield changed the time anchor, step count or next deadline", got.Frame, probe.want)
			}
			if deadlineChecksum(t, module, out) != deadlineChecksum(t, module, reference[probe.want]) {
				t.Fatal("yielded state differs from one-frame execution")
			}
			whole := ctx
			whole.Now = opened.Add(time.Duration(probe.want) * 50 * time.Millisecond)
			direct, err := module.OnTimer(whole, base)
			if err != nil || !bytes.Equal(out.Data, direct.Data) {
				t.Fatal("checkpoint or events differ from an uninterrupted batch", err)
			}
			active := deadlineJSON(t, out)
			current.YieldRequested = nil
			current.Actor = 0
			action := json.RawMessage(fmt.Sprintf(`{"type":"operation","epoch":%q,"sequence":2,"command":"stop"}`, initial.Epoch))
			active, err = module.Apply(current, active, action)
			if err != nil || active.SystemDeadline != out.SystemDeadline {
				t.Fatal("input discarded the pending timer", err)
			}
			expected, err := module.Apply(current, reference[probe.want], action)
			if err != nil {
				t.Fatal(err)
			}
			current.Actor = -1
			for frame := probe.want + 1; frame <= probe.debt+1; frame++ {
				current.Now = opened.Add(time.Duration(frame) * 50 * time.Millisecond)
				expected, err = module.OnTimer(current, expected)
				if err != nil {
					t.Fatal(err)
				}
			}
			recovered, err := module.OnTimer(current, active)
			if err != nil || deadlineRead(t, module, recovered).Frame != initial.Frame+probe.debt+1 || deadlineChecksum(t, module, recovered) != deadlineChecksum(t, module, expected) {
				t.Fatal("recovery did not replay the remaining steps and pending input", err)
			}
		})
	}
}

func TestPlatformOperationProjection(t *testing.T) {
	s := state{
		Epoch:    "session",
		Revision: 1000,
		Data:     ruleResult{Frame: 200, Phase: "playing", Sequences: []int{1000, 0}, Checksum: "54fe20ad"},
	}
	for seq := 489; seq <= s.Revision; seq++ {
		s.Operations = append(s.Operations, Operation{Type: "move", Sequence: seq, Frame: 201, X: seq, Y: -seq})
	}
	payload, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	match := gameapi.Match{Data: payload}
	report := map[string]any{"scope": "Per-connection operation cursor, 512 retained ordered moves"}
	defer transportReceipt(t, "projection.json", report)
	for _, probe := range []struct {
		name, cursor string
		count        int
		recover      bool
	}{
		{"new connection", "", 0, false},
		{"one new operation", "session:999:10", 1, false},
		{"oldest retained", "session:488:9", 512, false},
		{"clock only", "session:1000:9", 0, false},
		{"expired", "session:487:9", 0, true},
		{"new epoch", "other:999:10", 0, true},
		{"invalid revision", "session:bad:10", 0, true},
		{"invalid clock", "session:999:bad", 0, true},
		{"negative clock", "session:999:-1", 0, true},
		{"future revision", "session:1001:10", 0, true},
		{"future clock", "session:999:11", 0, true},
	} {
		t.Run(probe.name, func(t *testing.T) {
			result, err := Module().StreamView(match, 0, probe.cursor)
			if err != nil || result.Unchanged || result.Cursor != "session:1000:10" {
				t.Fatalf("unexpected stream result for %q: %v", probe.cursor, err)
			}
			view := result.Data.(map[string]any)
			body, err := json.Marshal(view)
			if err != nil {
				t.Fatal(err)
			}
			packed, _ := view["operations"].(string)
			raw, err := base64.StdEncoding.DecodeString(packed)
			if err != nil {
				t.Fatal(err)
			}
			recover, _ := view["recover"].(bool)
			report[probe.name] = map[string]any{"binaryBytes": len(raw), "jsonBytes": len(body), "recover": recover}
			if recover != probe.recover || len(raw) != probe.count*20 || view["state"] != nil {
				t.Errorf("recover=%v binary=%dB json=%dB", recover, len(raw), len(body))
			}
			if probe.count == 0 && len(body) > 200 {
				t.Errorf("unexpected metadata size %d", len(body))
			}
			repeat, err := Module().StreamView(match, 0, result.Cursor)
			if err != nil || !repeat.Unchanged || repeat.Data != nil {
				t.Fatal("unchanged connection received a repeated body")
			}
		})
	}
}

func TestPlatformOperationRoundTrip(t *testing.T) {
	if os.Getenv("DOTA_PLATFORM_TRANSPORT") != "1" {
		t.Skip("requires Node and the web project dependencies")
	}
	module := Module()
	start := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Players: 2, Actor: 0, Now: start, Automated: []bool{false, false}}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	report := map[string]any{"scope": "Browser platform adapter through public Go module and streamed confirmation", "identity": rulesIdentity}
	defer transportReceipt(t, "roundtrip.json", report)
	snapshot := func() any {
		t.Helper()
		value, err := module.SyncSnapshot(match, 0)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	apply := func(actor int, action json.RawMessage) {
		t.Helper()
		ctx.Actor = actor
		match, err = module.Apply(ctx, match, action)
		if err != nil {
			t.Fatal(err)
		}
	}
	advance := func(ms int) {
		t.Helper()
		ctx.Now = start.Add(time.Duration(ms) * time.Millisecond)
		ctx.Actor = -1
		match, err = module.OnTimer(ctx, match)
		if err != nil {
			t.Fatal(err)
		}
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	start = ctx.Now
	epoch := snapshot().(map[string]any)["epoch"]
	for actor := 0; actor < 2; actor++ {
		apply(actor, json.RawMessage(fmt.Sprintf(`{"type":"operation","epoch":%q,"sequence":1,"command":"pick","arg":%d}`, epoch, actor)))
	}
	advance(100)
	first := snapshot()
	cursor, err := module.StreamView(match, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	call := func(stage string, data map[string]any) []byte {
		t.Helper()
		data["stage"] = stage
		data["initial"] = first
		data["compressedRules"] = initialRuleData
		data["compressedGrid"] = initialPathing
		raw, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("node", "../tests/platform_transport_e2e.mjs")
		cmd.Stdin = bytes.NewReader(raw)
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		body, err := cmd.Output()
		if err != nil {
			t.Fatalf("browser adapter %s: %v %s", stage, err, stderr.String())
		}
		return body
	}
	var actions []json.RawMessage
	if err := json.Unmarshal(call("send", map[string]any{}), &actions); err != nil || len(actions) != 3 {
		t.Fatalf("expected three platform actions: %v", err)
	}
	var sizes []int
	for _, action := range actions {
		sizes = append(sizes, len(action))
	}
	report["jsonActionBytes"] = sizes
	apply(0, actions[0])
	apply(0, actions[1])
	advance(200)
	queued := snapshot()
	moveView, err := module.StreamView(match, 0, cursor.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	apply(0, actions[2])
	advance(300)
	stopView, err := module.StreamView(match, 0, moveView.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(actions[1], []byte(`"queue":true`)) {
		t.Error("Shift was lost between client prediction and the platform module")
	}
	for _, action := range actions {
		if bytes.Contains(action, []byte(`"actor"`)) || bytes.Contains(action, []byte(`"frame"`)) {
			t.Error("actor and frame must be supplied by the platform")
		}
	}
	if bytes.Contains(actions[2], []byte(`"target"`)) || bytes.Contains(actions[2], []byte(`"x"`)) {
		t.Error("stop sent dummy coordinates or target")
	}
	replay := call("replay", map[string]any{
		"queued": queued, "final": snapshot(), "moves": moveView.Data, "stop": stopView.Data,
	})
	report["client"] = json.RawMessage(replay)
	var checks struct {
		Cases []struct {
			Name   string
			Passed bool
			Reason string
		}
	}
	if err := json.Unmarshal(replay, &checks); err != nil || len(checks.Cases) < 7 {
		t.Fatalf("incomplete browser roundtrip report: %v", err)
	}
	for _, check := range checks.Cases {
		if !check.Passed {
			t.Errorf("%s: %s", check.Name, check.Reason)
		}
	}
}
