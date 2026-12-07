package redalert

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"strconv"
	"sync"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

type observedFrame struct {
	seat int
	body []byte
}

type observationCache struct {
	mu     sync.Mutex
	values map[string]observedFrame
	order  []string
	bytes  int
}

func (a adapter) observe(s state) (observedFrame, error) {
	key := s.Epoch + ":" + strconv.Itoa(s.Frame)
	cache := a.observations
	cache.mu.Lock()
	saved, ok := cache.values[key]
	cache.mu.Unlock()
	if ok {
		return saved, nil
	}
	seat := 0
	for index := 0; index < s.Players; index++ {
		if s.Alive&(1<<uint(index)) != 0 {
			seat = index
			break
		}
	}
	ctx, cancel := execution()
	defer cancel()
	var view engine.WorldView
	hit, readErr := a.worlds.read(s.Epoch, s.Frame, s.Checkpoint, func(world *engine.World) error {
		var err error
		view, err = world.View(ctx, seat)
		return err
	})
	if hit {
		if readErr != nil {
			return observedFrame{}, readErr
		}
	} else {
		world, err := a.restoreAtFrame(ctx, s)
		if err != nil {
			return observedFrame{}, err
		}
		view, err = world.View(ctx, seat)
		world.Close(ctx)
		if err != nil {
			return observedFrame{}, err
		}
	}
	view.Credits, view.Power, view.Demand = 0, 0, 0
	view.ChronoTarget = false
	view.Buildables = []engine.WorldBuildable{}
	view.Placement = ""
	view.Starts = [][2]int{}
	for index := range view.Objects {
		view.Objects[index].Selected = false
	}
	raw, err := json.Marshal(view)
	if err != nil {
		return observedFrame{}, err
	}
	var encoded bytes.Buffer
	writer, err := gzip.NewWriterLevel(&encoded, gzip.BestSpeed)
	if err != nil {
		return observedFrame{}, err
	}
	if _, err := writer.Write(raw); err != nil {
		return observedFrame{}, err
	}
	if err := writer.Close(); err != nil {
		return observedFrame{}, err
	}
	result := observedFrame{seat: seat, body: encoded.Bytes()}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if saved, ok := cache.values[key]; ok {
		return saved, nil
	}
	cache.values[key] = result
	cache.order = append(cache.order, key)
	cache.bytes += len(result.body)
	for len(cache.order) > 64 || cache.bytes > 8388608 {
		old := cache.order[0]
		cache.order = cache.order[1:]
		cache.bytes -= len(cache.values[old].body)
		delete(cache.values, old)
	}
	return result, nil
}

func (a adapter) addObservation(s state, view View) (View, error) {
	if view.Actor >= 0 {
		return view, nil
	}
	observation, err := a.observe(s)
	if err != nil {
		return view, err
	}
	view.Perspective = observation.seat
	view.Visible = observation.body
	return view, nil
}
