package dota

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"testing"
)

func TestOriginalCircleCommands(t *testing.T) {
	for command, code := range map[string]byte{"buyback": 30, "fortify": 31} {
		order := Operation{Type: command, Actor: 9, Sequence: 123, Frame: 456}
		encoded, err := packOperations([]Operation{order})
		if err != nil {
			t.Fatal(err)
		}
		raw, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(raw) != 12 || raw[0] != code || raw[1] != 9 || binary.LittleEndian.Uint32(raw[4:]) != 123 || binary.LittleEndian.Uint32(raw[8:]) != 456 {
			t.Fatal(command, raw, err)
		}
		for _, bad := range []Operation{{Type: command, Queue: true}, {Type: command, Arg: 1}, {Type: "mode"}} {
			if _, err = packOperations([]Operation{bad}); err == nil {
				t.Fatal("illegal configuration or queued order", bad)
			}
		}
	}
}

func TestSummonedTargetAndPointWire(t *testing.T) {
	ops := []Operation{
		{Type: "unitAbilityOrder", Unit: 0xffffffff, Arg: 65535},
		{Type: "unitAbilityTarget", Unit: 0xffffffff, Arg: 65535, Target: 0xffffffff},
		{Type: "unitAbilityPoint", Unit: 0xffffffff, Arg: 1, X: -8192, Y: 8191},
		{Type: "unitPickup", Unit: 0xffffffff, Target: 1},
	}
	for i := range ops {
		ops[i].Actor, ops[i].Frame, ops[i].Sequence, ops[i].Queue = 9, 500, i+1, true
	}
	encoded, err := packOperations(ops)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || hex.EncodeToString(raw) != "9a09ffff01000000f4010000ffffffff9b09ffff02000000f4010000ffffffffffffffff9c09010003000000f4010000ffffffff00e0ff1f9d09000004000000f4010000ffffffff01000000" {
		t.Fatal("summon stream differs from web replay", raw, err)
	}
	for _, op := range []Operation{
		{Type: "unitAbilityTarget", Unit: 1, Target: 0},
		{Type: "unitAbilityTarget", Unit: 1, Target: 0x100000000},
		{Type: "unitAbilityTarget", Unit: 1, Target: 1, Arg: -1},
		{Type: "unitAbilityPoint", Unit: 1, Arg: 65536},
		{Type: "unitAbilityPoint", Unit: 1, X: -8193},
		{Type: "unitAbilityPoint", Unit: 1, Y: 8192},
		{Type: "unitPickup", Unit: 1, Target: -1},
		{Type: "unitPickup", Unit: 0, Target: 1},
	} {
		if _, err = packOperations([]Operation{op}); err == nil {
			t.Fatal("invalid summon payload accepted", op)
		}
	}
}

func TestSummonedAbilityOrderWire(t *testing.T) {
	for _, queue := range []queueFlag{false, true} {
		op := Operation{Type: "unitAbilityOrder", Unit: 0xffffffff, Actor: 9, Arg: 65535, Frame: 7, Sequence: 5, Queue: queue}
		encoded, err := packOperations([]Operation{op})
		if err != nil {
			t.Fatal(err)
		}
		buf, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(buf) != 16 || buf[0]&127 != 26 || (buf[0]&128 != 0) != bool(queue) || buf[1] != 9 || binary.LittleEndian.Uint16(buf[2:]) != 65535 || binary.LittleEndian.Uint32(buf[12:]) != 0xffffffff {
			t.Fatal("summon ability bytes differ", buf, err)
		}
	}
	for _, op := range []Operation{{Type: "unitAbilityOrder"}, {Type: "unitAbilityOrder", Unit: 0x100000000}, {Type: "unitAbilityOrder", Unit: 1, Arg: -1}, {Type: "unitAbilityOrder", Unit: 1, Arg: 65536}} {
		if _, err := packOperations([]Operation{op}); err == nil {
			t.Fatal("invalid summon order", op)
		}
	}
}

func TestStreamOperationEncoding(t *testing.T) {
	ops := []Operation{{Type: "move", Actor: 1, Sequence: 1, Frame: 12, X: -8192, Y: 8191}, {Type: "cast", Actor: 0, Arg: 3, Sequence: 11, Frame: 20, Target: 1000}, {Type: "stop", Actor: 1, Sequence: 2, Frame: 21}}
	encoded, err := packOperations(ops)
	if err != nil {
		t.Fatal(err)
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) != 48 {
		t.Fatal("operation size", len(data), err)
	}
	if data[0] != 2 || data[1] != 1 || int32(binary.LittleEndian.Uint32(data[12:])) != -8192 || int32(binary.LittleEndian.Uint32(data[16:])) != 8191 || data[20] != 9 || data[36] != 3 {
		t.Fatal("operation binary protocol differs")
	}
	if _, err := packOperations([]Operation{{Type: "invalid"}}); err == nil {
		t.Fatal("unknown operation accepted")
	}
}

func TestQueuedOperationStream(t *testing.T) {
	var ops []Operation
	if err := json.Unmarshal([]byte(`[{"type":"move","actor":9,"sequence":1,"frame":12,"arg":65535,"x":-8192,"y":8191,"queue":true},{"type":"cast","actor":9,"sequence":2,"frame":13,"target":4294967295,"queue":true},{"type":"stop","actor":9,"sequence":3,"frame":14},{"type":"unitAttack","actor":9,"sequence":4,"frame":15,"unit":4294967295,"target":4275878552,"queue":true}]`), &ops); err != nil {
		t.Fatal(err)
	}
	encoded, err := packOperations(ops)
	if err != nil {
		t.Fatal(err)
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) != 68 {
		t.Fatal("queued operation sizes", len(data), err)
	}
	if data[0] != 0x82 || data[20] != 0x89 || data[36] != 3 || data[48] != 0x94 || binary.LittleEndian.Uint16(data[2:]) != 65535 || binary.LittleEndian.Uint32(data[60:]) != 4294967295 || binary.LittleEndian.Uint32(data[64:]) != 4275878552 {
		t.Fatal("queued flag or compact payload lost")
	}
	raw, err := json.Marshal(ops)
	if err != nil {
		t.Fatal(err)
	}
	var stored []map[string]any
	if err = json.Unmarshal(raw, &stored); err != nil || stored[0]["queue"] != true || stored[1]["queue"] != true || stored[3]["queue"] != true {
		t.Fatal("queued flag not retained in authority operations", err)
	}
}

func TestQueuedOperationConfigurationReject(t *testing.T) {
	for _, kind := range []string{"pick", "learn", "buy", "sell", "restart", "autocastOn", "autocastOff"} {
		raw, err := json.Marshal(map[string]any{"type": kind, "queue": true})
		if err != nil {
			t.Fatal(err)
		}
		var op Operation
		if err = json.Unmarshal(raw, &op); err != nil {
			t.Fatal(err)
		}
		if _, err = packOperations([]Operation{op}); err == nil {
			t.Fatal("configuration operation accepted queued flag", kind)
		}
	}
	for _, raw := range []string{`{"type":"move","queue":"true"}`, `{"type":"move","queue":1}`} {
		var op Operation
		if err := json.Unmarshal([]byte(raw), &op); err == nil {
			t.Fatal("malformed queue flag accepted", raw)
		}
	}
}

func TestOwnedUnitStreamOperationEncoding(t *testing.T) {
	ops := []Operation{{Type: "unitMove", Actor: 1, Unit: 0xffffffff, Sequence: 5, Frame: 50, X: -8192, Y: 8191}, {Type: "unitAttack", Actor: 0, Unit: 0x87654321, Target: 0xffffffff, Sequence: 6, Frame: 51}, {Type: "unitStop", Unit: 0xffffffff, Sequence: 7, Frame: 52}, {Type: "unitHold", Unit: 0x87654321, Sequence: 8, Frame: 53}}
	encoded, err := packOperations(ops)
	if err != nil {
		t.Fatal(err)
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) != 72 {
		t.Fatal("owned unit operation size", len(data), err)
	}
	if data[0] != 19 || data[20] != 20 || data[40] != 21 || data[56] != 22 || binary.LittleEndian.Uint32(data[12:]) != 0xffffffff || int16(binary.LittleEndian.Uint16(data[16:])) != -8192 || int16(binary.LittleEndian.Uint16(data[18:])) != 8191 || binary.LittleEndian.Uint32(data[32:]) != 0x87654321 || binary.LittleEndian.Uint32(data[36:]) != 0xffffffff || binary.LittleEndian.Uint32(data[52:]) != 0xffffffff || binary.LittleEndian.Uint32(data[68:]) != 0x87654321 {
		t.Fatal("owned unit binary protocol differs")
	}
	for _, op := range []Operation{{Type: "unitMove", Unit: 1, X: -8193}, {Type: "unitMove", Unit: 1, Y: 8192}, {Type: "unitAttack", Unit: -1}, {Type: "unitStop", Unit: 0}, {Type: "unitHold", Unit: 0x100000000}} {
		if _, err := packOperations([]Operation{op}); err == nil {
			t.Fatal("invalid owned unit operation accepted", op)
		}
	}
}

func TestAbilityConfigurationStreamOperationEncoding(t *testing.T) {
	ops := []Operation{{Type: "autocastOn", Actor: 9, Arg: 2, Sequence: 0xffffffff, Frame: 123}, {Type: "autocastOff", Actor: 4, Arg: 0, Sequence: 9, Frame: 124}, {Type: "abilityOrder", Actor: 0, Arg: 5, Sequence: 10, Frame: 125}}
	encoded, err := packOperations(ops)
	if err != nil {
		t.Fatal(err)
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) != 36 {
		t.Fatal("ability configuration stream size", len(data), err)
	}
	for i, op := range ops {
		part := data[i*12 : (i+1)*12]
		if part[0] != byte(23+i) || part[1] != byte(op.Actor) || binary.LittleEndian.Uint16(part[2:]) != uint16(op.Arg) || binary.LittleEndian.Uint32(part[4:]) != uint32(op.Sequence) || binary.LittleEndian.Uint32(part[8:]) != uint32(op.Frame) {
			t.Fatal("ability configuration binary protocol differs", op)
		}
	}
}
