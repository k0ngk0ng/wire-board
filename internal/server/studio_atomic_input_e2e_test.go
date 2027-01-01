package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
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

func TestStudioAtomicFixtureCleanupWaitsForBlockedView(t *testing.T) {
	entered, release, exited := make(chan struct{}), make(chan struct{}), make(chan struct{})
	events := make(chan string, 3)
	cleanupDone := make(chan error, 1)
	go func() {
		close(entered)
		<-release
		close(exited)
	}()
	<-entered
	closedBeforeView := false
	go func() {
		cleanupDone <- atomicFixtureCleanup(func() error {
			events <- "drain"
			<-exited
			return nil
		}, func() {
			select {
			case <-exited:
			default:
				closedBeforeView = true
			}
			events <- "delete-slot"
			events <- "close-runtime"
		})
	}()
	first := <-events
	close(release)
	if err := <-cleanupDone; err != nil {
		t.Fatal(err)
	}
	<-exited
	if first != "drain" || closedBeforeView {
		t.Fatal("fixture cleanup deleted or closed runtime before in-flight View completed", first, closedBeforeView)
	}
}

func TestStudioAtomicFixtureCleanupStopsOnDrainFailure(t *testing.T) {
	removed := false
	failure := fmt.Errorf("handler did not complete")
	err := atomicFixtureCleanup(func() error { return failure }, func() { removed = true })
	if err != failure || removed {
		t.Fatal("failed handler drain continued destructive cleanup", err, removed)
	}
}

func TestStudioAtomicFixtureHandlerDrainWaitsForBlockedView(t *testing.T) {
	handlers := newAtomicFixtureHandlers()
	entered, release, exited := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	server := httptest.NewServer(handlers.wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		connection, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer connection.CloseNow()
		close(entered)
		<-release
		close(exited)
	})))
	t.Cleanup(server.Close)
	t.Cleanup(unblock)
	connection, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer connection.CloseNow()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("View did not start")
	}
	connection.CloseNow()
	server.Close()
	drained := handlers.drain()
	select {
	case <-drained:
		unblock()
		<-exited
		t.Fatal("hijacked handler reported drained while View remained in flight")
	default:
	}
	called := false
	response := httptest.NewRecorder()
	handlers.wrap(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true })).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/late", nil))
	if response.Code != http.StatusServiceUnavailable || called {
		t.Error("draining fixture admitted another handler")
	}
	unblock()
	<-exited
	select {
	case <-drained:
	case <-time.After(2 * time.Second):
		t.Fatal("completed View did not release fixture drain")
	}
}

func TestStudioAtomicFixtureRuntimeOwnership(t *testing.T) {
	closed := 0
	t.Run("unclaimed-construction", func(t *testing.T) {
		owner := newAtomicFixtureRuntimeLease(nil, func() { closed++ })
		t.Cleanup(owner.closeIfUnclaimed)
	})
	if closed != 1 {
		t.Fatal("unclaimed constructor runtime was not released", closed)
	}
	ownedClosed := 0
	owner := newAtomicFixtureRuntimeLease(nil, func() { ownedClosed++ })
	owner.transfer()
	owner.closeIfUnclaimed()
	failure := fmt.Errorf("View remains in flight")
	if err := atomicFixtureCleanup(func() error { return failure }, owner.closeOwned); err != failure {
		t.Fatal(err)
	}
	owner.closeIfUnclaimed()
	if ownedClosed != 0 {
		t.Fatal("failed drain closed a transferred runtime", ownedClosed)
	}
	if err := atomicFixtureCleanup(func() error { return nil }, owner.closeOwned); err != nil {
		t.Fatal(err)
	}
	owner.closeOwned()
	if ownedClosed != 1 {
		t.Fatal("runtime ownership did not close exactly once", ownedClosed)
	}
}

func TestStudioAtomicRuntimeReuseExactProgramAndMeta(t *testing.T) {
	builds := 0
	closed := 0
	builder := func(program []byte, meta studio.Spec) (*studio.Runtime, func(), error) {
		builds++
		return &studio.Runtime{Meta: meta, Code: studio.Digest(program), Module: gameapi.Module{ID: "atomic_mock", Name: "baseline"}}, func() { closed++ }, nil
	}
	pool := newAtomicServerRuntimePool(builder)
	meta := studio.Spec{ID: "atomic_contract", Source: "realtime", Title: "Atomic pool", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "Pool identity", Guide: "Checked input", Players: []int{4}, Options: json.RawMessage(`{"arena":7}`)}
	program := []byte("exact-program-a")
	first, releaseFirst, err := pool.borrow(program, meta)
	if err != nil {
		t.Fatal(err)
	}
	if err := releaseFirst(); err != nil {
		t.Fatal(err)
	}
	repeat, releaseRepeat, err := pool.borrow(bytes.Clone(program), meta)
	if err != nil {
		t.Fatal(err)
	}
	if repeat != first || builds != 1 || closed != 0 {
		t.Fatal("exact program and meta did not reuse the live parent runtime", repeat == first, builds, closed)
	}
	if err := releaseRepeat(); err != nil {
		t.Fatal(err)
	}
	variants := []struct {
		name    string
		program []byte
		meta    studio.Spec
	}{
		{"program", []byte("exact-program-b"), meta},
		{"version", program, meta},
		{"options", program, meta},
		{"guide", program, meta},
	}
	variants[1].meta.Version = "1.0.1"
	variants[2].meta.Options = json.RawMessage(`{"arena":8}`)
	variants[3].meta.Guide = "Different checked input"
	seen := map[*studio.Runtime]bool{first: true}
	for _, variant := range variants {
		runtime, release, err := pool.borrow(variant.program, variant.meta)
		if err != nil {
			t.Fatal(variant.name, err)
		}
		if seen[runtime] {
			t.Fatal("different program or full meta shared a compiled runtime", variant.name)
		}
		seen[runtime] = true
		if err := release(); err != nil {
			t.Fatal(variant.name, err)
		}
	}
	if builds != 5 || closed != 0 {
		t.Fatal("identity-separated runtimes were rebuilt or closed by a case", builds, closed)
	}
	if err := pool.close(); err != nil {
		t.Fatal(err)
	}
	if closed != 5 {
		t.Fatal("parent did not close each exact runtime once", closed)
	}
}

func TestStudioAtomicRuntimeReuseBorrowedOwnership(t *testing.T) {
	closed := map[string]int{}
	builder := func(program []byte, meta studio.Spec) (*studio.Runtime, func(), error) {
		key := string(program)
		return &studio.Runtime{Meta: meta, Code: studio.Digest(program)}, func() { closed[key]++ }, nil
	}
	pool := newAtomicServerRuntimePool(builder)
	meta := studio.Spec{ID: "atomic_contract", Version: "1.0.0", Players: []int{4}, Options: json.RawMessage(`{}`)}
	_, releaseIdle, err := pool.borrow([]byte("idle"), meta)
	if err != nil {
		t.Fatal(err)
	}
	if err := releaseIdle(); err != nil {
		t.Fatal(err)
	}
	borrowed, releaseBorrowed, err := pool.borrow([]byte("borrowed"), meta)
	if err != nil {
		t.Fatal(err)
	}
	lease := newAtomicFixtureRuntimeLease(borrowed, func() {
		if err := releaseBorrowed(); err != nil {
			t.Error(err)
		}
	})
	lease.transfer()
	failure := fmt.Errorf("View remains in flight")
	if err := atomicFixtureCleanup(func() error { return failure }, lease.closeOwned); err != failure {
		t.Fatal(err)
	}
	lease.closeIfUnclaimed()
	if err := pool.close(); err == nil || closed["idle"] != 0 || closed["borrowed"] != 0 {
		t.Fatal("parent closed before every borrowed fixture drained", err, closed)
	}
	if err := atomicFixtureCleanup(func() error { return nil }, lease.closeOwned); err != nil {
		t.Fatal(err)
	}
	lease.closeOwned()
	if closed["idle"] != 0 || closed["borrowed"] != 0 {
		t.Fatal("borrowed fixture closed a parent-owned runtime", closed)
	}
	if err := pool.close(); err != nil {
		t.Fatal(err)
	}
	if err := pool.close(); err != nil {
		t.Fatal(err)
	}
	if closed["idle"] != 1 || closed["borrowed"] != 1 {
		t.Fatal("parent runtime closure was missing or repeated", closed)
	}
	if _, _, err := pool.borrow([]byte("borrowed"), meta); err == nil {
		t.Fatal("closed parent pool admitted another fixture")
	}
}

func TestStudioAtomicRuntimeReuseRejectsCrossCaseMutation(t *testing.T) {
	for _, mode := range []string{"meta", "nested-meta", "hook", "property"} {
		t.Run(mode, func(t *testing.T) {
			builds := 0
			closed := 0
			freshMeta := func() studio.Spec {
				return studio.Spec{ID: "atomic_contract", Version: "1.0.0", Players: []int{4}, Options: json.RawMessage(`{"arena":7}`)}
			}
			builder := func(program []byte, meta studio.Spec) (*studio.Runtime, func(), error) {
				builds++
				return &studio.Runtime{Meta: meta, Code: studio.Digest(program), Module: gameapi.Module{ID: "atomic_mock", Name: "baseline", View: func(gameapi.Match, int) (any, error) { return "baseline", nil }}}, func() { closed++ }, nil
			}
			pool := newAtomicServerRuntimePool(builder)
			program := []byte("mutation-program")
			runtime, release, err := pool.borrow(program, freshMeta())
			if err != nil {
				t.Fatal(err)
			}
			switch mode {
			case "meta":
				runtime.Meta.Version = "2.0.0"
			case "nested-meta":
				runtime.Meta.Players[0] = 2
			case "hook":
				runtime.Module.View = func(gameapi.Match, int) (any, error) { return "mutated", nil }
			case "property":
				runtime.Module.Name = "mutated"
			}
			if err := release(); err == nil {
				t.Fatal("changed host meta or module hook was not detected", mode)
			}
			next, releaseNext, err := pool.borrow(program, freshMeta())
			if err == nil {
				if next == runtime {
					t.Fatal("next case reused a contaminated runtime", mode)
				}
				if next.Meta.Version != "1.0.0" || next.Meta.Players[0] != 4 || next.Module.Name != "baseline" {
					t.Fatal("rebuilt runtime preserved previous-case host state", mode)
				}
				value, viewErr := next.Module.View(gameapi.Match{}, 0)
				if viewErr != nil || value != "baseline" {
					t.Fatal("rebuilt runtime preserved a changed hook", mode, value, viewErr)
				}
				if err := releaseNext(); err != nil {
					t.Fatal(err)
				}
			}
			if err := pool.close(); err != nil {
				t.Fatal(err)
			}
			if closed != builds {
				t.Fatal("contamination handling leaked or repeated a parent close", closed, builds)
			}
		})
	}
}

type atomicServerRuntimePoolEntry struct {
	runtime     *studio.Runtime
	close       func()
	fingerprint string
	borrowed    int
}

type atomicServerRuntimePool struct {
	mu      sync.Mutex
	build   func([]byte, studio.Spec) (*studio.Runtime, func(), error)
	entries map[string]*atomicServerRuntimePoolEntry
	closed  bool
	loads   int
}

func newAtomicServerRuntimePool(build func([]byte, studio.Spec) (*studio.Runtime, func(), error)) *atomicServerRuntimePool {
	return &atomicServerRuntimePool{build: build, entries: make(map[string]*atomicServerRuntimePoolEntry)}
}

func atomicServerRuntimeMeta(meta studio.Spec) (string, error) {
	raw, err := json.Marshal(meta)
	if err != nil {
		return "", err
	}
	return string(raw) + "|" + fmt.Sprintf("%#v", meta), nil
}

func atomicServerRuntimeFingerprint(runtime *studio.Runtime) (string, error) {
	meta, err := atomicServerRuntimeMeta(runtime.Meta)
	if err != nil {
		return "", err
	}
	value := reflect.ValueOf(runtime.Module)
	fields := make(map[string]any, value.NumField())
	for index := 0; index < value.NumField(); index++ {
		field := value.Field(index)
		name := value.Type().Field(index).Name
		if field.Kind() == reflect.Func {
			fields[name] = field.Pointer()
			continue
		}
		raw, err := json.Marshal(field.Interface())
		if err != nil {
			return "", err
		}
		fields[name] = string(raw) + "|" + fmt.Sprintf("%#v", field.Interface())
	}
	raw, err := json.Marshal(struct {
		Meta      string
		Code      string
		FrameHash string
		FrameSize int
		Module    map[string]any
	}{meta, runtime.Code, runtime.FrameHash, runtime.FrameSize, fields})
	return string(raw), err
}

func (pool *atomicServerRuntimePool) borrow(program []byte, meta studio.Spec) (*studio.Runtime, func() error, error) {
	metadata, err := atomicServerRuntimeMeta(meta)
	if err != nil {
		return nil, nil, err
	}
	key := studio.Digest(program) + "|" + metadata
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.closed {
		return nil, nil, fmt.Errorf("atomic fixture pool is closed")
	}
	entry := pool.entries[key]
	if entry == nil {
		runtime, closeRuntime, err := pool.build(program, meta)
		if err != nil {
			if closeRuntime != nil {
				closeRuntime()
			}
			return nil, nil, err
		}
		if runtime == nil || closeRuntime == nil {
			if closeRuntime != nil {
				closeRuntime()
			}
			return nil, nil, fmt.Errorf("invalid atomic fixture runtime builder")
		}
		fingerprint, err := atomicServerRuntimeFingerprint(runtime)
		if err != nil {
			closeRuntime()
			return nil, nil, err
		}
		entry = &atomicServerRuntimePoolEntry{runtime: runtime, close: closeRuntime, fingerprint: fingerprint}
		pool.entries[key] = entry
		pool.loads++
	} else {
		fingerprint, err := atomicServerRuntimeFingerprint(entry.runtime)
		if err != nil {
			return nil, nil, err
		}
		if fingerprint != entry.fingerprint {
			return nil, nil, fmt.Errorf("atomic fixture host meta or hooks changed between cases")
		}
	}
	entry.borrowed++
	returned := false
	release := func() error {
		pool.mu.Lock()
		defer pool.mu.Unlock()
		if returned {
			return fmt.Errorf("atomic fixture borrow returned twice")
		}
		returned = true
		entry.borrowed--
		fingerprint, err := atomicServerRuntimeFingerprint(entry.runtime)
		if err != nil {
			return err
		}
		if fingerprint != entry.fingerprint {
			return fmt.Errorf("atomic fixture host meta or hooks changed during case")
		}
		return nil
	}
	return entry.runtime, release, nil
}

func (pool *atomicServerRuntimePool) close() error {
	pool.mu.Lock()
	if pool.closed {
		pool.mu.Unlock()
		return nil
	}
	for _, entry := range pool.entries {
		if entry.borrowed != 0 {
			pool.mu.Unlock()
			return fmt.Errorf("atomic fixture runtime still borrowed; parent cannot close")
		}
	}
	pool.closed = true
	closeFunctions := make([]func(), 0, len(pool.entries))
	for _, entry := range pool.entries {
		closeFunctions = append(closeFunctions, entry.close)
	}
	pool.mu.Unlock()
	for _, closeRuntime := range closeFunctions {
		closeRuntime()
	}
	return nil
}

func atomicServerRuntimes(t *testing.T, expectedLoads int) *atomicServerRuntimePool {
	t.Helper()
	pool := newAtomicServerRuntimePool(func(program []byte, meta studio.Spec) (*studio.Runtime, func(), error) {
		runtime, err := studio.Load(context.Background(), meta, studio.Output{Digest: studio.Digest(program), Program: program})
		if err != nil {
			return nil, nil, err
		}
		return runtime, runtime.Close, nil
	})
	t.Cleanup(func() {
		if err := pool.close(); err != nil {
			t.Error(err)
		}
		if len(pool.entries) != expectedLoads || pool.loads != expectedLoads {
			t.Errorf("unexpected exact Runtime.Load count: entries=%d loads=%d want=%d", len(pool.entries), pool.loads, expectedLoads)
		}
		t.Logf("atomic fixture exact program/meta runtimes=%d loads=%d", len(pool.entries), pool.loads)
	})
	return pool
}

type atomicFixtureHandlers struct {
	mu      sync.Mutex
	active  sync.WaitGroup
	closing bool
	done    chan struct{}
}

func newAtomicFixtureHandlers() *atomicFixtureHandlers {
	return &atomicFixtureHandlers{done: make(chan struct{})}
}

func (handlers *atomicFixtureHandlers) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handlers.mu.Lock()
		if handlers.closing {
			handlers.mu.Unlock()
			http.Error(w, "fixture is draining", http.StatusServiceUnavailable)
			return
		}
		handlers.active.Add(1)
		handlers.mu.Unlock()
		defer handlers.active.Done()
		next.ServeHTTP(w, r)
	})
}

func (handlers *atomicFixtureHandlers) drain() <-chan struct{} {
	handlers.mu.Lock()
	defer handlers.mu.Unlock()
	if !handlers.closing {
		handlers.closing = true
		go func() { handlers.active.Wait(); close(handlers.done) }()
	}
	return handlers.done
}

func atomicFixtureCleanup(drain func() error, finish func()) error {
	if err := drain(); err != nil {
		return err
	}
	finish()
	return nil
}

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

type atomicFixtureRuntimeLease struct {
	runtime     *studio.Runtime
	transferred bool
	release     func()
	once        sync.Once
}

func newAtomicFixtureRuntimeLease(runtime *studio.Runtime, release func()) *atomicFixtureRuntimeLease {
	return &atomicFixtureRuntimeLease{runtime: runtime, release: release}
}

func (owner *atomicFixtureRuntimeLease) transfer() { owner.transferred = true }

func (owner *atomicFixtureRuntimeLease) closeIfUnclaimed() {
	if !owner.transferred {
		owner.once.Do(owner.release)
	}
}

func (owner *atomicFixtureRuntimeLease) closeOwned() { owner.once.Do(owner.release) }

func atomicServerRuntime(t *testing.T, pool *atomicServerRuntimePool, program []byte, label string) *atomicFixtureRuntimeLease {
	t.Helper()
	spec := studio.Spec{ID: "atomic_contract", Source: "realtime", Title: "Atomic server contract", Version: label, API: 1, Protocol: 1, License: "MITNC-1.0", Description: "Isolated server contract", Guide: "Submit a checked step", Players: []int{4}, Options: json.RawMessage("{}")}
	runtime, release, err := pool.borrow(program, spec)
	if err != nil {
		t.Fatal(err)
	}
	owner := newAtomicFixtureRuntimeLease(runtime, func() {
		if err := release(); err != nil {
			t.Error(err)
		}
	})
	t.Cleanup(owner.closeIfUnclaimed)
	return owner
}

func atomicServerTable(t *testing.T, pinned, active *atomicFixtureRuntimeLease) (*realtimeTable, *studio.Slot) {
	t.Helper()
	slot := &studio.Slot{}
	slot.Activate(pinned.runtime)
	handlers := newAtomicFixtureHandlers()
	closeRuntimes := func() {
		pinned.closeOwned()
		if active != nil && active != pinned {
			active.closeOwned()
		}
	}
	f := &realtimeTable{cfg: Config{DataDir: t.TempDir(), InviteCode: "test-invite", AdminUsername: "ModuleRoot", AdminPassword: "module-root-test-123", Modules: []gameapi.Module{slot.Module()}}}
	var err error
	f.s, err = New(f.cfg, fstest.MapFS{"index.html": {Data: []byte("atomic realtime host E2E")}})
	if err != nil {
		closeRuntimes()
		t.Fatal(err)
	}
	f.s.cancel()
	<-f.s.done
	f.ts = httptest.NewServer(handlers.wrap(f.s.Handler()))
	t.Cleanup(func() {
		f.ts.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		err := atomicFixtureCleanup(func() error {
			select {
			case <-handlers.drain():
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}, func() {
			f.s.mu.Lock()
			delete(f.s.workshop.slots, pinned.runtime.Meta.Kind())
			f.s.mu.Unlock()
			if err := f.s.Close(); err != nil {
				t.Error(err)
			}
			closeRuntimes()
		})
		if err != nil {
			t.Error("fixture handlers did not drain; runtime left open", err)
		}
	})
	pinned.transfer()
	if active != nil && active != pinned {
		active.transfer()
	}
	publishModuleForTest(t, f.ts.URL, slot.Module().ID)
	f.a = newClient(t, f.ts.URL)
	f.a.register("实时帧验收玩家")
	room := f.a.post("/api/rooms", map[string]any{"kind": slot.Module().ID, "name": "实时帧验收", "capacity": 4}, http.StatusCreated)
	f.id = room["id"].(string)
	for range 3 {
		f.a.command(current(f.a), "add_bot", nil, http.StatusOK)
	}
	f.a.command(current(f.a), "ready", nil, http.StatusOK)
	f.a.command(current(f.a), "start", nil, http.StatusOK)
	if active != nil {
		slot.Activate(active.runtime)
	}
	f.s.mu.Lock()
	f.s.workshop.slots[pinned.runtime.Meta.Kind()] = slot
	playing := f.s.rooms[f.id]
	playing.Version += 2
	activity := time.Now().Add(-time.Minute)
	playing.LastActive, playing.LastActiveMS = activity.Unix(), activity.UnixMilli()
	f.s.mu.Unlock()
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
	pool := atomicServerRuntimes(t, 5)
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
			pinned := atomicServerRuntime(t, pool, test.pinned, "1.0.0")
			var active *atomicFixtureRuntimeLease
			if test.active != nil {
				active = atomicServerRuntime(t, pool, test.active, "1.0.1")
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
	pool := atomicServerRuntimes(t, 1)
	runtime := atomicServerRuntime(t, pool, program, "1.0.0")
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
	pool := atomicServerRuntimes(t, 1)
	for _, mode := range []string{"latest", "autoplay", "spectator", "server-instance"} {
		t.Run(mode, func(t *testing.T) {
			runtime := atomicServerRuntime(t, pool, program, "1.0.0")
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
