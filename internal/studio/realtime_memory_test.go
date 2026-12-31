package studio

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sync"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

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
