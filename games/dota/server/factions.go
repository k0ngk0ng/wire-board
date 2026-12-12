package dota

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func assignFactions(previous options, seats []int, bots []bool, actor, choice int) ([]int, error) {
	if len(seats) != len(bots) || len(seats) > 10 {
		return nil, errors.New("无效的阵营席位")
	}
	factions := make([]int, len(seats))
	counts := [2]int{}
	for i, old := range seats {
		side := -1
		switch {
		case bots[i]:
		case i == actor:
			side = choice
		case old >= 0 && old < len(previous.Factions):
			side = previous.Factions[old]
		case old >= 0 && old < len(previous.PlayerTeams):
			side = previous.PlayerTeams[old]
		}
		factions[i] = side
		if side == -1 {
			continue
		}
		if side < 0 || side > 1 || counts[side] == 5 {
			return nil, errors.New("该阵营已满，请选择另一方")
		}
		counts[side]++
	}
	for _, computer := range []bool{false, true} {
		for i, side := range factions {
			if side != -1 || bots[i] != computer {
				continue
			}
			side = 0
			if counts[0] > counts[1] {
				side = 1
			}
			factions[i] = side
			counts[side]++
		}
	}
	return factions, nil
}

func reconcileFactions(change gameapi.SeatChange, before, after json.RawMessage) (json.RawMessage, error) {
	previous, err := readOptions(before)
	if err != nil {
		return nil, err
	}
	next, err := readOptions(after)
	if err != nil {
		return nil, err
	}
	next.PlayerTeams = nil
	next.Factions, err = assignFactions(previous, change.Previous, change.Bots, -1, -1)
	if err != nil {
		return nil, err
	}
	return json.Marshal(next)
}

func prepareFaction(ctx gameapi.PreparationContext, raw, action json.RawMessage) (json.RawMessage, error) {
	if ctx.Actor < 0 || ctx.Actor >= len(ctx.Bots) || ctx.Bots[ctx.Actor] || len(ctx.Bots) > ctx.Capacity {
		return nil, errors.New("只有已入座的玩家可以选边")
	}
	var request struct {
		Type string `json:"type"`
		Team *int   `json:"team"`
	}
	decoder := json.NewDecoder(bytes.NewReader(action))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || request.Type != "faction" || request.Team == nil || *request.Team < 0 || *request.Team > 1 {
		return nil, errors.New("请选择近卫或天灾")
	}
	current, err := readOptions(raw)
	if err != nil {
		return nil, err
	}
	seats := make([]int, len(ctx.Bots))
	for i := range seats {
		seats[i] = i
	}
	current.Factions, err = assignFactions(current, seats, ctx.Bots, ctx.Actor, *request.Team)
	if err != nil {
		return nil, err
	}
	current.PlayerTeams = nil
	return json.Marshal(current)
}
