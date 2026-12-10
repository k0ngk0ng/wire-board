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
