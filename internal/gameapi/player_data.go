package gameapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"regexp"
	"unicode/utf8"
)

const MaxPlayerSlots = 8
const MaxPlayerSlotBytes = 16 << 10

var playerSlotName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)

type PlayerRecord struct {
	Schema int             `json:"schema"`
	Data   json.RawMessage `json:"data"`
}

type PlayerData []map[string]PlayerRecord

type PlayerWrite struct {
	Seat   int             `json:"seat"`
	Slot   string          `json:"slot"`
	Data   json.RawMessage `json:"data,omitempty"`
	Delete bool            `json:"delete,omitempty"`
}

func ValidatePlayerSlots(slots map[string]int) error {
	if len(slots) > MaxPlayerSlots {
		return errors.New("每款游戏最多声明 8 个玩家存档槽")
	}
	for name, schema := range slots {
		if !playerSlotName.MatchString(name) || schema < 1 || schema > 65535 {
			return errors.New("存档槽名须以小写字母开头，仅含小写字母、数字或下划线，最长 32 位，格式版本须为 1 至 65535")
		}
	}
	return nil
}

func ValidPlayerData(data json.RawMessage) bool {
	return len(data) <= MaxPlayerSlotBytes && utf8.Valid(data) && json.Valid(data) && !bytes.Equal(bytes.TrimSpace(data), []byte("null"))
}

func ValidatePlayerWrites(slots map[string]int, writes []PlayerWrite, players int) error {
	if len(writes) == 0 {
		return nil
	}
	if len(writes) > players*len(slots) {
		return errors.New("玩家记录写入超出已声明的存档槽")
	}
	type key struct {
		seat int
		slot string
	}
	seen := make(map[key]bool, len(writes))
	for _, w := range writes {
		k := key{w.Seat, w.Slot}
		if w.Seat < 0 || w.Seat >= players || slots[w.Slot] == 0 || seen[k] {
			return errors.New("玩家席位无效、存档槽未声明或同一动作重复写入")
		}
		seen[k] = true
		if w.Delete {
			if len(w.Data) != 0 {
				return errors.New("清除玩家记录时不能指定数据")
			}
		} else if !ValidPlayerData(w.Data) {
			return errors.New("每个存档槽需要非 null 的 JSON，最多 16 KiB")
		}
	}
	return nil
}

func (p PlayerData) Load(seat int, slot string, dst any) (int, error) {
	if seat < 0 || len(p) > 0 && seat >= len(p) || !playerSlotName.MatchString(slot) {
		return 0, errors.New("玩家席位或槽名无效")
	}
	if len(p) == 0 {
		return 0, nil
	}
	record, ok := p[seat][slot]
	if !ok {
		return 0, nil
	}
	return record.Schema, json.Unmarshal(record.Data, dst)
}

func (m *Match) SavePlayerData(seat int, slot string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if !ValidPlayerData(data) {
		return errors.New("每个存档槽需要非 null 的 JSON，最多 16 KiB")
	}
	m.PlayerWrites = append(m.PlayerWrites, PlayerWrite{Seat: seat, Slot: slot, Data: data})
	return nil
}

func (m *Match) DeletePlayerData(seat int, slot string) {
	m.PlayerWrites = append(m.PlayerWrites, PlayerWrite{Seat: seat, Slot: slot, Delete: true})
}

func (p PlayerData) ForStart(slots map[string]int, players int) (PlayerData, error) {
	if len(slots) == 0 {
		return nil, nil
	}
	data := make(PlayerData, players)
	for i := range data {
		data[i] = map[string]PlayerRecord{}
		if i >= len(p) {
			continue
		}
		for name, schema := range slots {
			if record, ok := p[i][name]; ok {
				if record.Schema > schema {
					return nil, errors.New("当前游戏版本无法读取较新的玩家记录")
				}
				data[i][name] = record
			}
		}
	}
	return data, nil
}

func (p PlayerData) Apply(slots map[string]int, writes []PlayerWrite, players int) (PlayerData, error) {
	if err := ValidatePlayerWrites(slots, writes, players); err != nil {
		return nil, err
	}
	if len(writes) == 0 {
		return p, nil
	}
	next := make(PlayerData, max(len(p), players))
	for i := range next {
		if i < len(p) {
			next[i] = maps.Clone(p[i])
		}
		if next[i] == nil {
			next[i] = map[string]PlayerRecord{}
		}
	}
	for _, w := range writes {
		if w.Delete {
			delete(next[w.Seat], w.Slot)
		} else {
			next[w.Seat][w.Slot] = PlayerRecord{Schema: slots[w.Slot], Data: bytes.Clone(w.Data)}
		}
	}
	for _, records := range next {
		if len(records) > MaxPlayerSlots {
			return nil, errors.New("玩家存档槽数量超限")
		}
	}
	return next, nil
}
