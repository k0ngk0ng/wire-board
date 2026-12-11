package dota

import (
	"encoding/base64"
	"encoding/binary"
	"errors"
)

var operationCodes = map[string]byte{"pick": 1, "move": 2, "stop": 3, "attack": 5, "learn": 6, "buy": 7, "use": 8, "cast": 9, "groundCast": 10, "attackMove": 11, "hold": 12, "restart": 13, "sell": 14, "patrol": 15, "pickup": 16, "useTarget": 17, "usePoint": 18, "unitMove": 19, "unitAttack": 20, "unitStop": 21, "unitHold": 22, "autocastOn": 23, "autocastOff": 24, "abilityOrder": 25}
var queuedOperationCodes = map[string]bool{"move": true, "attack": true, "stop": true, "hold": true, "patrol": true, "attackMove": true, "pickup": true, "cast": true, "groundCast": true, "use": true, "useTarget": true, "usePoint": true, "unitMove": true, "unitAttack": true, "unitStop": true, "unitHold": true, "abilityOrder": true}

type queueFlag bool

func (value *queueFlag) UnmarshalJSON(data []byte) error {
	switch string(data) {
	case "true":
		*value = true
	case "false":
		*value = false
	default:
		return errors.New("invalid DotA queue flag")
	}
	return nil
}

func packOperations(operations []Operation) (string, error) {
	data := make([]byte, 0, len(operations)*20)
	for _, op := range operations {
		code, ok := operationCodes[op.Type]
		if !ok {
			return "", errors.New("unknown DotA operation")
		}
		if bool(op.Queue) && !queuedOperationCodes[op.Type] {
			return "", errors.New("invalid queued DotA operation")
		}
		owned := code >= 19 && code <= 22
		if owned && (op.Unit < 1 || op.Unit > 0xffffffff) || op.Type == "unitMove" && (op.X < -8192 || op.X > 8191 || op.Y < -8192 || op.Y > 8191) || op.Type == "unitAttack" && (op.Target < 0 || op.Target > 0xffffffff) {
			return "", errors.New("invalid owned DotA unit operation")
		}
		length := 12
		switch op.Type {
		case "move", "groundCast", "attackMove", "patrol", "usePoint", "unitMove", "unitAttack":
			length = 20
		case "attack", "cast", "buy", "pickup", "useTarget", "unitStop", "unitHold":
			length = 16
		}
		start := len(data)
		data = append(data, make([]byte, length)...)
		part := data[start:]
		part[0], part[1] = code, byte(op.Actor)
		if op.Queue {
			part[0] |= 0x80
		}
		binary.LittleEndian.PutUint16(part[2:], uint16(op.Arg))
		binary.LittleEndian.PutUint32(part[4:], uint32(op.Sequence))
		binary.LittleEndian.PutUint32(part[8:], uint32(op.Frame))
		if owned {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.Unit))
			if op.Type == "unitMove" {
				binary.LittleEndian.PutUint16(part[16:], uint16(int16(op.X)))
				binary.LittleEndian.PutUint16(part[18:], uint16(int16(op.Y)))
			}
			if op.Type == "unitAttack" {
				binary.LittleEndian.PutUint32(part[16:], uint32(op.Target))
			}
			continue
		}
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
