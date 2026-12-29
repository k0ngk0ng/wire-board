package gameapi

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestPlayerSlotsContract(t *testing.T) {
	for _, n := range []int{7, 8, 9} {
		slots := map[string]int{}
		for i := range n {
			slots[fmt.Sprintf("save_%d", i)] = 1
		}
		if (ValidatePlayerSlots(slots) == nil) != (n <= 8) {
			t.Fatal("slot count", n)
		}
	}
	for _, slot := range []string{"", "a/b", "_a", "0", "../profile", "A", "a-b", strings.Repeat("a", 33)} {
		if ValidatePlayerSlots(map[string]int{slot: 1}) == nil {
			t.Fatal("accepted invalid slot", slot)
		}
	}
	for _, slot := range []string{"a", "save_1", strings.Repeat("a", 31), strings.Repeat("a", 32)} {
		for _, schema := range []int{-1, 0, 1, 2, 65534, 65535, 65536} {
			if (ValidatePlayerSlots(map[string]int{slot: schema}) == nil) != (schema > 0 && schema <= 65535) {
				t.Fatal("invalid schema boundary", slot, schema)
			}
		}
	}
	slots := map[string]int{"profile": 2}
	good := PlayerWrite{Seat: 0, Slot: "profile", Data: json.RawMessage(`{"wins":2}`)}
	for _, writes := range [][]PlayerWrite{
		{good, good}, {{Seat: -1, Slot: "profile", Delete: true}}, {{Seat: 2, Slot: "profile", Delete: true}},
		{{Slot: "other", Data: good.Data}}, {{Slot: "profile"}}, {{Slot: "profile", Delete: true, Data: good.Data}},
		{{Slot: "profile", Data: json.RawMessage("null")}}, {{Slot: "profile", Data: json.RawMessage("{")}},
		{{Slot: "profile", Data: json.RawMessage{'"', 255, '"'}}},
	} {
		if ValidatePlayerWrites(slots, writes, 2) == nil {
			t.Fatalf("accepted invalid writes %v", writes)
		}
	}
	if ValidatePlayerWrites(nil, []PlayerWrite{good}, 2) == nil {
		t.Fatal("write without capability")
	}
	for _, n := range []int{16383, 16384, 16385} {
		w := good
		w.Data = json.RawMessage(`"` + strings.Repeat("x", n-2) + `"`)
		if (ValidatePlayerWrites(slots, []PlayerWrite{w}, 2) == nil) != (n <= 16384) {
			t.Fatal("slot data boundary", n)
		}
	}
	var data PlayerData
	var profile struct{ Wins int }
	if schema, err := data.Load(0, "profile", &profile); err != nil || schema != 0 {
		t.Fatal("first run", schema, err)
	}
	m := Match{}
	if err := m.SavePlayerData(0, "profile", map[string]int{"wins": 2}); err != nil {
		t.Fatal(err)
	}
	if err := m.SavePlayerData(1, "profile", make(chan int)); err == nil || len(m.PlayerWrites) != 1 {
		t.Fatal("invalid serialization left a write")
	}
	data, err := data.Apply(slots, m.PlayerWrites, 2)
	if err != nil {
		t.Fatal(err)
	}
	if schema, err := data.Load(0, "profile", &profile); err != nil || schema != 2 || profile.Wins != 2 {
		t.Fatal("round trip", schema, profile, err)
	}
	if _, err := data.Load(0, "profile", new(int)); err == nil {
		t.Fatal("wrong data format treated as missing")
	}
	m = Match{}
	m.DeletePlayerData(0, "profile")
	next, err := data.Apply(slots, m.PlayerWrites, 2)
	if err != nil || len(next[0]) != 0 || len(data[0]) != 1 {
		t.Fatal("delete changed prior preview", err)
	}
}
