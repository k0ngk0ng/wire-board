package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

const atomicServerGuestSource = `package server

import (
    "encoding/json"
    "errors"
    "time"
    "github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type atomicState struct { Count int; Checked bool }
type atomicAction struct { Type string; Allow bool; Atomic bool; Mutate bool }

func Module() gameapi.Module {
    checked := false
    noop := func(c gameapi.Context, m gameapi.Match) (gameapi.Match,error) { return m,nil }
    parse := func(m gameapi.Match, raw json.RawMessage) (atomicState,atomicAction,error) {
        var state atomicState
        var action atomicAction
        if json.Unmarshal(m.Data,&state)!=nil || json.Unmarshal(raw,&action)!=nil || action.Type!="step" { return state,action,errors.New("invalid input") }
        return state,action,nil
    }
    return gameapi.Module{ID:"realtime",Name:"Atomic server contract",MinPlayers:4,MaxPlayers:4,Realtime:true,
        Configure:func(_ int, options json.RawMessage)(json.RawMessage,error){return options,nil},
        Start:func(c gameapi.Context,_ json.RawMessage)(gameapi.Match,error){return gameapi.Match{Schema:1,Data:json.RawMessage(` + "`" + `{"Count":0,"Checked":false}` + "`" + `),Actors:[]int{0,1,2,3},Attention:[]int{},SystemDeadline:c.Now.Add(time.Hour).UnixMilli()},nil},
        View:func(m gameapi.Match,_ int)(any,error){var state atomicState;err:=json.Unmarshal(m.Data,&state);return state,err},
        AcceptStale:func(c gameapi.Context,m gameapi.Match,raw json.RawMessage)bool{
            _,action,err:=parse(m,raw)
            if err!=nil{return false}
            checked=true
            if action.Mutate {
                m.Data[0]='!';m.Actors[0]=3;c.Automated[0]=true;raw[0]='!'
            }
            return action.Allow
        },
        Apply:func(c gameapi.Context,m gameapi.Match,raw json.RawMessage)(gameapi.Match,error){
            state,action,err:=parse(m,raw)
            if err!=nil{return m,err}
            if !action.Allow {panic("Apply ran after stale rejection")}
            if action.Atomic && c.RequestedVersion!=c.Version && !checked{return m,errors.New("stale predicate was skipped or dispatched separately")}
            if c.Automated[0] || m.Actors[0]!=0{return m,errors.New("predicate polluted Apply")}
            state.Count++;state.Checked=checked
            m.Data[0]='!';m.Actors[0]=3;c.Automated[0]=true;raw[0]='!'
            m.Data,err=json.Marshal(state);m.Actors=[]int{0,1,2,3}
            return m,err
        },
        IsPlayerInput:func(c gameapi.Context,m gameapi.Match,raw json.RawMessage)bool{
            _,action,err:=parse(m,raw)
            if err!=nil || c.Automated[0] || m.Actors[0]!=0 {panic("classification lost isolated before state")}
            if !action.Allow {panic("classification ran after stale rejection")}
            if action.Atomic && c.RequestedVersion!=c.Version && !checked {panic("classification observed separate stale dispatch")}
            return true
        },
        OnTimer:func(c gameapi.Context,m gameapi.Match)(gameapi.Match,error){m.SystemDeadline=c.Now.Add(time.Hour).UnixMilli();return m,nil},
        BotAction:func(gameapi.Context,gameapi.Match)(json.RawMessage,error){return nil,nil},
        OnAutomationChange:noop,Reclaim:noop,Restore:noop,
    }
}
`

func atomicServerProgram(t *testing.T, legacy, blockStandalone bool) []byte {
	t.Helper()
	dir := t.TempDir()
	write := func(name string, content []byte) {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, content, 0600); err != nil {
			t.Fatal(err)
		}
	}
	bridge, err := os.ReadFile("../../sdk/studio/build/bridge.go.in")
	if err != nil {
		t.Fatal(err)
	}
	bridge = bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte("realtime"))
	if blockStandalone {
		anchor := []byte("return m.AcceptStale(q.Context, q.Match, q.Action), nil")
		if bytes.Count(bridge, anchor) != 1 {
			t.Fatal("independent stale fixture anchor changed")
		}
		bridge = bytes.Replace(bridge, anchor, []byte("return false, nil"), 1)
	}
	if legacy {
		anchor := []byte("data, err := run(q)")
		if bytes.Count(bridge, anchor) != 1 {
			t.Fatal("legacy metadata fixture anchor changed")
		}
		bridge = bytes.Replace(bridge, anchor, []byte("data, err := run(q)\nif q.Op == \"meta\" { if values, ok := data.(map[string]any); ok { delete(values, \"atomicInputVersion\") } }"), 1)
	}
	write("go.mod", []byte("module github.com/k0ngk0ng/wire-board\n\ngo 1.26.0\n"))
	write("main.go", bridge)
	write("games/realtime/server/module.go", []byte(atomicServerGuestSource))
	files, err := filepath.Glob("../gameapi/*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		write(filepath.Join("internal/gameapi", filepath.Base(file)), raw)
	}
	program := filepath.Join(dir, "rules.wasm")
	command := exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", program, "main.go")
	command.Dir = dir
	command.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
	if out, err := command.CombinedOutput(); err != nil {
		t.Fatalf("build isolated atomic server guest: %v %s", err, out)
	}
	code, err := os.ReadFile(program)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

type atomicServerState struct {
	Count   int
	Checked bool
}

func atomicServerRuntime(t *testing.T, program []byte, label string) *studio.Runtime {
	t.Helper()
	spec := studio.Spec{ID: "atomic_contract", Source: "realtime", Title: "Atomic server contract", Version: label, API: 1, Protocol: 1, License: "MITNC-1.0", Description: "Isolated server contract", Guide: "Submit a checked step", Players: []int{4}, Options: json.RawMessage("{}")}
	runtime, err := studio.Load(context.Background(), spec, studio.Output{Digest: studio.Digest(program), Program: program})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	return runtime
}

func atomicServerTable(t *testing.T, pinned, active *studio.Runtime) (*realtimeTable, *studio.Slot) {
	t.Helper()
	slot := &studio.Slot{}
	slot.Activate(pinned)
	f := newRealtimeTable(t, slot.Module(), false)
	if active != nil {
		slot.Activate(active)
	}
	f.s.mu.Lock()
	f.s.workshop.slots[pinned.Meta.Kind()] = slot
	room := f.s.rooms[f.id]
	room.Version += 2
	activity := time.Now().Add(-time.Minute)
	room.LastActive, room.LastActiveMS = activity.Unix(), activity.UnixMilli()
	f.s.mu.Unlock()
	t.Cleanup(func() { f.s.mu.Lock(); delete(f.s.workshop.slots, pinned.Meta.Kind()); f.s.mu.Unlock() })
	return f, slot
}

func atomicServerSnapshot(t *testing.T, f *realtimeTable) (int, int64, []byte, int) {
	t.Helper()
	f.s.mu.Lock()
	defer f.s.mu.Unlock()
	room := f.s.rooms[f.id]
	return room.Version, room.LastActiveMS, bytes.Clone(room.Module.Data), len(f.s.realtimeCheckpoint(room).receipts)
}

func atomicServerView(t *testing.T, slot *studio.Slot, f *realtimeTable) atomicServerState {
	t.Helper()
	f.s.mu.Lock()
	match := cloneModuleMatch(*f.s.rooms[f.id].Module)
	f.s.mu.Unlock()
	value, err := slot.Module().View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		View atomicServerState `json:"view"`
	}
	if err := json.Unmarshal(raw, &packet); err != nil {
		t.Fatal(err)
	}
	return packet.View
}

func atomicServerInput(t *testing.T, connection *websocket.Conn, f *realtimeTable, version int, nonce string, allow, requireAtomic, mutate bool) map[string]any {
	t.Helper()
	streamSend(t, connection, map[string]any{"type": "input", "roomId": f.id, "version": version, "nonce": nonce, "action": map[string]any{"Type": "step", "Allow": allow, "Atomic": requireAtomic, "Mutate": mutate}})
	return streamUntil(t, connection, "ack")
}

func TestStudioAtomicInputWASIServerDispatch(t *testing.T) {
	atomic := atomicServerProgram(t, false, true)
	legacyBlocked := atomicServerProgram(t, true, true)
	legacyAllowed := atomicServerProgram(t, true, false)
	for _, test := range []struct {
		name           string
		pinned, active []byte
		status         int
		checked        bool
	}{
		{"atomic-stale", atomic, nil, 200, true},
		{"atomic-pinned-while-active-legacy", atomic, legacyBlocked, 200, true},
		{"legacy-pinned-while-active-atomic", legacyBlocked, atomic, 409, false},
		{"legacy-fallback", legacyAllowed, nil, 200, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			pinned := atomicServerRuntime(t, test.pinned, "1.0.0")
			var active *studio.Runtime
			if test.active != nil {
				active = atomicServerRuntime(t, test.active, "1.0.1")
			}
			f, slot := atomicServerTable(t, pinned, active)
			connection := streamDial(t, f.a, true)
			streamUntil(t, connection, "state")
			version, activity, before, receipts := atomicServerSnapshot(t, f)
			ack := atomicServerInput(t, connection, f, version-1, "atomic-dispatch-"+test.name, true, test.checked, true)
			if ack["status"] != float64(test.status) {
				t.Fatalf("dispatch status: got %v want %d", ack, test.status)
			}
			afterVersion, afterActivity, after, afterReceipts := atomicServerSnapshot(t, f)
			if test.status == 200 {
				value := atomicServerView(t, slot, f)
				if value.Count != 1 || value.Checked != test.checked || afterVersion != version+1 || afterActivity <= activity || afterReceipts != receipts+1 {
					t.Fatal("wrong committed atomic result", value, afterVersion, afterActivity, afterReceipts)
				}
				streamSend(t, connection, map[string]any{"type": "input", "roomId": f.id, "version": version - 1, "nonce": "atomic-dispatch-" + test.name, "action": map[string]any{"Type": "step", "Allow": true, "Atomic": test.checked, "Mutate": true}})
				duplicate := streamUntil(t, connection, "ack")
				if duplicate["status"] != float64(200) || duplicate["version"] != ack["version"] || atomicServerView(t, slot, f).Count != 1 {
					t.Fatal("duplicate nonce applied twice", duplicate)
				}
			} else if afterVersion != version || afterActivity != activity || !bytes.Equal(before, after) || afterReceipts != receipts {
				t.Fatal("legacy rejection changed room or activity")
			}
			t.Logf("atomic server E2E case=%s status=%v checked=%v version=%d", test.name, ack["status"], test.checked, afterVersion)
		})
	}
}

func TestStudioAtomicInputWASIServerRejection(t *testing.T) {
	program := atomicServerProgram(t, false, false)
	runtime := atomicServerRuntime(t, program, "1.0.0")
	f, slot := atomicServerTable(t, runtime, nil)
	connection := streamDial(t, f.a, true)
	streamUntil(t, connection, "state")
	version, activity, before, receipts := atomicServerSnapshot(t, f)
	f.s.mu.Lock()
	setup := f.s.rooms[f.id].SetupVersion
	f.s.mu.Unlock()
	for index, requested := range []int{setup - 1, version + 1, version - 1} {
		nonce := fmt.Sprintf("atomic-reject-%d", index)
		allow := index != 2
		ack := atomicServerInput(t, connection, f, requested, nonce, allow, true, false)
		if ack["status"] != float64(409) {
			t.Fatal("stale rejection must retain 409", ack)
		}
		afterVersion, afterActivity, after, afterReceipts := atomicServerSnapshot(t, f)
		if afterVersion != version || afterActivity != activity || !bytes.Equal(before, after) || afterReceipts != receipts || atomicServerView(t, slot, f).Count != 0 {
			t.Fatal("rejected input changed state, activity or nonce")
		}
	}
	ack := atomicServerInput(t, connection, f, setup, "atomic-reject-2", true, true, true)
	if ack["status"] != float64(200) || atomicServerView(t, slot, f).Count != 1 {
		t.Fatal("rejected nonce or setup boundary was not reusable", ack)
	}
	t.Logf("atomic rejection E2E setup=%d current=%d rejected_versions=%v reused_status=%v", setup, version, []int{setup - 1, version + 1, version - 1}, ack["status"])
}

func TestStudioAtomicInputWASIServerGuards(t *testing.T) {
	program := atomicServerProgram(t, false, true)
	for _, mode := range []string{"latest", "autoplay", "spectator", "server-instance"} {
		t.Run(mode, func(t *testing.T) {
			runtime := atomicServerRuntime(t, program, "1.0.0")
			f, slot := atomicServerTable(t, runtime, nil)
			client := f.a
			if mode == "spectator" {
				client = newClient(t, f.ts.URL)
				client.register("Atomic_observer")
				client.post("/api/rooms/"+f.id+"/watch", map[string]any{}, 200)
			}
			if mode == "autoplay" {
				setAutoPlay(f.a, current(f.a), true, 200)
			}
			connection := streamDial(t, client, true)
			streamUntil(t, connection, "state")
			version, activity, before, receipts := atomicServerSnapshot(t, f)
			requested, want := version-1, 400
			if mode == "latest" {
				requested, want = version, 200
			}
			var ack map[string]any
			if mode == "server-instance" {
				want = 409
				streamSend(t, connection, map[string]any{"type": "input", "roomId": f.id, "version": requested, "nonce": "atomic-guard-instance", "serverInstance": "wrong-instance", "action": map[string]any{"Type": "step", "Allow": true, "Atomic": true}})
				ack = streamUntil(t, connection, "ack")
			} else {
				ack = atomicServerInput(t, connection, f, requested, "atomic-guard-"+mode, true, true, false)
			}
			if ack["status"] != float64(want) {
				t.Fatal("guard status", mode, ack, want)
			}
			afterVersion, afterActivity, after, afterReceipts := atomicServerSnapshot(t, f)
			if want == 200 {
				value := atomicServerView(t, slot, f)
				if value.Count != 1 || value.Checked || afterVersion != version+1 {
					t.Fatal("latest input invoked stale predicate", value)
				}
			} else if afterVersion != version || afterActivity != activity || !bytes.Equal(before, after) || afterReceipts != receipts {
				t.Fatal("preflight guard changed state", mode)
			}
			t.Logf("atomic preflight E2E mode=%s status=%v", mode, ack["status"])
		})
	}
}
