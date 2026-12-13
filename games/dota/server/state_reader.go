package dota

import (
	"bytes"
	"encoding/json"
	"hash/maphash"
	"sync/atomic"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type roomRead struct {
	data  []byte
	value state
}

var readSeed = maphash.MakeSeed()
var roomReads [8]atomic.Pointer[roomRead]

const readLimit = 1 << 20

func readCell(data []byte) *atomic.Pointer[roomRead] {
	return &roomReads[maphash.Bytes(readSeed, data)%uint64(len(roomReads))]
}

func rememberState(match gameapi.Match, s state) {
	if len(match.Data) <= readLimit && len(s.Data.State) != 0 && bytes.Contains(match.Data, s.Data.State) {
		readCell(match.Data).Store(&roomRead{data: bytes.Clone(match.Data), value: s})
	}
}

func (data ruleResult) withQueue(args map[string]any) json.RawMessage {
	if data.queueBase == nil {
		return data.State
	}
	args["pending"] = data.queueBase.Pending
	args["sequences"] = data.Sequences
	return data.queueBase.snapshot
}

func readState(match gameapi.Match) (state, error) {
	if len(match.Data) > readLimit {
		return decode(match)
	}
	cell := readCell(match.Data)
	if cached := cell.Load(); cached != nil && bytes.Equal(cached.data, match.Data) {
		return cached.value, nil
	}
	value, err := decode(match)
	if err == nil {
		cell.Store(&roomRead{data: bytes.Clone(match.Data), value: value})
	}
	return value, err
}
