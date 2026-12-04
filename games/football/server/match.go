package football

import (
	"encoding/json"
	"fmt"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func envelope(state *matchState, computer bool) (gameapi.Match, error) {
	raw, err := json.Marshal(state)
	if err != nil {
		return gameapi.Match{}, err
	}
	checkpoint := fmt.Sprintf("%s:%d:%d-%d", state.World.Phase, state.World.Half, state.World.Score[0], state.World.Score[1])
	match := gameapi.Match{
		Schema:             1,
		Data:               raw,
		Actors:             []int{},
		TimeoutActors:      []int{},
		Attention:          []int{},
		Log:                []string{},
		HasComputerPlayers: computer,
		CheckpointKey:      checkpoint,
	}
	if !state.World.Finished {
		effFPS := int64(engine.EffectiveFPS(state.World.Options))
		stepFrames := int64(2)
		if effFPS < 45 {
			stepFrames = 1
		}
		match.Actors = []int{0, 1}
		match.SystemDeadline = state.BaseAt + ((state.World.Frame+stepFrames)*1000+effFPS-1)/effFPS
		return match, nil
	}
	result := &gameapi.Result{
		Ranks:   []int{1, 1},
		Winners: []int{},
		Scores:  []int{state.World.Score[0], state.World.Score[1]},
	}
	if state.World.Score[0] > state.World.Score[1] {
		result.Ranks = []int{1, 2}
		result.Winners = []int{0}
	} else if state.World.Score[1] > state.World.Score[0] {
		result.Ranks = []int{2, 1}
		result.Winners = []int{1}
	} else if state.World.Shootout != nil && state.World.Shootout.Goals[0] != state.World.Shootout.Goals[1] {
		if state.World.Shootout.Goals[0] > state.World.Shootout.Goals[1] {
			result.Ranks = []int{1, 2}
			result.Winners = []int{0}
		} else {
			result.Ranks = []int{2, 1}
			result.Winners = []int{1}
		}
	} else {
		result.Draw = true
	}
	details := map[string]any{
		"format":       state.World.Options.Format,
		"matchSeconds": state.World.Options.MatchSeconds,
		"gameSpeed":    state.World.Options.GameSpeed,
		"stadium":      state.World.Options.Stadium,
		"overtime":     state.World.Options.Overtime,
		"score":        state.World.Score,
		"stats":        state.World.Stats,
		"half":         state.World.Half,
	}
	if state.World.Shootout != nil {
		details["shootout"] = state.World.Shootout
	}
	if state.World.ForfeitSide == 1 || state.World.ForfeitSide == 2 {
		details["forfeitSide"] = state.World.ForfeitSide - 1
	}
	result.Details, _ = json.Marshal(details)
	match.Result = result
	match.CheckpointKey = "finished"
	return match, nil
}
