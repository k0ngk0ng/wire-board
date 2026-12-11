package dota

import (
	"encoding/base64"
	"encoding/binary"
	"testing"
)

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
