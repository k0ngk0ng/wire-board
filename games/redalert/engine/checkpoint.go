package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io/fs"
	"sync"

	"github.com/klauspost/compress/zstd"
	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

type WorldFactory struct {
	vm        wazero.Runtime
	compiled  wazero.CompiledModule
	resources *memoryResources
	coreHash  [32]byte
	filesHash [32]byte
	encoder   *zstd.Encoder
	decoder   *zstd.Decoder
	once      sync.Once
	closeErr  error
}

func NewWorldFactory(ctx context.Context, program []byte, resources fs.FS) (*WorldFactory, error) {
	if len(program) > 16777216 {
		return nil, errors.New("redalert core exceeds limit")
	}
	files, identity, err := copyResources(resources)
	if err != nil {
		return nil, err
	}
	factory := &WorldFactory{resources: files, coreHash: sha256.Sum256(program), filesHash: identity}
	factory.vm = wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().WithCloseOnContextDone(true).WithMemoryLimitPages(2048))
	fail := func(err error) (*WorldFactory, error) {
		factory.Close(ctx)
		return nil, err
	}
	if _, err = wasi_snapshot_preview1.Instantiate(ctx, factory.vm); err != nil {
		return fail(err)
	}
	if factory.compiled, err = factory.vm.CompileModule(ctx, program); err != nil {
		return fail(err)
	}
	for _, function := range factory.compiled.ImportedFunctions() {
		module, _, imported := function.Import()
		if imported && module != "wasi_snapshot_preview1" {
			return fail(errors.New("redalert core imports unsupported host service"))
		}
	}
	for _, name := range []string{"__wasm_call_ctors", "raWorldInitialize", "raWorldStart", "raWorldAdvance", "raWorldOverview", "raWorldView", "raWorldAction", "raWorldControlView", "raWorldCRC", "raWorldAudio", "raWorldConfigurePlayer"} {
		if factory.compiled.ExportedFunctions()[name] == nil {
			return fail(errors.New("redalert core is missing export: " + name))
		}
	}
	if factory.encoder, err = zstd.NewWriter(nil, zstd.WithEncoderLevel(zstd.SpeedFastest), zstd.WithEncoderConcurrency(1)); err != nil {
		return fail(err)
	}
	if factory.decoder, err = zstd.NewReader(nil, zstd.WithDecoderMaxMemory(134217728), zstd.WithDecoderConcurrency(1), zstd.WithDecodeAllCapLimit(true)); err != nil {
		return fail(err)
	}
	return factory, nil
}

func (f *WorldFactory) instantiate(ctx context.Context) (*World, error) {
	world := &World{vm: f.vm, factory: f}
	config := wazero.NewModuleConfig().WithName("").WithStartFunctions().WithFSConfig(wazero.NewFSConfig().WithFSMount(f.resources, "/game")).WithStdout(&world.output).WithStderr(&world.output)
	config = config.WithWalltime(func() (int64, int32) { return 1700000000 + world.now/1000000000, int32(world.now % 1000000000) }, 1)
	config = config.WithNanotime(func() int64 { return world.now }, 1)
	module, err := f.vm.InstantiateModule(ctx, f.compiled, config)
	if err != nil {
		return nil, err
	}
	world.module = module
	return world, nil
}

func (f *WorldFactory) New(ctx context.Context) (*World, error) {
	world, err := f.instantiate(ctx)
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"__wasm_call_ctors", "raWorldInitialize"} {
		if _, err = world.call(ctx, name); err != nil {
			world.Close(ctx)
			return nil, err
		}
	}
	return world, nil
}

func (w *World) Checkpoint(ctx context.Context) ([]byte, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	memory := w.module.Memory()
	data, ok := memory.Read(0, memory.Size())
	if !ok || len(data) > 134217728 {
		return nil, errors.New("redalert memory exceeds checkpoint limit")
	}
	header := make([]byte, 80)
	copy(header, "RAWS0001")
	copy(header[8:40], w.factory.coreHash[:])
	copy(header[40:72], w.factory.filesHash[:])
	binary.LittleEndian.PutUint32(header[72:76], w.frame)
	binary.LittleEndian.PutUint32(header[76:80], uint32(len(data)))
	encoded := w.factory.encoder.EncodeAll(data, header)
	sum := sha256.Sum256(encoded)
	return append(encoded, sum[:]...), nil
}

func (f *WorldFactory) Restore(ctx context.Context, checkpoint []byte) (*World, error) {
	if len(checkpoint) < 113 || len(checkpoint) > 33554432 || string(checkpoint[:8]) != "RAWS0001" || !bytes.Equal(checkpoint[8:40], f.coreHash[:]) || !bytes.Equal(checkpoint[40:72], f.filesHash[:]) {
		return nil, errors.New("redalert checkpoint identity mismatch")
	}
	payload := checkpoint[:len(checkpoint)-32]
	sum := sha256.Sum256(payload)
	if !bytes.Equal(sum[:], checkpoint[len(checkpoint)-32:]) {
		return nil, errors.New("redalert checkpoint checksum mismatch")
	}
	length := binary.LittleEndian.Uint32(checkpoint[76:80])
	frame := binary.LittleEndian.Uint32(checkpoint[72:76])
	if length < 67108864 || length > 134217728 || length%65536 != 0 || frame > 1296000 {
		return nil, errors.New("redalert checkpoint bounds invalid")
	}
	data, err := f.decoder.DecodeAll(checkpoint[80:len(checkpoint)-32], make([]byte, 0, length))
	if err != nil || len(data) != int(length) {
		return nil, errors.New("redalert checkpoint decompression failed")
	}
	return f.restoreMemory(ctx, data, frame)
}

func (f *WorldFactory) restoreMemory(ctx context.Context, data []byte, frame uint32) (*World, error) {
	world, err := f.instantiate(ctx)
	if err != nil {
		return nil, err
	}
	memory := world.module.Memory()
	length := uint32(len(data))
	if length > memory.Size() {
		if _, ok := memory.Grow((length - memory.Size()) / 65536); !ok {
			world.Close(ctx)
			return nil, errors.New("redalert checkpoint memory could not grow")
		}
	}
	if !memory.Write(0, data) {
		world.Close(ctx)
		return nil, errors.New("redalert checkpoint memory could not restore")
	}
	world.frame = frame
	world.now = int64(frame) * 1000000000 / 15
	return world, nil
}

func (f *WorldFactory) Close(ctx context.Context) error {
	f.once.Do(func() {
		if f.encoder != nil {
			f.encoder.Close()
		}
		if f.decoder != nil {
			f.decoder.Close()
		}
		if f.vm != nil {
			f.closeErr = f.vm.Close(ctx)
		}
	})
	return f.closeErr
}
