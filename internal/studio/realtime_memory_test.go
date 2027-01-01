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
}

func TestRealtimeReusableMemoryCannotReturnAfterRuntimeClose(t *testing.T) {
	r := &Runtime{box: wazero.NewRuntime(t.Context())}
	active := r.takeMemory()
	data := active.Allocate(1, 16384).Reallocate(16384)
	data[0] = 31
	r.Close()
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
