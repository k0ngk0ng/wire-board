package dota

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"sync"

	"github.com/dop251/goja"
)

type ruleRuntime struct {
	vm  *goja.Runtime
	run goja.Callable
}

type ruleResult struct {
	State       json.RawMessage   `json:"state"`
	Frame       int               `json:"frame"`
	Phase       string            `json:"phase"`
	Winner      int               `json:"winner"`
	Round       int               `json:"round"`
	Sequences   []int             `json:"sequences"`
	Checksum    string            `json:"checksum"`
	Operation   *Operation        `json:"operation"`
	Players     []json.RawMessage `json:"players"`
	PlayerTeams []int             `json:"playerTeams"`
	Events      []json.RawMessage `json:"events"`
}

var runtimePool sync.Pool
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

func newRuntime() (*ruleRuntime, error) {
	runtimeInit.Do(func() {
		runtimeProgram, runtimeError = goja.Compile("dota-rules", rulesProgram, false)
	})
	if runtimeError != nil {
		return nil, runtimeError
	}
	vm := goja.New()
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

func executeRules(kind string, state json.RawMessage, args any) (ruleResult, error) {
	var runtime *ruleRuntime
	if cached := runtimePool.Get(); cached != nil {
		runtime = cached.(*ruleRuntime)
	} else {
		var e error
		runtime, e = newRuntime()
		if e != nil {
			return ruleResult{}, e
		}
	}
	defer runtimePool.Put(runtime)
	raw, e := json.Marshal(args)
	if e != nil {
		return ruleResult{}, e
	}
	result, e := runtime.run(goja.Undefined(), runtime.vm.ToValue(kind), runtime.vm.ToValue(string(state)), runtime.vm.ToValue(string(raw)))
	if e != nil {
		return ruleResult{}, e
	}
	var decoded ruleResult
	if e = json.Unmarshal([]byte(result.String()), &decoded); e != nil {
		return ruleResult{}, e
	}
	return decoded, nil
}
