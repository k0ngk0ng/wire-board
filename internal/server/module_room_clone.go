package server

import (
	"encoding/json"
	"slices"
)

func canFastCloneBotRoom(room *Room) bool {
	if room == nil || room.Module == nil {
		return false
	}
	if room.PlayerStorage != nil || room.Loading != nil ||
		room.CatanRiversWorldMap != nil || room.CatanFriendlyRobber != nil ||
		room.CatanHarbors != nil || room.CatanCitiesKnights != nil ||
		room.CatanBaseConfiguration != nil || room.CatanSeafarers != nil ||
		room.CatanTransportSea != nil || room.CatanNewWorldMap != nil {
		return false
	}
	if room.Game != nil && (room.Game.Splendor != nil || room.Game.Rail != nil || room.Game.Catan != nil || room.Game.Carcassonne != nil || room.Game.Sanguosha != nil) {
		return false
	}
	return true
}

func cloneBotRoom(room *Room) (*Room, error) {
	if canFastCloneBotRoom(room) {
		next := *room
		next.playerWrites = nil
		next.SaveVotes = slices.Clone(room.SaveVotes)
		next.ResumeJoined = slices.Clone(room.ResumeJoined)
		next.Options = slices.Clone(room.Options)
		next.Spectators = slices.Clone(room.Spectators)
		next.Chat = slices.Clone(room.Chat)
		next.Seats = slices.Clone(room.Seats)
		if room.Game != nil {
			g := *room.Game
			g.Winners = slices.Clone(g.Winners)
			g.Log = slices.Clone(g.Log)
			next.Game = &g
		}
		match := cloneModuleMatch(*room.Module)
		next.Module = &match
		if room.Checkpoint != nil {
			checkpoint := *room.Checkpoint
			checkpoint.Match = cloneModuleMatch(checkpoint.Match)
			next.Checkpoint = &checkpoint
		}
		return &next, nil
	}
	serialized := room
	if room != nil && (room.Module != nil || room.Checkpoint != nil) {
		metadata := *room
		metadata.Module = nil
		metadata.Checkpoint = nil
		serialized = &metadata
	}
	raw, err := json.Marshal(serialized)
	if err != nil {
		return nil, err
	}
	var next Room
	err = json.Unmarshal(raw, &next)
	if err == nil && room != nil {
		if room.Module != nil {
			match := cloneModuleMatch(*room.Module)
			next.Module = &match
		}
		if room.Checkpoint != nil {
			checkpoint := *room.Checkpoint
			checkpoint.Match = cloneModuleMatch(checkpoint.Match)
			next.Checkpoint = &checkpoint
		}
	}
	return &next, err
}
