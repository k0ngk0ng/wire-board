package runemaster

import (
	"encoding/json"
	"errors"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func possiblePairs() []pair {
	pairs := []pair{}
	for a := 0; a < columns*rows; a++ {
		for _, offset := range []int{1, columns - 1, columns, columns + 1} {
			b := a + offset
			if adjacent(a, b) {
				pairs = append(pairs, pair{a: a, b: b})
			}
		}
	}
	return pairs
}

func matchValue(board []Stone) int {
	lines := matches(board)
	if len(lines) == 0 {
		return 0
	}
	value := lineScore(board, lines, 1) * 10
	for _, index := range uniqueMatches(lines) {
		if board[index].Spirit {
			value += 300
		}
	}
	return value
}

func bestSwap(board []Stone, event Event) pair {
	copyBoard := append([]Stone(nil), board...)
	pairs := possiblePairs()
	best := pair{a: -1, b: -1}
	bestValue := -1
	for _, candidate := range pairs {
		if board[candidate.a].Frozen || board[candidate.b].Frozen {
			continue
		}
		if best.a < 0 {
			best = candidate
		}
		if copyBoard[candidate.a].Color == copyBoard[candidate.b].Color {
			continue
		}
		copyBoard[candidate.a], copyBoard[candidate.b] = copyBoard[candidate.b], copyBoard[candidate.a]
		value := matchValue(copyBoard)
		copyBoard[candidate.a], copyBoard[candidate.b] = copyBoard[candidate.b], copyBoard[candidate.a]
		if value > bestValue {
			bestValue, best = value, candidate
		}
	}
	if bestValue > 0 {
		return best
	}
	for _, candidate := range pairs {
		if board[candidate.a].Frozen || board[candidate.b].Frozen {
			continue
		}
		if copyBoard[candidate.a].Color == copyBoard[candidate.b].Color {
			continue
		}
		copyBoard[candidate.a], copyBoard[candidate.b] = copyBoard[candidate.b], copyBoard[candidate.a]
		for _, second := range pairs {
			if board[second.a].Frozen || board[second.b].Frozen {
				continue
			}
			if second == candidate {
				continue
			}
			copyBoard[second.a], copyBoard[second.b] = copyBoard[second.b], copyBoard[second.a]
			value := matchValue(copyBoard)
			copyBoard[second.a], copyBoard[second.b] = copyBoard[second.b], copyBoard[second.a]
			if candidate.a == event.A && candidate.b == event.B {
				value--
			}
			if value > bestValue {
				bestValue, best = value, candidate
			}
		}
		copyBoard[candidate.a], copyBoard[candidate.b] = copyBoard[candidate.b], copyBoard[candidate.a]
	}
	return best
}

func botAction(context gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
	if context.Actor != 0 || context.Players != 1 {
		return nil, errors.New("无效电脑席位")
	}
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	if state.Phase == "retry" {
		return json.Marshal(Action{Type: "retry", Session: state.Session, Revision: state.Revision})
	}
	if state.Phase != "playing" {
		return nil, nil
	}
	choice := bestSwap(state.Board, state.Event)
	return json.Marshal(Action{Type: "swap", Session: state.Session, Revision: state.Revision, A: &choice.a, B: &choice.b})
}
