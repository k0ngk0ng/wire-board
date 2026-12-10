package dota

import (
	"encoding/base64"
	"encoding/binary"
	"errors"
)

var operationCodes = map[string]byte{"pick": 1, "move": 2, "stop": 3, "attack": 5, "learn": 6, "buy": 7, "use": 8, "cast": 9, "groundCast": 10, "attackMove": 11, "hold": 12, "restart": 13, "sell": 14, "patrol": 15, "pickup": 16, "useTarget": 17, "usePoint": 18}

func packOperations(operations []Operation) (string, error) {
	data := make([]byte, 0, len(operations)*20)
	for _, op := range operations {
		code, ok := operationCodes[op.Type]
		if !ok {
			return "", errors.New("unknown DotA operation")
		}
		length := 12
		switch op.Type {
		case "move", "groundCast", "attackMove", "patrol", "usePoint":
			length = 20
		case "attack", "cast", "buy", "pickup", "useTarget":
			length = 16
		}
		start := len(data)
		data = append(data, make([]byte, length)...)
		part := data[start:]
		part[0], part[1] = code, byte(op.Actor)
		binary.LittleEndian.PutUint16(part[2:], uint16(op.Arg))
		binary.LittleEndian.PutUint32(part[4:], uint32(op.Sequence))
		binary.LittleEndian.PutUint32(part[8:], uint32(op.Frame))
		if length == 16 {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.Target))
		}
		if length == 20 {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.X))
			binary.LittleEndian.PutUint32(part[16:], uint32(op.Y))
		}
	}
	return base64.StdEncoding.EncodeToString(data), nil
}
