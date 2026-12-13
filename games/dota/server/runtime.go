package dota

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"time"

	"github.com/dop251/goja"
)

type ruleRuntime struct {
	vm  *goja.Runtime
	run goja.Callable
}

type ruleResult struct {
	queueBase   *inputQueue
	State       json.RawMessage   `json:"state"`
	Frame       int               `json:"frame"`
	Phase       string            `json:"phase"`
	Winner      int               `json:"winner"`
	Round       int               `json:"round"`
	Sequences   []int             `json:"sequences"`
	Checksum    string            `json:"checksum"`
	Operation   *Operation        `json:"operation"`
	Pending     json.RawMessage   `json:"pending,omitempty"`
	Players     []json.RawMessage `json:"players"`
	PlayerTeams []int             `json:"playerTeams"`
	Events      []json.RawMessage `json:"events"`
}

type runtimeSlot struct {
	mu     sync.Mutex
	idle   *ruleRuntime
	expiry *time.Timer
}

func (slot *runtimeSlot) take() *ruleRuntime {
	slot.mu.Lock()
	defer slot.mu.Unlock()
	runtime := slot.idle
	if runtime != nil {
		slot.expiry.Stop()
		slot.idle, slot.expiry = nil, nil
	}
	return runtime
}

func (slot *runtimeSlot) put(runtime *ruleRuntime) bool {
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.idle != nil {
		return false
	}
	slot.idle = runtime
	var expiry *time.Timer
	expiry = time.AfterFunc(30*time.Second, func() {
		slot.mu.Lock()
		defer slot.mu.Unlock()
		if slot.expiry == expiry {
			slot.idle, slot.expiry = nil, nil
		}
	})
	slot.expiry = expiry
	return true
}

var warmRuntime runtimeSlot
var spareRuntimes sync.Pool
var runtimeInit sync.Once
var runtimeProgram *goja.Program
var runtimeError error

func inflateSource(value string) ([]byte, error) {
	raw, e := base64.StdEncoding.DecodeString(value)
	if e != nil {
		return nil, e
	}
	reader, e := zlib.NewReader(bytes.NewReader(raw))
	if e != nil {
		return nil, e
	}
	defer reader.Close()
	return io.ReadAll(io.LimitReader(reader, 16<<20))
}

func ruleCallback(fn goja.Callable, args ...goja.Value) goja.Value {
	result, err := fn(goja.Undefined(), args...)
	if err != nil {
		var exception *goja.Exception
		if errors.As(err, &exception) {
			panic(exception.Value())
		}
		panic(err)
	}
	return result
}

func newRuntime() (*ruleRuntime, error) {
	runtimeInit.Do(func() {
		runtimeProgram, runtimeError = goja.Compile("dota-rules", rulesProgram, false)
	})
	if runtimeError != nil {
		return nil, runtimeError
	}
	vm := goja.New()
	if err := installStateHash(vm); err != nil {
		return nil, err
	}
	if err := installRoutes(vm); err != nil {
		return nil, err
	}
	if err := installBodyMotion(vm); err != nil {
		return nil, err
	}
	if err := installSight(vm); err != nil {
		return nil, err
	}
	if _, e := vm.RunString(`globalThis.structuredClone=function(value){return JSON.parse(JSON.stringify(value));};Object.hasOwn=Object.hasOwn||function(obj,key){return Object.prototype.hasOwnProperty.call(obj,key);};if(!Array.prototype.at)Array.prototype.at=function(index){return this[index<0?this.length+index:index];};`); e != nil {
		return nil, e
	}
	if _, e := vm.RunProgram(runtimeProgram); e != nil {
		return nil, e
	}
	object := vm.Get("DotaRules").ToObject(vm)
	initialize, ok := goja.AssertFunction(object.Get("initialize"))
	if !ok {
		return nil, errors.New("DotA rules initialization missing")
	}
	data, e := inflateSource(initialRuleData)
	if e != nil {
		return nil, e
	}
	grid, e := inflateSource(initialPathing)
	if e != nil {
		return nil, e
	}
	values := make([]int, len(grid))
	for i, v := range grid {
		values[i] = int(v)
	}
	if _, e = initialize(goja.Undefined(), vm.ToValue(string(data)), vm.ToValue(values)); e != nil {
		return nil, e
	}
	call, ok := goja.AssertFunction(object.Get("run"))
	if !ok {
		return nil, errors.New("DotA rule entry missing")
	}
	return &ruleRuntime{vm: vm, run: call}, nil
}

func acquireRuntime() (*ruleRuntime, error) {
	if runtime := warmRuntime.take(); runtime != nil {
		return runtime, nil
	}
	if cached := spareRuntimes.Get(); cached != nil {
		return cached.(*ruleRuntime), nil
	}
	return newRuntime()
}

func releaseRuntime(runtime *ruleRuntime) {
	if !warmRuntime.put(runtime) {
		spareRuntimes.Put(runtime)
	}
}

func executeRules(kind string, state json.RawMessage, args any) (ruleResult, error) {
	return executeInterruptible(kind, state, args, nil)
}

func executeInterruptible(kind string, state json.RawMessage, args any, yield func() bool) (ruleResult, error) {
	raw, e := json.Marshal(args)
	if e != nil {
		return ruleResult{}, e
	}
	runtime, e := acquireRuntime()
	if e != nil {
		return ruleResult{}, e
	}
	hook := goja.Undefined()
	if yield != nil {
		hook = runtime.vm.ToValue(yield)
	}
	result, e := runtime.run(goja.Undefined(), runtime.vm.ToValue(kind), runtime.vm.ToValue(string(state)), runtime.vm.ToValue(string(raw)), hook)
	if e != nil {
		if _, ok := e.(*goja.Exception); ok {
			e = errors.New(e.Error())
			releaseRuntime(runtime)
		}
		return ruleResult{}, e
	}
	encoded := result.String()
	releaseRuntime(runtime)
	var decoded ruleResult
	if e = json.Unmarshal([]byte(encoded), &decoded); e != nil {
		return ruleResult{}, e
	}
	return decoded, nil
}
