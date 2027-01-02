package studio

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type atomicInputSlotContract interface {
	SupportsAtomicInput(gameapi.Match) bool
	ApplyInputAtomic(gameapi.Context, gameapi.Match, json.RawMessage) (gameapi.Match, bool, error)
}

const atomicInputGuestSource = `package server

import (
    "encoding/json"
    "errors"
    "github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const expectAtomic = true

func Module() gameapi.Module {
    staleCalls := 0
    var returned json.RawMessage
    kind := func(a json.RawMessage) string {
        var value struct { Type string }
        if json.Unmarshal(a, &value) != nil { return "" }
        return value.Type
    }
    original := func(c gameapi.Context, m gameapi.Match, a json.RawMessage) bool {
        return string(m.Data) == "{\"before\":true}" && len(m.Actors) == 3 && m.Actors[0] == 0 && len(m.TimeoutActors) == 1 && m.TimeoutActors[0] == 0 && len(m.Attention) == 1 && m.Attention[0] == 0 && len(m.Eliminated) == 1 && m.Eliminated[0] == 3 && len(m.Log) == 1 && m.Log[0] == "before" && len(c.Automated) == 4 && !c.Automated[1] && kind(a) != ""
    }
    mutate := func(c gameapi.Context, m gameapi.Match, a json.RawMessage) {
        m.Data[0] = '!'
        m.Actors[0] = 2
        m.TimeoutActors[0] = 2
        m.Attention[0] = 2
        m.Eliminated[0] = 2
        m.Log[0] = "changed"
        c.Automated[1] = true
        a[0] = '!'
    }
    noop := func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { return m, nil }
    return gameapi.Module{
        ID: "realtime", Name: "Atomic input contract", MinPlayers: 4, MaxPlayers: 4, Realtime: true,
        Configure: func(_ int, raw json.RawMessage) (json.RawMessage, error) { return raw, nil },
        Start: func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
            return gameapi.Match{Data: json.RawMessage("{\"before\":true}"), Actors: []int{0,1,2}, TimeoutActors: []int{0}, Attention: []int{0}, Eliminated: []int{3}, Log: []string{"before"}, Deadline: c.Now.UnixMilli()+200, SystemDeadline: c.Now.UnixMilli()+50}, nil
        },
        AcceptStale: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) bool {
            typ := kind(a)
            if typ == "current" { panic("stale predicate called for current version") }
            if !original(c,m,a) { panic("stale predicate received corrupted input") }
            staleCalls++
            mutate(c,m,a)
            return typ != "reject"
        },
        Apply: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
            typ := kind(a)
            if typ == "reject" { panic("Apply ran after stale rejection") }
            want := 0
            if expectAtomic && typ != "current" { want = 1 }
            if !original(c,m,a) || staleCalls != want { return m, errors.New("stale isolation or dispatch order") }
            mutate(c,m,a)
            m.Data = json.RawMessage("{\"applied\":true}")
            m.Actors = []int{0,1,2}
            m.TimeoutActors, m.Attention = []int{}, []int{}
            m.Eliminated, m.Log = []int{3}, []string{"after"}
            m.Deadline = 0
            if typ == "invalid" { m.Actors = []int{0,0} }
            returned = m.Data
            return m, nil
        },
        IsPlayerInput: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) bool {
            typ := kind(a)
            if typ == "reject" { panic("classification ran after stale rejection") }
            if !original(c,m,a) { panic("classification observed mutated before") }
            if returned != nil { returned[0] = '!' }
            return typ != "idle"
        },
        View: func(m gameapi.Match, _ int) (any, error) { return m.Data,nil },
        OnTimer: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { m.SystemDeadline = c.Now.UnixMilli()+50; return m,nil },
        BotAction: func(c gameapi.Context, m gameapi.Match) (json.RawMessage,error) { return nil,nil },
        Reclaim: noop,
    }
}
`

func buildAtomicInputGuest(t *testing.T, mode string) []byte {
	t.Helper()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	bridge, err := os.ReadFile("../../sdk/studio/build/bridge.go.in")
	if err != nil {
		t.Fatal(err)
	}
	bridge = bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte("realtime"))
	source := atomicInputGuestSource
	patch := ""
	switch mode {
	case "deadline-enabled", "deadline-disabled", "deadline-legacy":
		bridge = bytes.Replace(bridge, []byte("PREDICTION_ENABLED"), []byte("true"), 1)
		flag := "true"
		if mode == "deadline-disabled" {
			flag = "false"
		}
		source = strings.Replace(source, "Realtime: true,", "Realtime: true, RealtimeDeadlineFrames: "+flag+",", 1)
		source = strings.Replace(source, "        Configure:", "        ClientRules: func(json.RawMessage) (any,error) { return map[string]bool{\"ok\":true},nil },\n        StreamView: func(gameapi.Match,int,string) (gameapi.StreamViewResult,error) { return gameapi.StreamViewResult{Cursor:\"frame\",Data:map[string]bool{\"ok\":true}},nil },\n        SyncSnapshot: func(gameapi.Match,int) (any,error) { return map[string]bool{\"ok\":true},nil },\n        Configure:", 1)
		if mode == "deadline-legacy" {
			patch = `if q.Op == "meta" { delete(data.(map[string]any), "deadlineFrames") }`
		}
	case "legacy":
		source = strings.Replace(source, "const expectAtomic = true", "const expectAtomic = false", 1)
		patch = `if q.Op == "meta" { delete(data.(map[string]any), "atomicInputVersion") }`
	case "future":
		patch = `if q.Op == "meta" { data.(map[string]any)["atomicInputVersion"] = 2 }`
	case "contradictory":
		patch = `if q.Op == "meta" { data.(map[string]any)["atomicInputVersion"] = 1; data.(map[string]any)["stale"] = false }`
	case "missing-accepted":
		patch = `if q.Op == "applyInputAtomicV1" { data = map[string]any{"Input": false} }`
	case "rejected-with-match":
		patch = `if q.Op == "applyInputAtomicV1" { data = map[string]any{"Accepted": false, "Match": q.Match} }`
	case "missing-input":
		patch = `if q.Op == "applyInputAtomicV1" { data = map[string]any{"Accepted": true, "Match": q.Match} }`
	case "missing-match":
		patch = `if q.Op == "applyInputAtomicV1" { data = map[string]any{"Accepted": true, "Input": true} }`
	}
	if patch != "" {
		anchor := []byte("data, err := run(q)")
		if bytes.Count(bridge, anchor) != 1 {
			t.Fatal("bridge response anchor changed")
		}
		bridge = bytes.Replace(bridge, anchor, append(append([]byte{}, anchor...), []byte("\n\t"+patch)...), 1)
	}
	main, guest := filepath.Join(dir, "main.go"), filepath.Join(dir, "guest.go")
	if err := os.WriteFile(main, bridge, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(guest, []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
	overlay, err := json.Marshal(map[string]any{"Replace": map[string]string{
		filepath.Join(root, "games/realtime/server/module.go"):      guest,
		filepath.Join(root, "sdk/studio/starters/realtime/main.go"): main,
	}})
	if err != nil {
		t.Fatal(err)
	}
	file, path := filepath.Join(dir, "overlay.json"), filepath.Join(dir, "program.wasm")
	if err := os.WriteFile(file, overlay, 0600); err != nil {
		t.Fatal(err)
	}
	command := exec.Command("go", "build", "-overlay", file, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/realtime")
	command.Dir = root
	command.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("build atomic input WASI fixture: %v %s", err, output)
	}
	program, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return program
}

func atomicInputSpec() Spec {
	return Spec{ID: "atomic", Source: "realtime", Title: "Atomic input", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "Atomic input contract", Guide: "Input", Players: []int{4}, Options: json.RawMessage("{}")}
}

func loadAtomicInputGuest(t *testing.T, program []byte) *Runtime {
	t.Helper()
	runtime, err := Load(t.Context(), atomicInputSpec(), Output{Digest: Digest(program), Program: program})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	return runtime
}

func atomicInputContext() gameapi.Context {
	return gameapi.Context{Actor: 1, Players: 4, Automated: []bool{false, false, false, true}, Version: 9, RequestedVersion: 8, Now: time.UnixMilli(1800000000000)}
}

func requireAtomicInputSlot(t *testing.T, slot *Slot) atomicInputSlotContract {
	t.Helper()
	contract, ok := any(slot).(atomicInputSlotContract)
	if !ok {
		t.Fatal("Slot does not implement the versioned atomic input contract")
	}
	return contract
}

func TestStudioAtomicInputWASIMetadataAndDispatch(t *testing.T) {
	runtime := loadAtomicInputGuest(t, buildAtomicInputGuest(t, ""))
	var meta struct{ AtomicInputVersion int }
	if err := runtime.invoke(call{Op: "meta"}, &meta); err != nil || meta.AtomicInputVersion != 1 {
		t.Fatal("new bridge did not advertise atomic input v1", meta, err)
	}
	c := atomicInputContext()
	last, err := runtime.Module.Start(c, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	t.Run("reject-before-apply-and-classification", func(t *testing.T) {
		var reply struct {
			Accepted *bool
			Match    *gameapi.Match
			Input    *bool
		}
		if err := runtime.invoke(call{Op: "applyInputAtomicV1", Context: c, Match: last, Action: json.RawMessage(`{"type":"reject"}`)}, &reply); err != nil {
			t.Fatal("rejected predicate reached Apply/classification", err)
		}
		if reply.Accepted == nil || *reply.Accepted || reply.Match != nil || reply.Input != nil {
			t.Fatal("ambiguous atomic stale rejection", reply)
		}
	})
	t.Run("current-version-skips-stale", func(t *testing.T) {
		current := c
		current.RequestedVersion = current.Version
		var reply struct {
			Accepted *bool
			Match    *gameapi.Match
			Input    *bool
		}
		if err := runtime.invoke(call{Op: "applyInputAtomicV1", Context: current, Match: last, Action: json.RawMessage(`{"type":"current"}`)}, &reply); err != nil {
			t.Fatal("current version incorrectly evaluated stale", err)
		}
		if reply.Accepted == nil || !*reply.Accepted || reply.Match == nil || reply.Input == nil || !*reply.Input || string(reply.Match.Data) != `{"applied":true}` {
			t.Fatal("current atomic reply", reply)
		}
	})
}

func TestStudioAtomicInputWASIIsolationAndValidation(t *testing.T) {
	runtime := loadAtomicInputGuest(t, buildAtomicInputGuest(t, ""))
	slot := &Slot{}
	slot.Activate(runtime)
	contract := requireAtomicInputSlot(t, slot)
	c := atomicInputContext()
	last, err := slot.Module().Start(c, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	if !contract.SupportsAtomicInput(last) {
		t.Fatal("pinned atomic bridge not selected")
	}
	before, _ := json.Marshal(last)
	for _, kind := range []string{"step", "idle", "current"} {
		t.Run(kind, func(t *testing.T) {
			ctx := c
			ctx.Automated = append([]bool{}, c.Automated...)
			if kind == "current" {
				ctx.RequestedVersion = ctx.Version
			}
			action := json.RawMessage(`{"type":"` + kind + `"}`)
			originalAction := append([]byte{}, action...)
			next, active, err := contract.ApplyInputAtomic(ctx, last, action)
			if err != nil || active != (kind != "idle") || MatchDigest(next) != runtime.Code || !bytes.Contains(next.Data, []byte(`"state":{"applied":true}`)) {
				t.Fatal("atomic input lost isolation or classification", next, active, err)
			}
			after, _ := json.Marshal(last)
			if !bytes.Equal(before, after) || !bytes.Equal(action, originalAction) || ctx.Automated[1] {
				t.Fatal("atomic guest modified caller input")
			}
		})
	}
	for _, kind := range []string{"reject", "invalid"} {
		t.Run(kind, func(t *testing.T) {
			next, active, err := contract.ApplyInputAtomic(c, last, json.RawMessage(`{"type":"`+kind+`"}`))
			if err == nil || active || !reflect.DeepEqual(next, last) {
				t.Fatal("rejected atomic input changed state or counted activity", next, active, err)
			}
		})
	}
	t.Run("concurrent-calls", func(t *testing.T) {
		var group sync.WaitGroup
		for range 6 {
			group.Go(func() {
				for range 3 {
					next, active, err := contract.ApplyInputAtomic(c, last, json.RawMessage(`{"type":"step"}`))
					if err != nil || !active || !bytes.Contains(next.Data, []byte(`"state":{"applied":true}`)) {
						t.Errorf("shared WASI state in atomic input: %v %v %s", err, active, next.Data)
						return
					}
				}
			})
		}
		group.Wait()
	})
}

func TestStudioAtomicInputWASIPinnedLegacyAndMetadataRejection(t *testing.T) {
	current := loadAtomicInputGuest(t, buildAtomicInputGuest(t, ""))
	legacy := loadAtomicInputGuest(t, buildAtomicInputGuest(t, "legacy"))
	slot := &Slot{}
	slot.Activate(current)
	contract := requireAtomicInputSlot(t, slot)
	c := atomicInputContext()
	currentMatch, err := slot.Module().Start(c, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	slot.Activate(legacy)
	legacyMatch, err := slot.Module().Start(c, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	if !contract.SupportsAtomicInput(currentMatch) || contract.SupportsAtomicInput(legacyMatch) {
		t.Fatal("atomic capability followed active runtime instead of Match pin")
	}
	slot.Activate(current)
	if contract.SupportsAtomicInput(legacyMatch) || !contract.SupportsAtomicInput(currentMatch) {
		t.Fatal("old pinned match acquired new capability")
	}
	if _, active, err := slot.ApplyInput(c, legacyMatch, json.RawMessage(`{"type":"current"}`)); err != nil || !active {
		t.Fatal("legacy classified input fallback broken", active, err)
	}
	unknown := currentMatch
	unknown.Data = json.RawMessage(`{"digest":"unknown","state":{}}`)
	if contract.SupportsAtomicInput(unknown) {
		t.Fatal("unknown match pin advertised atomic support")
	}
	for _, mode := range []string{"future", "contradictory"} {
		t.Run(mode, func(t *testing.T) {
			program := buildAtomicInputGuest(t, mode)
			runtime, err := Load(t.Context(), atomicInputSpec(), Output{Digest: Digest(program), Program: program})
			if runtime != nil {
				runtime.Close()
			}
			if err == nil {
				t.Fatal("unsupported or contradictory atomic capability loaded")
			}
		})
	}
}

func TestStudioAtomicInputWASIRejectsMalformedReplies(t *testing.T) {
	for _, mode := range []string{"missing-accepted", "rejected-with-match", "missing-input", "missing-match"} {
		t.Run(mode, func(t *testing.T) {
			runtime := loadAtomicInputGuest(t, buildAtomicInputGuest(t, mode))
			slot := &Slot{}
			slot.Activate(runtime)
			contract := requireAtomicInputSlot(t, slot)
			ctx := atomicInputContext()
			last, err := slot.Module().Start(ctx, json.RawMessage("{}"))
			if err != nil {
				t.Fatal(err)
			}
			next, active, err := contract.ApplyInputAtomic(ctx, last, json.RawMessage(`{"type":"step"}`))
			if err == nil || active || !reflect.DeepEqual(next, last) {
				t.Fatal("malformed atomic reply accepted", next, active, err)
			}
		})
	}
}
