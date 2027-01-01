package studio

import (
	"bytes"
	"encoding/json"
	"fmt"
	"runtime"
	"sync"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/tetratelabs/wazero"
)

func TestRealtimeReusableMemorySurvivesGarbageCollection(t *testing.T) {
	r := &Runtime{}
	a := r.takeMemory()
	first := a.Allocate(1, 16384).Reallocate(16384)
	first[0], first[16383] = 17, 29
	address := &first[0]
	r.returnMemory(a)
	runtime.GC()
	runtime.GC()
	b := r.takeMemory()
	next := b.Allocate(1, 16384).Reallocate(16384)
	if &next[0] != address || !bytes.Equal(next, make([]byte, len(next))) {
		t.Fatal("garbage collection discarded the bounded reusable guest memory or retained private data")
	}
	r.returnMemory(b)
}

func TestRealtimeReusableMemoryHasAFixedRetentionBound(t *testing.T) {
	r := &Runtime{}
	var active []*guestMemory
	addresses := map[*byte]bool{}
	for range 24 {
		block := r.takeMemory()
		data := block.Allocate(1, 16384).Reallocate(16384)
		addresses[&data[0]] = true
		active = append(active, block)
	}
	for _, block := range active {
		r.returnMemory(block)
	}
	if retainedMemoryBytes(r) != 16*16384 {
		t.Fatal("small guest memory retained an incorrect capacity", retainedMemoryBytes(r))
	}
	reused := 0
	for range 24 {
		block := r.takeMemory()
		data := block.Allocate(1, 16384).Reallocate(16384)
		if addresses[&data[0]] {
			reused++
		}
	}
	if reused != 16 {
		t.Fatal("guest memory retention must remain bounded to sixteen reusable blocks", reused)
	}
	if retainedMemoryBytes(r) != 0 {
		t.Fatal("borrowed guest memory remained in the retained capacity")
	}
}

func retainedMemoryBytes(r *Runtime) uint64 {
	var size uint64
	for _, block := range r.memory {
		size += uint64(cap(block.data))
	}
	return size
}

func TestRealtimeReusableMemoryRetainsObservedGuestCapacity(t *testing.T) {
	const size = 38273024
	r := &Runtime{}
	a := r.takeMemory()
	data := a.Allocate(1, 64<<20).Reallocate(size)
	for i := range data {
		data[i] = 0x5a
	}
	address := &data[0]
	r.returnMemory(a)
	if a.limit != 0 || len(a.data) != 0 || retainedMemoryBytes(r) != size || !bytes.Equal(data, make([]byte, size)) {
		t.Fatal("observed guest capacity was discarded or retained private data")
	}
	b := r.takeMemory()
	next := b.Allocate(1, 64<<20).Reallocate(size)
	if &next[0] != address || retainedMemoryBytes(r) != 0 || !bytes.Equal(next, make([]byte, size)) {
		t.Fatal("observed guest capacity was not exclusively reused and erased")
	}
}

func TestRealtimeReusableMemoryFiveObservedGuestsRetainFour(t *testing.T) {
	const size = 38273024
	r := &Runtime{}
	active := make([]*guestMemory, 5)
	for i := range active {
		active[i] = r.takeMemory()
		data := active[i].Allocate(1, 64<<20).Reallocate(size)
		data[0], data[size-1] = 17, 29
	}
	for _, block := range active {
		r.returnMemory(block)
		data := block.data[:cap(block.data)]
		if data[0] != 0 || data[size-1] != 0 {
			t.Fatal("rejected or retained guest memory was not erased")
		}
	}
	if len(r.memory) != 4 || retainedMemoryBytes(r) != 4*size || retainedMemoryBytes(r) > 160<<20 {
		t.Fatal("observed guest retention exceeded the fixed total budget", len(r.memory), retainedMemoryBytes(r))
	}
}

func TestRealtimeReusableMemoryInitialReservationStaysTenMiB(t *testing.T) {
	block := &guestMemory{}
	data := block.Allocate(1, 64<<20).Reallocate(1)
	if cap(block.data) != 10<<20 || len(data) != 1 {
		t.Fatal("initial reservation changed", cap(block.data))
	}
	block.Reallocate(38273024)
	if cap(block.data) != 38273024 {
		t.Fatal("large guest growth reserved more than requested", cap(block.data))
	}
}

func TestRealtimeReusableMemorySingleBlockBoundary(t *testing.T) {
	for _, size := range []int{64<<20 - 1, 64 << 20, 64<<20 + 1} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			r := &Runtime{}
			block := &guestMemory{data: make([]byte, size), limit: uint64(size)}
			block.data[0], block.data[size-1] = 17, 29
			r.returnMemory(block)
			data := block.data[:cap(block.data)]
			if data[0] != 0 || data[size-1] != 0 || block.limit != 0 || len(block.data) != 0 {
				t.Fatal("block boundary retained private bytes or allocator state")
			}
			want := 1
			if size > 64<<20 {
				want = 0
			}
			if len(r.memory) != want || retainedMemoryBytes(r) > 64<<20 {
				t.Fatal("single block retention boundary changed", len(r.memory), retainedMemoryBytes(r))
			}
		})
	}
}

func TestRealtimeReusableMemoryTotalBudgetAndBorrowAccounting(t *testing.T) {
	r := &Runtime{}
	for _, size := range []int{64 << 20, 64 << 20, 32<<20 - 1, 1} {
		r.returnMemory(&guestMemory{data: make([]byte, size)})
	}
	if len(r.memory) != 4 || retainedMemoryBytes(r) != 160<<20 {
		t.Fatal("exact aggregate retention budget was not available", len(r.memory), retainedMemoryBytes(r))
	}
	rejected := &guestMemory{data: []byte{17}}
	r.returnMemory(rejected)
	if len(r.memory) != 4 || retainedMemoryBytes(r) != 160<<20 || rejected.data[:1][0] != 0 {
		t.Fatal("aggregate budget accepted an extra byte or retained rejected data")
	}
	borrowed := r.takeMemory()
	if retainedMemoryBytes(r) != 160<<20-1 {
		t.Fatal("borrow did not release retained capacity")
	}
	r.returnMemory(&guestMemory{data: []byte{29}})
	if len(r.memory) != 4 || retainedMemoryBytes(r) != 160<<20 {
		t.Fatal("borrowed capacity was not available to another guest")
	}
	r.returnMemory(borrowed)
	if len(r.memory) != 4 || retainedMemoryBytes(r) != 160<<20 {
		t.Fatal("returning a borrowed block exceeded aggregate retention")
	}
}

func TestRealtimeReusableMemoryConcurrentAccounting(t *testing.T) {
	r := &Runtime{}
	var wg sync.WaitGroup
	for range 24 {
		wg.Go(func() {
			for range 10 {
				block := r.takeMemory()
				data := block.Allocate(1, 8192).Reallocate(8192)
				if data[0] != 0 || data[8191] != 0 {
					t.Error("concurrent guest retained another guest's bytes")
				}
				data[0], data[8191] = 17, 29
				r.returnMemory(block)
			}
		})
	}
	wg.Wait()
	if len(r.memory) > 16 || retainedMemoryBytes(r) != uint64(len(r.memory))*8192 {
		t.Fatal("concurrent capacity accounting is inconsistent", len(r.memory), retainedMemoryBytes(r))
	}
}

func TestRealtimeReusableMemoryCannotReturnAfterRuntimeClose(t *testing.T) {
	r := &Runtime{box: wazero.NewRuntime(t.Context())}
	active := r.takeMemory()
	data := active.Allocate(1, 16384).Reallocate(16384)
	data[0] = 31
	r.returnMemory(&guestMemory{data: make([]byte, 16384)})
	r.Close()
	if len(r.memory) != 0 || retainedMemoryBytes(r) != 0 {
		t.Fatal("runtime close retained cached guest capacity")
	}
	r.returnMemory(active)
	fresh := r.takeMemory().Allocate(1, 16384).Reallocate(16384)
	if &fresh[0] == &data[0] || data[0] != 0 {
		t.Fatal("runtime close retained returned memory or failed to erase private data")
	}
}

func TestRealtimeLinearMemoryOwnership(t *testing.T) {
	r := &Runtime{}
	a := r.takeMemory()
	block := a.Allocate(1, 16384)
	first := block.Reallocate(4096)
	for i := range first {
		first[i] = 0x5a
	}
	grown := block.Reallocate(16384)
	if !bytes.Equal(grown[:4096], first) || !bytes.Equal(grown[4096:], make([]byte, 12288)) {
		t.Fatal("growth")
	}
	if block.Reallocate(16385) != nil {
		t.Fatal("exceeded maximum")
	}
	grown[16383] = 1
	block.Free()
	b := r.takeMemory()
	other := b.Allocate(1, 16384).Reallocate(16384)
	if grown[16383] != 1 || other[16383] != 0 || other[0] != 0 || &other[0] == &grown[0] {
		t.Fatal("shared active guest")
	}
	r.returnMemory(a)
	if !bytes.Equal(grown, make([]byte, len(grown))) {
		t.Fatal("bytes retained on release")
	}
	c := r.takeMemory()
	fresh := c.Allocate(1, 16384).Reallocate(16384)
	if !bytes.Equal(fresh, make([]byte, len(fresh))) || &fresh[0] == &other[0] {
		t.Fatal("retained another guest")
	}
	r.returnMemory(c)
	r.returnMemory(b)
}

func TestRealtimeConcurrentGuests(t *testing.T) {
	code := buildRealtimeGuest(t)
	m := Spec{ID: "isolate", Source: "realtime", Title: "独立房间", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "独立对局", Guide: "移动", Players: []int{4}, Options: json.RawMessage("{}")}
	rt, err := Load(t.Context(), m, Output{Program: code, Digest: Digest(code)})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Go(func() {
			for j := range 5 {
				private := json.RawMessage(fmt.Sprintf(`{"room":%d,"seat":%d}`, i, j))
				got, e := rt.Module.View(gameapi.Match{Data: private}, j-1)
				if e != nil || !bytes.Equal(got.(json.RawMessage), private) {
					t.Errorf("unexpected guest output: %v %v", got, e)
				}
			}
		})
	}
	wg.Wait()
}
