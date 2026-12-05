package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

type Metadata struct {
	ABI            int
	MaxPlayers     int
	TicksPerSecond int
	Houses         [8]int
}

type Runtime struct {
	vm       wazero.Runtime
	program  wazero.CompiledModule
	digest   string
	metadata Metadata
}

type RandomStream struct {
	mu     sync.Mutex
	module api.Module
	digest string
}

type randomCheckpoint struct {
	Schema     int     `json:"schema"`
	CoreSHA256 string  `json:"coreSHA256"`
	Seed       *uint32 `json:"seed"`
}

func NewRuntime(ctx context.Context, program []byte, expectedSHA256 string) (*Runtime, error) {
	sum := sha256.Sum256(program)
	digest := hex.EncodeToString(sum[:])
	if len(program) > 1048576 || len(expectedSHA256) != 64 || digest != expectedSHA256 {
		return nil, errors.New("redalert bootstrap identity mismatch")
	}
	vm := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().WithMemoryLimitPages(2).WithCloseOnContextDone(true))
	compiled, err := vm.CompileModule(ctx, program)
	if err != nil {
		vm.Close(ctx)
		return nil, err
	}
	fail := func(err error) (*Runtime, error) {
		vm.Close(ctx)
		return nil, err
	}
	if len(compiled.ImportedFunctions()) != 0 || len(compiled.ImportedMemories()) != 0 {
		return fail(errors.New("redalert bootstrap cannot import host services"))
	}
	signatures := map[string][2]int{"__wasm_call_ctors": {0, 0}, "raAbiVersion": {0, 1}, "raMaxPlayers": {0, 1}, "raTicksPerSecond": {0, 1}, "raHouseForSeat": {1, 1}, "raReset": {1, 0}, "raSeed": {0, 1}, "raNextRandom": {0, 1}, "raRandomRange": {2, 1}}
	for name, signature := range signatures {
		function := compiled.ExportedFunctions()[name]
		if function == nil || len(function.ParamTypes()) != signature[0] || len(function.ResultTypes()) != signature[1] {
			return fail(fmt.Errorf("redalert bootstrap missing or incompatible export: %s", name))
		}
		for _, valueType := range append(append([]api.ValueType{}, function.ParamTypes()...), function.ResultTypes()...) {
			if valueType != api.ValueTypeI32 {
				return fail(fmt.Errorf("redalert bootstrap invalid integer ABI: %s", name))
			}
		}
	}
	module, err := vm.InstantiateModule(ctx, compiled, wazero.NewModuleConfig().WithName(""))
	if err != nil {
		return fail(err)
	}
	defer module.Close(ctx)
	if _, err = module.ExportedFunction("__wasm_call_ctors").Call(ctx); err != nil {
		return fail(err)
	}
	runtime := &Runtime{vm: vm, program: compiled, digest: digest}
	read := func(name string, args ...uint64) (int, error) {
		values, err := module.ExportedFunction(name).Call(ctx, args...)
		if err != nil {
			return 0, err
		}
		return int(int32(values[0])), nil
	}
	for name, target := range map[string]*int{"raAbiVersion": &runtime.metadata.ABI, "raMaxPlayers": &runtime.metadata.MaxPlayers, "raTicksPerSecond": &runtime.metadata.TicksPerSecond} {
		if *target, err = read(name); err != nil {
			return fail(err)
		}
	}
	if runtime.metadata.ABI != 1 || runtime.metadata.MaxPlayers != 8 || runtime.metadata.TicksPerSecond != 15 {
		return fail(errors.New("redalert bootstrap contract mismatch"))
	}
	seen := make(map[int]bool)
	for seat := range runtime.metadata.Houses {
		house, err := read("raHouseForSeat", uint64(seat))
		if err != nil || house < 0 || seen[house] {
			return fail(errors.New("redalert bootstrap invalid original house mapping"))
		}
		runtime.metadata.Houses[seat] = house
		seen[house] = true
	}
	return runtime, nil
}

func (r *Runtime) Metadata() Metadata {
	return r.metadata
}

func (r *Runtime) HouseForSeat(seat int) (int, error) {
	if seat < 0 || seat >= len(r.metadata.Houses) {
		return 0, errors.New("redalert seat is outside 0..7")
	}
	return r.metadata.Houses[seat], nil
}

func (r *Runtime) NewRandom(ctx context.Context, seed uint32) (*RandomStream, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	module, err := r.vm.InstantiateModule(ctx, r.program, wazero.NewModuleConfig().WithName(""))
	if err != nil {
		return nil, err
	}
	if _, err = module.ExportedFunction("__wasm_call_ctors").Call(ctx); err != nil {
		module.Close(ctx)
		return nil, err
	}
	if _, err = module.ExportedFunction("raReset").Call(ctx, uint64(seed)); err != nil {
		module.Close(ctx)
		return nil, err
	}
	return &RandomStream{module: module, digest: r.digest}, nil
}

func (r *Runtime) RestoreRandom(ctx context.Context, data []byte) (*RandomStream, error) {
	if len(data) > 512 {
		return nil, errors.New("redalert random checkpoint exceeds limit")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var checkpoint randomCheckpoint
	if err := decoder.Decode(&checkpoint); err != nil {
		return nil, err
	}
	var trailing json.RawMessage
	if decoder.Decode(&trailing) != io.EOF || checkpoint.Schema != 1 || checkpoint.CoreSHA256 != r.digest || checkpoint.Seed == nil {
		return nil, errors.New("redalert random checkpoint identity mismatch")
	}
	return r.NewRandom(ctx, *checkpoint.Seed)
}

func (r *Runtime) Close(ctx context.Context) error {
	return r.vm.Close(ctx)
}

func (s *RandomStream) call(ctx context.Context, name string, args ...uint64) (uint32, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	values, err := s.module.ExportedFunction(name).Call(ctx, args...)
	if err != nil {
		return 0, err
	}
	return uint32(values[0]), nil
}

func (s *RandomStream) Next(ctx context.Context) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	value, err := s.call(ctx, "raNextRandom")
	return int(value), err
}

func (s *RandomStream) Range(ctx context.Context, minValue, maxValue int) (int, error) {
	if minValue < 0 || maxValue < 0 || minValue > 32767 || maxValue > 32767 {
		return 0, errors.New("redalert bootstrap random interval is outside 0..32767")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	value, err := s.call(ctx, "raRandomRange", uint64(minValue), uint64(maxValue))
	return int(value), err
}

func (s *RandomStream) Checkpoint(ctx context.Context) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	seed, err := s.call(ctx, "raSeed")
	if err != nil {
		return nil, err
	}
	return json.Marshal(randomCheckpoint{Schema: 1, CoreSHA256: s.digest, Seed: &seed})
}

func (s *RandomStream) Close(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.module.Close(ctx)
}
