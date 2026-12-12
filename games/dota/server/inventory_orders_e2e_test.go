package dota

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func inventoryWireOutput(t *testing.T) string {
	t.Helper()
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "inventory-wire")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	return output
}

func verifyInventoryStream(t *testing.T, stream string, operations []Operation) []byte {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(stream)
	if err != nil {
		t.Fatal(err)
	}
	input, err := json.Marshal(map[string]any{"stream": stream, "operations": operations})
	if err != nil {
		t.Fatal(err)
	}
	node := exec.Command("node", "../tests/inventory_wire_e2e.mjs", "--go")
	node.Stdin = bytes.NewReader(input)
	output, err := node.CombinedOutput()
	if err != nil {
		t.Fatalf("web decoder rejected platform stream: %s %v", output, err)
	}
	var check struct {
		Passed  bool
		Decoded int
		Bytes   int
	}
	if err = json.Unmarshal(output, &check); err != nil || !check.Passed || check.Decoded != len(operations) || check.Bytes != len(raw) {
		t.Fatalf("web encoder did not reproduce platform stream: %s %v", output, err)
	}
	return raw
}

func TestInventoryWire(t *testing.T) {
	output := inventoryWireOutput(t)
	orders := []Operation{
		{Type: "unitSwapItem", Arg: 65},
		{Type: "unitDropItem", Arg: 65512, X: -8192, Y: 8191, Queue: true},
		{Type: "unitGiveItem", Arg: 72, Target: 0xffffffff, Queue: true},
		{Type: "unitSellItem", Arg: 1696, Target: 20005, Queue: true},
	}
	for i := range orders {
		orders[i].Actor, orders[i].Sequence, orders[i].Frame, orders[i].Unit = 9, i+1, 0x01020304, 0xffffffff-i
	}
	stream, err := packOperations(orders)
	if err != nil {
		t.Fatal(err)
	}
	raw := verifyInventoryStream(t, stream, orders)
	const expected = "200941000100000004030201ffffffffa109e8ff0200000004030201feffffff00e0ff1fa20948000300000004030201fdffffffffffffffa309a0060400000004030201fcffffff254e0000"
	if hex.EncodeToString(raw) != expected {
		t.Fatalf("unexpected inventory operation stream %x", raw)
	}
	rejections, combinations := 0, 0
	reject := func(order Operation) {
		t.Helper()
		if encoded, e := packOperations([]Operation{orders[0], order}); e == nil || encoded != "" {
			t.Fatal("invalid order returned a usable stream", order, encoded)
		}
		rejections++
	}
	for i, op := range orders {
		swap := i == 0
		op.Queue = false
		encoded, e := packOperations([]Operation{op})
		if e != nil {
			t.Fatal(e)
		}
		part := verifyInventoryStream(t, encoded, []Operation{op})
		if part[0] != byte(32+i) || len(part) != []int{16, 20, 20, 20}[i] {
			t.Fatal("immediate order shape", op.Type, part)
		}
		if swap {
			bad := op
			bad.Queue = true
			reject(bad)
		}
		for _, unit := range []int{-1, 0, 0x100000000} {
			bad := op
			bad.Unit = unit
			reject(bad)
		}
		for _, arg := range []int{-1, 65536} {
			bad := op
			bad.Arg = arg
			reject(bad)
		}
		for _, item := range []int{0, 1, 1023} {
			for source := range 8 {
				for destination := range 8 {
					check := op
					check.Arg = item*64 + source*8 + destination
					valid := item != 0 && source <= 5 && destination <= 5 && (swap && source != destination || !swap && destination == 0)
					if !valid {
						reject(check)
					} else if _, e = packOperations([]Operation{check}); e != nil {
						t.Fatal("valid inventory payload rejected", check, e)
					}
					combinations++
				}
			}
		}
		if op.Type == "unitDropItem" {
			for _, coordinate := range []int{-8193, 8192} {
				bad := op
				bad.X = coordinate
				reject(bad)
				bad = op
				bad.Y = coordinate
				reject(bad)
			}
		}
		if op.Target != 0 {
			for _, target := range []int{-1, 0, 0x100000000} {
				bad := op
				bad.Target = target
				reject(bad)
			}
		}
	}
	deadlineWrite(t, output, "go-wire.json", map[string]any{"passed": true, "bytes": len(raw), "hex": hex.EncodeToString(raw), "operations": orders, "combinations": combinations, "rejected": rejections, "webRoundTrip": true})
}

type inventoryWireUnit struct {
	ID         int
	Key        string
	Gold       int
	X          int
	Y          int
	Inventory  []*struct{ ID string }
	SkillState struct {
		LoneDruid struct{ BearID int }
	}
}

func TestPlatformInventoryOrders(t *testing.T) {
	output := inventoryWireOutput(t)
	module := Module()
	ctx := gameapi.Context{Players: 3, Now: time.UnixMilli(1800000000000), Automated: []bool{false, false, false}}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	frame := tavernUnlockFrame
	step := func(count int) {
		t.Helper()
		frame += count
		match = advanceOpening(t, module, &ctx, match, frame)
	}
	issue := func(actor int, op input) {
		t.Helper()
		match = openingAction(t, module, ctx, match, actor, op, true)
	}
	var denied []string
	reject := func(name string, actor int, fields map[string]any) {
		t.Helper()
		before := deadlineRead(t, module, match)
		sequence := 1
		if actor >= 0 && actor < ctx.Players {
			sequence = before.State.Sequences[actor] + 1
		}
		value := map[string]any{"type": "operation", "actor": 0, "command": "unitSwapItem", "epoch": before.Epoch, "sequence": sequence, "arg": 26*64 + 5, "unit": 1}
		for k, v := range fields {
			value[k] = v
		}
		payload, e := json.Marshal(value)
		if e != nil {
			t.Fatal(e)
		}
		other := ctx
		other.Actor = actor
		next, e := module.Apply(other, match, payload)
		if e == nil || !reflect.DeepEqual(next, match) || !reflect.DeepEqual(before, deadlineRead(t, module, match)) {
			t.Fatal("forbidden input was accepted or changed match", name)
		}
		denied = append(denied, name)
	}
	var world struct {
		Units []inventoryWireUnit
		Drops []struct {
			ID     int
			ItemID string
		}
	}
	read := func() {
		t.Helper()
		snapshot, e := module.SyncSnapshot(match, 0)
		if e != nil {
			t.Fatal(e)
		}
		world.Units, world.Drops = nil, nil
		if e = json.Unmarshal(snapshot.(map[string]any)["state"].(json.RawMessage), &world); e != nil {
			t.Fatal(e)
		}
	}
	unit := func(id int) inventoryWireUnit {
		t.Helper()
		for _, u := range world.Units {
			if u.ID == id && len(u.Inventory) == 6 {
				return u
			}
		}
		t.Fatalf("inventory carrier %d missing at frame %d", id, frame)
		return inventoryWireUnit{}
	}
	const boots = 25
	const itemArg = (boots + 1) * 64
	const merchant = 20005
	checkBoots := func(id, slot int) {
		t.Helper()
		read()
		for index, entry := range unit(id).Inventory {
			if (slot == index) != (entry != nil && entry.ID == "I02O") {
				t.Fatalf("boots missing or duplicated on carrier %d slot %d at frame %d, expected slot %d", id, index, frame, slot)
			}
		}
	}

	for actor, hero := range []int{91, 0, 1} {
		issue(actor, input{Command: "pick", Arg: hero})
	}
	step(2)
	read()
	if unit(1).Key != "loneDruid" {
		t.Fatal("hero selection disagrees with the game catalogue", unit(1).Key)
	}
	reject("empty slot", 0, nil)
	issue(0, input{Command: "buy", Arg: boots, Target: merchant})
	issue(0, input{Command: "learn"})
	step(2)
	checkBoots(1, 0)
	issue(0, input{Command: "cast"})
	step(20)
	read()
	bear := unit(1).SkillState.LoneDruid.BearID
	checkBoots(bear, -1)
	start, err := module.StreamView(match, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	reject("observer", -1, nil)
	reject("allied seat forged owner", 1, nil)
	reject("enemy seat forged owner", 2, nil)
	reject("unowned unit", 0, map[string]any{"unit": 2})
	reject("unknown unit", 0, map[string]any{"unit": 0xffffffff})
	reject("stale epoch", 0, map[string]any{"epoch": "previous"})
	reject("replayed sequence", 0, map[string]any{"sequence": 1})
	reject("wrong item", 0, map[string]any{"arg": itemArg + 64 + 5})
	reject("same slot", 0, map[string]any{"arg": itemArg})
	reject("out of range", 0, map[string]any{"arg": 65536 + itemArg + 5})
	reject("queued swap", 0, map[string]any{"queue": true})
	reject("numeric queue", 0, map[string]any{"queue": 1})
	reject("invalid point", 0, map[string]any{"command": "unitDropItem", "arg": itemArg, "x": 8192})
	reject("unknown merchant", 0, map[string]any{"command": "unitSellItem", "arg": itemArg, "target": 0xffffffff})

	issue(0, input{Command: "unitSwapItem", Unit: 1, Arg: itemArg + 5})
	step(2)
	checkBoots(1, 5)
	issue(0, input{Command: "unitGiveItem", Unit: 1, Arg: itemArg + 5*8, Target: bear, Queue: true})
	step(15)
	checkBoots(1, -1)
	checkBoots(bear, 0)
	reject("allied seat forged bear owner", 1, map[string]any{"unit": bear})
	reject("enemy seat forged bear owner", 2, map[string]any{"unit": bear})
	issue(0, input{Command: "unitSwapItem", Unit: bear, Arg: itemArg + 3})
	step(2)
	checkBoots(bear, 3)
	hero := unit(1)
	issue(0, input{Command: "unitDropItem", Unit: bear, Arg: itemArg + 3*8, X: hero.X/256 + 16, Y: hero.Y / 256, Queue: true})
	step(15)
	checkBoots(bear, -1)
	drop := 0
	for _, item := range world.Drops {
		if item.ItemID == "I02O" {
			if drop != 0 {
				t.Fatal("duplicate ground item")
			}
			drop = item.ID
		}
	}
	if drop == 0 {
		t.Fatal("bear dropped no boots")
	}
	issue(0, input{Command: "pickup", Target: drop})
	step(15)
	checkBoots(1, 0)
	for _, item := range world.Drops {
		if item.ID == drop {
			t.Fatal("picked up boots remained on the ground")
		}
	}
	beforeSale := unit(1).Gold
	issue(0, input{Command: "unitSellItem", Unit: 1, Arg: itemArg, Target: merchant, Queue: true})
	copyMatch, copyContext := deadlineJSON(t, match), ctx
	step(100)
	checkBoots(1, -1)
	afterSale := unit(1).Gold
	if afterSale <= beforeSale {
		t.Fatal("targeted sale did not credit owner", beforeSale, afterSale)
	}
	copyMatch = advanceOpening(t, module, &copyContext, copyMatch, frame)
	checksum := deadlineChecksum(t, module, match)
	if deadlineChecksum(t, module, copyMatch) != checksum {
		t.Fatal("restored sale changed the match")
	}
	update, err := module.StreamView(match, 0, start.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	stream, ok := update.Data.(map[string]any)["operations"].(string)
	if !ok {
		t.Fatal("authority sent no operations")
	}
	current, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	index, ok := operationOffset(current, start.Cursor)
	if !ok {
		t.Fatal("invalid initial cursor")
	}
	orders := current.Operations[index:]
	raw := verifyInventoryStream(t, stream, orders)
	if len(orders) != 6 || len(raw) != 108 || raw[0] != 32 || raw[16] != 162 || raw[36] != 32 || raw[52] != 161 || raw[72] != 16 || raw[88] != 163 {
		t.Fatal("inventory stream dropped an order or queue bit", orders, len(raw))
	}
	idle, err := module.StreamView(match, 0, update.Cursor)
	if err != nil || !idle.Unchanged {
		t.Fatal("repeated stream cursor duplicated orders", err)
	}
	deadlineWrite(t, output, "go-platform.json", map[string]any{"passed": true, "rules": rulesIdentity, "frame": frame, "bear": bear, "operations": orders, "stream": stream, "bytes": len(raw), "denied": denied, "goldBeforeSale": beforeSale, "goldAfterSale": afterSale, "restoredChecksum": checksum, "webRoundTrip": true})
}
