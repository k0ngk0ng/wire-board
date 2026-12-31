package studio

import (
	"bytes"
	"context"
	"encoding/binary"
	"testing"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

func section(id byte, b []byte) []byte {
	return append(binary.AppendUvarint([]byte{id}, uint64(len(b))), b...)
}
func dataImage(pieces ...[]byte) []byte {
	raw := []byte{0, 97, 115, 109, 1, 0, 0, 0}
	for _, part := range pieces {
		raw = append(raw, part...)
	}
	return raw
}
func dataOps(pieces ...[]byte) []byte {
	return section(11, append(binary.AppendUvarint(nil, uint64(len(pieces))), bytes.Join(pieces, nil)...))
}
func dataAt(off int, payload ...byte) []byte {
	n := binary.AppendUvarint([]byte{0, 65}, uint64(off))
	if n[len(n)-1]&64 != 0 {
		n[len(n)-1] |= 128
		n = append(n, 0)
	}
	return append(binary.AppendUvarint(append(n, 11), uint64(len(payload))), payload...)
}
func TestRealtimeStaticMemory(t *testing.T) {
	mem := section(5, []byte{1, 0, 1})
	ex := section(7, []byte{1, 1, 109, 2, 0})
	program := dataImage(mem, ex, dataOps(dataAt(3, 1, 2), dataAt(7, 7), dataAt(188, 12), dataAt(190, 15), dataAt(90, 3), dataAt(92, 2)))
	before := bytes.Clone(program)
	compact := compactStudioData(program)
	if len(compact) == 0 || len(compact) >= len(program) || !bytes.Equal(program, before) {
		t.Fatal("expected separate smaller bytecode")
	}
	if !bytes.Contains(compact, []byte{1, 2, 0, 0, 7}) {
		t.Fatal("zero gap")
	}
	verifyImage(t, program, compact)
}
func TestRealtimeUnsupportedData(t *testing.T) {
	mem := section(5, []byte{1, 0, 1})
	regular := dataOps(dataAt(2, 1), dataAt(4, 2))
	custom := section(0, []byte{4, 'n', 'a', 'm', 'e'})
	tests := map[string][]byte{
		"negative":             dataImage(mem, dataOps([]byte{0, 65, 127, 11, 1, 3}, dataAt(1, 4))),
		"overlap":              dataImage(mem, dataOps(dataAt(0, 1, 2), dataAt(1, 2))),
		"gapOverlap":           dataImage(mem, dataOps(dataAt(3, 1), dataAt(0, 1), dataAt(5, 1))),
		"outOfBounds":          dataImage(mem, dataOps(dataAt(65535, 1, 2), dataAt(65535, 3))),
		"offsetOverflow":       dataImage(mem, dataOps(dataAt(0, 1), dataAt(1<<30, 1))),
		"start":                dataImage(mem, section(8, []byte{0}), regular),
		"memoryLimit":          dataImage(section(5, []byte{1, 0, 129, 8}), regular),
		"noMemory":             dataImage(regular),
		"importedMemory":       dataImage(section(2, []byte{1, 1, 109, 1, 109, 2, 0, 1}), regular),
		"excessiveMemory":      dataImage(section(5, []byte{1, 0, 128, 8}), dataOps(dataAt(64<<20, 7), dataAt(64<<20+1, 0))),
		"gapOverLimit":         dataImage(mem, dataOps(dataAt(0, 1), dataAt(66, 2))),
		"unknownSection":       dataImage(mem, regular, section(13, []byte{1})),
		"negativeContinuation": dataImage(mem, dataOps([]byte{0, 65, 255, 127, 11, 1, 7}, dataAt(2, 1))),
		"passive":              dataImage(mem, dataOps([]byte{1, 1, 1}, dataAt(2, 4))),
		"nonConstant":          dataImage(mem, dataOps([]byte{0, 35, 0, 11, 1, 3}, dataAt(2, 4))),
		"dataCount":            dataImage(mem, section(12, []byte{2}), regular),
		"opaque":               dataImage(mem, custom, regular),
		"otherMemory":          dataImage(mem, dataOps([]byte{2, 1, 65, 0, 11, 1, 3}, dataAt(2, 4))),
		"overlong":             dataImage(mem, []byte{11, 128, 128, 128, 128, 128, 0}),
		"invalidCount":         dataImage(mem, section(11, []byte{255, 255, 255, 255, 15})),
		"surplus":              dataImage(mem, regular, []byte{0}),
		"unterminated":         dataImage(mem, dataOps([]byte{0, 65, 0, 10, 1, 3}, dataAt(2, 4))),
		"incompleteData":       dataImage(mem, regular[:len(regular)-1]),
		"repeated":             dataImage(mem, regular, regular),
		"multipleMemory":       dataImage(mem, mem, regular),
		"zeroLength":           dataImage(mem, dataOps(dataAt(0), dataAt(1, 4))),
	}
	for name, source := range tests {
		t.Run(name, func(t *testing.T) {
			if len(compactStudioData(source)) != 0 {
				t.Fatal("unsupported WASM changed")
			}
		})
	}
}
func verifyImage(t *testing.T, before, after []byte) {
	t.Helper()
	unchanged := func(raw []byte) []byte {
		rest := raw[8:]
		for len(rest) > 0 {
			length, n := binary.Uvarint(rest[1:])
			if n <= 0 || length > uint64(len(rest)-1-n) {
				t.Fatal("section length")
			}
			end := 1 + n + int(length)
			if rest[0] == 11 {
				return append(bytes.Clone(raw[:len(raw)-len(rest)]), rest[end:]...)
			}
			rest = rest[end:]
		}
		t.Fatal("missing data")
		return nil
	}
	if !bytes.Equal(unchanged(before), unchanged(after)) {
		t.Fatal("code or metadata changed")
	}
	ctx := context.Background()
	rt := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().WithMemoryLimitPages(1024).WithCloseOnContextDone(true))
	defer rt.Close(ctx)
	if _, e := wasi_snapshot_preview1.Instantiate(ctx, rt); e != nil {
		t.Fatal(e)
	}
	memory := func(raw []byte) []byte {
		c, e := rt.CompileModule(ctx, raw)
		if e != nil {
			t.Fatal(e)
		}
		m, e := rt.InstantiateModule(ctx, c, wazero.NewModuleConfig().WithName("").WithStartFunctions())
		if e != nil {
			t.Fatal(e)
		}
		p, ok := m.Memory().Read(0, m.Memory().Size())
		if !ok {
			t.Fatal("memory")
		}
		return p
	}
	a, b := memory(before), memory(after)
	if !bytes.Equal(a, b) {
		t.Fatal("initial memory changed")
	}
	t.Logf("initial %d bytes %s: %d -> %d", len(a), Digest(a), len(before), len(after))
}
func TestRealtimeStaticBoundaries(t *testing.T) {
	for _, pair := range [][2]int{{0, 65}, {65529, 65535}, {62, 64}, {8191, 8200}} {
		src := dataImage(section(5, []byte{1, 0, 1}), dataOps(dataAt(pair[0], 0), dataAt(pair[1], 42)))
		out := compactStudioData(src)
		if len(out) == 0 {
			t.Fatal(pair)
		}
		verifyImage(t, src, out)
	}
}
func TestRealtimeCompiledImage(t *testing.T) {
	before := buildRealtimeGuest(t)
	identity := Digest(before)

	after := compactStudioData(before)
	if len(after) == 0 || len(after) > 16<<20 || identity != Digest(before) {
		t.Fatal("expected supported Go link layout")
	}
	verifyImage(t, before, after)
}
func TestRealtimeDataOpcodesRejected(t *testing.T) {
	ctx := context.Background()
	rt := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().WithMemoryLimitPages(1024).WithCloseOnContextDone(true))
	defer rt.Close(ctx)
	for _, body := range [][]byte{{0, 252, 9, 0, 11}, {0, 65, 0, 65, 0, 65, 0, 252, 8, 0, 0, 11}} {
		before := dataImage(section(1, []byte{1, 96, 0, 0}), section(3, []byte{1, 0}), section(5, []byte{1, 0, 1}), section(10, append([]byte{1, byte(len(body))}, body...)), dataOps(dataAt(0, 1), dataAt(3, 3)))
		if _, e := rt.CompileModule(ctx, before); e == nil || !bytes.Contains([]byte(e.Error()), []byte("data count")) {
			t.Fatalf("missing data count accepted: %v", e)
		}
	}
}
