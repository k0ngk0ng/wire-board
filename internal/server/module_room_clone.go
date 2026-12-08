package server

import "encoding/json"

func cloneBotRoom(room *Room) (*Room, error) {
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
