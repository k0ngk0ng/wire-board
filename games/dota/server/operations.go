package dota

import (
	"encoding/base64"
	"encoding/binary"
	"errors"
)

var operationCodes = map[string]byte{"pick": 1, "move": 2, "stop": 3, "attack": 5, "learn": 6, "buy": 7, "use": 8, "cast": 9, "groundCast": 10, "attackMove": 11, "hold": 12, "restart": 13, "sell": 14, "patrol": 15, "pickup": 16, "useTarget": 17, "usePoint": 18, "unitMove": 19, "unitAttack": 20, "unitStop": 21, "unitHold": 22, "autocastOn": 23, "autocastOff": 24, "abilityOrder": 25, "unitAbilityOrder": 26, "unitAbilityTarget": 27, "unitAbilityPoint": 28, "unitPickup": 29, "buyback": 30, "fortify": 31}
var queuedOperationCodes = map[string]bool{"move": true, "attack": true, "stop": true, "hold": true, "patrol": true, "attackMove": true, "pickup": true, "cast": true, "groundCast": true, "use": true, "useTarget": true, "usePoint": true, "unitMove": true, "unitAttack": true, "unitStop": true, "unitHold": true, "abilityOrder": true, "unitAbilityOrder": true, "unitAbilityTarget": true, "unitAbilityPoint": true, "unitPickup": true}

type queueFlag bool

type operationPayload struct {
	unit   bool
	point  bool
	target bool
	length int
}

func payloadFor(command string) operationPayload {
	switch command {
	case "unitMove", "unitAbilityPoint":
		return operationPayload{unit: true, point: true, length: 20}
	case "unitAttack", "unitAbilityTarget", "unitPickup":
		return operationPayload{unit: true, target: true, length: 20}
	case "unitStop", "unitHold", "unitAbilityOrder":
		return operationPayload{unit: true, length: 16}
	case "move", "groundCast", "attackMove", "patrol", "usePoint":
		return operationPayload{point: true, length: 20}
	case "attack", "cast", "buy", "pickup", "useTarget":
		return operationPayload{target: true, length: 16}
	default:
		return operationPayload{length: 12}
	}
}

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
		if (op.Type == "buyback" || op.Type == "fortify") && op.Arg != 0 {
			return "", errors.New("invalid DotA circle command")
		}
		payload := payloadFor(op.Type)
		if (op.Type == "unitAbilityOrder" || op.Type == "unitAbilityTarget" || op.Type == "unitAbilityPoint") && (op.Arg < 0 || op.Arg > 65535) {
			return "", errors.New("invalid summon ability order")
		}
		if payload.unit && (op.Unit < 1 || op.Unit > 0xffffffff ||
			payload.point && (op.X < -8192 || op.X > 8191 || op.Y < -8192 || op.Y > 8191) ||
			payload.target && (op.Target < 0 || op.Target > 0xffffffff || op.Target == 0 && op.Type != "unitAttack")) {
			return "", errors.New("invalid owned DotA unit operation")
		}
		start := len(data)
		data = append(data, make([]byte, payload.length)...)
		part := data[start:]
		part[0], part[1] = code, byte(op.Actor)
		if op.Queue {
			part[0] |= 0x80
		}
		binary.LittleEndian.PutUint16(part[2:], uint16(op.Arg))
		binary.LittleEndian.PutUint32(part[4:], uint32(op.Sequence))
		binary.LittleEndian.PutUint32(part[8:], uint32(op.Frame))
		if payload.unit {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.Unit))
			if payload.point {
				binary.LittleEndian.PutUint16(part[16:], uint16(int16(op.X)))
				binary.LittleEndian.PutUint16(part[18:], uint16(int16(op.Y)))
			}
			if payload.target {
				binary.LittleEndian.PutUint32(part[16:], uint32(op.Target))
			}
			continue
		}
		if payload.target {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.Target))
		}
		if payload.point {
			binary.LittleEndian.PutUint32(part[12:], uint32(op.X))
			binary.LittleEndian.PutUint32(part[16:], uint32(op.Y))
		}
	}
	return base64.StdEncoding.EncodeToString(data), nil
}
