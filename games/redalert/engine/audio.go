package engine

import (
	"context"
	"errors"
)

type AudioEvent struct {
	Sequence uint32 `json:"sequence"`
	Frame    int    `json:"frame"`
	Kind     int    `json:"kind"`
	Player   int    `json:"player"`
	Name     string `json:"name"`
	X        int    `json:"x"`
	Y        int    `json:"y"`
	Priority int    `json:"priority"`
}

type AudioFeed struct {
	Cursor uint32       `json:"cursor"`
	Events []AudioEvent `json:"events"`
}

func (w *World) Audio(ctx context.Context, seat int, after uint32) (AudioFeed, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result AudioFeed
	if seat < 0 || seat > 7 {
		return result, errors.New("invalid redalert audio listener")
	}
	err := w.readJSON(ctx, "raWorldAudio", &result, 2097152, uint64(seat), uint64(after))
	return result, err
}
