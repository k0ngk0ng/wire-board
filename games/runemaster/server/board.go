package runemaster

import (
	"errors"
	"slices"
)

func adjacent(a, b int) bool {
	if a < 0 || a >= columns*rows || b < 0 || b >= columns*rows || a == b {
		return false
	}
	dx := a%columns - b%columns
	dy := a/columns - b/columns
	return dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1
}

func matches(board []Stone) [][]int {
	lines := [][]int{}
	for index, stone := range board {
		if stone.ID < 1 || stone.Color < 0 {
			continue
		}
		for _, direction := range [][2]int{{1, 0}, {0, 1}, {1, 1}, {-1, 1}} {
			x, y := index%columns, index/columns
			previousX, previousY := x-direction[0], y-direction[1]
			if previousX >= 0 && previousX < columns && previousY >= 0 && previousY < rows {
				previous := board[previousY*columns+previousX]
				if previous.ID > 0 && previous.Color == stone.Color {
					continue
				}
			}
			line := []int{}
			for x >= 0 && x < columns && y >= 0 && y < rows {
				current := board[y*columns+x]
				if current.ID < 1 || current.Color != stone.Color {
					break
				}
				line = append(line, y*columns+x)
				x += direction[0]
				y += direction[1]
			}
			if len(line) >= 4 {
				lines = append(lines, line)
			}
		}
	}
	return lines
}

func uniqueMatches(lines [][]int) []int {
	indices := []int{}
	for _, line := range lines {
		for _, index := range line {
			if !slices.Contains(indices, index) {
				indices = append(indices, index)
			}
		}
	}
	slices.Sort(indices)
	return indices
}

func nextRandom(seed *uint64, limit int) int {
	*seed ^= *seed << 13
	*seed ^= *seed >> 7
	*seed ^= *seed << 17
	return int(*seed % uint64(limit))
}

func (state *State) stone() Stone {
	stone := Stone{ID: state.NextID, Color: nextRandom(&state.Seed, colors)}
	state.NextID++
	return stone
}

func (state *State) fillInitial() {
	state.Board = make([]Stone, columns*rows)
	for index := range state.Board {
		state.Board[index] = state.stone()
		for tries := 0; tries < colors && len(matches(state.Board)) > 0; tries++ {
			state.Board[index].Color = (state.Board[index].Color + 1) % colors
		}
	}
}

func (state *State) gravity(matched []int) {
	for column := 0; column < columns; column++ {
		writeRow := rows - 1
		for row := rows - 1; row >= 0; row-- {
			index := row*columns + column
			if !slices.Contains(matched, index) {
				state.Board[writeRow*columns+column] = state.Board[index]
				writeRow--
			}
		}
		for writeRow >= 0 {
			state.Board[writeRow*columns+column] = state.stone()
			writeRow--
		}
	}
}

func saturatedAdd(a, b int) int {
	if a >= maxScore-b {
		return maxScore
	}
	return a + b
}

func colorCounts(board []Stone, lines [][]int) ([colors]int, [colors]int) {
	effectivePoints, counts := [colors]int{}, [colors]int{}
	for _, line := range lines {
		color := board[line[0]].Color
		effectivePoints[color] += len(line) - 2
		counts[color]++
	}
	return effectivePoints, counts
}

func lineScore(board []Stone, lines [][]int, combo int) int {
	effectivePoints, _ := colorCounts(board, lines)
	score := 0
	for _, points := range effectivePoints {
		if points < 2 {
			continue
		}
		colorScore := matchScore
		if points < 6 {
			colorScore <<= points - 2
		} else {
			colorScore = 800 * (points - 4)
		}
		score = saturatedAdd(score, colorScore)
	}
	if score > maxScore/combo {
		return maxScore
	}
	return score * combo
}

func (state *State) settle() error {
	totalLines := 0
	for combo := 1; combo <= maxCascades; combo++ {
		lines := matches(state.Board)
		if len(lines) == 0 {
			state.iceStorm()
			state.advanceSpirits(totalLines)
			return nil
		}
		totalLines += len(lines)
		indices := uniqueMatches(lines)
		_, counts := colorCounts(state.Board, lines)
		groups := 1
		for _, count := range counts {
			groups = max(groups, count)
		}
		spirit := 0
		for _, index := range indices {
			if state.Board[index].Spirit {
				spirit += spiritStoneGain * max(1, counts[state.Board[index].Color])
			}
		}
		score := lineScore(state.Board, lines, combo)
		state.Event.Frames = append(state.Event.Frames, Frame{
			Board: append([]Stone(nil), state.Board...), Matched: indices,
			Groups: groups, Combo: combo, ScoreDelta: score, SpiritDelta: spirit,
		})
		state.Score = saturatedAdd(state.Score, score)
		state.Spirit = min(1000000, state.Spirit+spirit)
		state.MaxCombo = max(state.MaxCombo, combo)
		state.gravity(indices)
	}
	if len(matches(state.Board)) > 0 {
		return errors.New("连锁超出安全上限")
	}
	state.iceStorm()
	state.advanceSpirits(totalLines)
	return nil
}

func (state *State) advanceSpirits(count int) {
	for index := range state.Board {
		stone := &state.Board[index]
		if stone.Spirit {
			stone.SpiritLife = max(0, stone.SpiritLife-1)
			if stone.SpiritLife == 0 {
				stone.Spirit = false
			}
		}
	}
	for mark := 0; mark < count; mark++ {
		index := -1
		for attempt := 0; attempt < 10; attempt++ {
			candidate := nextRandom(&state.Seed, len(state.Board))
			if !state.Board[candidate].Spirit && !state.Board[candidate].Frozen {
				index = candidate
				break
			}
		}
		if index < 0 {
			for candidate, stone := range state.Board {
				if !stone.Spirit && !stone.Frozen {
					index = candidate
					break
				}
			}
		}
		if index < 0 {
			return
		}
		state.Board[index].Spirit = true
		state.Board[index].SpiritLife = 5
	}
}

func (state *State) iceStorm() {
	if state.Moves == stormStart {
		state.Event.Storm = true
	}
	if state.Moves <= stormStart+state.StormOffset {
		return
	}
	state.StormOffset += 5
	if state.StormCount == 1 && state.StormOffset >= 50 {
		state.StormCount = 2
	}
	state.Event.Storm = true
	for count := 0; count < state.StormCount; count++ {
		index := -1
		for attempt := 0; attempt < 10; attempt++ {
			candidate := nextRandom(&state.Seed, len(state.Board))
			if !state.Board[candidate].Frozen {
				index = candidate
				break
			}
		}
		if index < 0 {
			for candidate, stone := range state.Board {
				if !stone.Frozen {
					index = candidate
					break
				}
			}
		}
		if index < 0 {
			return
		}
		state.Board[index].Frozen = true
		state.Board[index].Spirit = false
		state.Board[index].SpiritLife = 0
		state.Event.Frozen = append(state.Event.Frozen, index)
	}
}

func hasSwappable(board []Stone) bool {
	for _, pair := range possiblePairs() {
		if !board[pair.a].Frozen && !board[pair.b].Frozen {
			return true
		}
	}
	return false
}
