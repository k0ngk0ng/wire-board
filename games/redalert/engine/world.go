package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
)

type World struct {
	mu         sync.Mutex
	vm         wazero.Runtime
	module     api.Module
	output     *bytes.Buffer
	factory    *WorldFactory
	host       *worldHost
	owned      bool
	reusable   bool
	closed     bool
	diagnostic string
	frame      uint32
	now        int64
}

type WorldPlayer struct {
	House     int  `json:"house"`
	Credits   int  `json:"credits"`
	Defeated  bool `json:"defeated"`
	Units     int  `json:"units"`
	Buildings int  `json:"buildings"`
}

type WorldOverview struct {
	Frame        int           `json:"frame"`
	Entities     int           `json:"entities"`
	Players      []WorldPlayer `json:"players"`
	Logic        int           `json:"logic"`
	Queue        int           `json:"queue"`
	ScenarioInit int           `json:"scenarioInit"`
	GameSpeed    int           `json:"gameSpeed"`
	NormalGround int           `json:"normalGround"`
}

type WorldMap struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

type WorldObject struct {
	ID          int    `json:"id"`
	Type        int    `json:"type"`
	Name        string `json:"name"`
	Asset       string `json:"asset"`
	Owner       int    `json:"owner"`
	Color       int    `json:"color"`
	X           int    `json:"x"`
	Y           int    `json:"y"`
	CenterX     int    `json:"centerX"`
	CenterY     int    `json:"centerY"`
	CellX       int    `json:"cellX"`
	CellY       int    `json:"cellY"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Frame       int    `json:"frame"`
	Flags       int    `json:"flags"`
	Strength    int    `json:"strength"`
	MaxStrength int    `json:"maxStrength"`
	Sort        int    `json:"sort"`
	Selected    bool   `json:"selected"`
	Selectable  bool   `json:"selectable"`
	Deployable  bool   `json:"deployable"`
	Sub         int    `json:"sub"`
}

type WorldBuildable struct {
	Name          string `json:"name"`
	BuildableType int    `json:"buildableType"`
	ID            int    `json:"id"`
	Type          int    `json:"type"`
	Cost          int    `json:"cost"`
	Power         int    `json:"power"`
	Progress      int    `json:"progress"`
	Completed     bool   `json:"completed"`
	Constructing  bool   `json:"constructing"`
	Hold          bool   `json:"hold"`
	Busy          bool   `json:"busy"`
	Cells         []int  `json:"cells"`
}

type WorldView struct {
	ChronoTarget bool             `json:"chronoTarget"`
	Faction      int              `json:"faction"`
	Frame        int              `json:"frame"`
	Starts       [][2]int         `json:"starts"`
	Credits      int              `json:"credits"`
	Power        int              `json:"power"`
	Demand       int              `json:"demand"`
	Map          WorldMap         `json:"map"`
	Fog          string           `json:"fog"`
	Objects      []WorldObject    `json:"objects"`
	Buildables   []WorldBuildable `json:"buildables"`
	Placement    string           `json:"placement"`
	Allies       uint32           `json:"allies"`
}

type UnitRef [2]int

func (unit *UnitRef) UnmarshalJSON(raw []byte) error {
	var values []int
	if err := json.Unmarshal(raw, &values); err != nil || len(values) != 2 || values[0] < 0 || values[0] > 40 || values[1] < 0 || values[1] > 65535 {
		return errors.New("invalid redalert unit reference")
	}
	*unit = UnitRef{values[0], values[1]}
	return nil
}

type WorldAction struct {
	Kind       string    `json:"kind"`
	Units      []UnitRef `json:"units,omitempty"`
	ObjectType int       `json:"objectType"`
	ID         int       `json:"id"`
	X          int       `json:"x"`
	Y          int       `json:"y"`
	X2         int       `json:"x2"`
	Y2         int       `json:"y2"`
}

func NewWorld(ctx context.Context, program []byte, resources fs.FS) (*World, error) {
	factory, err := NewWorldFactory(ctx, program, resources)
	if err != nil {
		return nil, err
	}
	world, err := factory.New(ctx)
	if err != nil {
		factory.Close(ctx)
		return nil, err
	}
	world.owned = true
	return world, nil
}

func (w *World) call(ctx context.Context, name string, args ...uint64) ([]uint64, error) {
	if w.closed || w.module == nil || w.module.ExportedFunction(name) == nil {
		return nil, fmt.Errorf("redalert world export missing: %s", name)
	}
	if err := ctx.Err(); err != nil {
		w.reusable = false
		return nil, err
	}
	w.host.now = w.now
	var stop func() bool
	if ctx.Done() != nil {
		module := w.module
		stop = context.AfterFunc(ctx, func() {
			module.Close(context.Background())
		})
	}
	values, err := w.module.ExportedFunction(name).Call(context.Background(), args...)
	if stop != nil && !stop() {
		w.reusable = false
		if err == nil && ctx.Err() != nil {
			err = ctx.Err()
		}
	}
	if err != nil {
		w.reusable = false
	}
	return values, err
}

func (w *World) Start(ctx context.Context, players int, seed uint32) error {
	return w.StartConfigured(ctx, players, seed, WorldOptions{})
}

func (w *World) StartConfigured(ctx context.Context, players int, seed uint32, options WorldOptions) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if players < 2 || players > 8 {
		return errors.New("redalert world requires 2..8 seats")
	}
	options, err := NormalizeWorldOptions(players, options)
	if err != nil {
		return err
	}
	mapIndex, ok := MapIndex(options.Map)
	if !ok {
		return errors.New("invalid redalert map")
	}
	values, err := w.call(ctx, "raWorldConfigureMap", uint64(mapIndex))
	if err != nil || len(values) != 1 || values[0] != 1 {
		return errors.New("original redalert rejected map configuration")
	}
	for seat := 0; seat < players; seat++ {
		values, err := w.call(ctx, "raWorldConfigurePlayer", uint64(seat), uint64(options.Factions[seat]), uint64(options.Teams[seat]))
		if err != nil || len(values) != 1 || values[0] != 1 {
			return errors.New("original redalert rejected seat configuration")
		}
	}
	values, err = w.call(ctx, "raWorldStart", uint64(players), uint64(seed))
	if err != nil {
		return fmt.Errorf("start original redalert: %w; %s", err, w.output.String())
	}
	if len(values) != 1 || values[0] != 1 {
		return fmt.Errorf("original redalert rejected map: %s", w.output.String())
	}
	w.frame = 0
	w.now = 0
	return nil
}

func (w *World) Advance(ctx context.Context) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.now = int64(w.frame+1) * 1000000000 / 15
	values, err := w.call(ctx, "raWorldAdvance")
	if err == nil && len(values) == 1 && values[0] != 0 {
		w.frame++
	}
	return err
}

func (w *World) Overview(ctx context.Context) (WorldOverview, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result WorldOverview
	values, err := w.call(ctx, "raWorldOverview")
	if err != nil {
		return result, err
	}
	data, ok := w.module.Memory().Read(uint32(values[0]), 16384)
	if !ok {
		return result, errors.New("original overview exceeds memory")
	}
	end := bytes.IndexByte(data, 0)
	if end < 0 {
		return result, errors.New("original overview is unterminated")
	}
	err = json.Unmarshal(data[:end], &result)
	return result, err
}

func (w *World) readJSON(ctx context.Context, name string, result any, limit uint32, args ...uint64) error {
	values, err := w.call(ctx, name, args...)
	if err != nil {
		return err
	}
	if len(values) != 1 || values[0] == 0 {
		return errors.New("original redalert did not produce a view")
	}
	data, ok := w.module.Memory().Read(uint32(values[0]), limit)
	if !ok {
		return errors.New("original redalert view exceeds memory")
	}
	end := bytes.IndexByte(data, 0)
	if end < 0 {
		return errors.New("original redalert view is unterminated")
	}
	return json.Unmarshal(data[:end], result)
}

func (w *World) View(ctx context.Context, seat int) (WorldView, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result WorldView
	if seat < 0 || seat >= 8 {
		return result, errors.New("invalid redalert viewer")
	}
	err := w.readJSON(ctx, "raWorldView", &result, 2097152, uint64(seat))
	return result, err
}

func (w *World) ControlView(ctx context.Context, seat int) (WorldView, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result WorldView
	if seat < 0 || seat >= 8 {
		return result, errors.New("invalid redalert viewer")
	}
	err := w.readJSON(ctx, "raWorldControlView", &result, 2097152, uint64(seat))
	return result, err
}

func (w *World) Action(ctx context.Context, seat int, action WorldAction) error {
	return w.ActionWithView(ctx, seat, action, nil)
}

func (w *World) ActionWithView(ctx context.Context, seat int, action WorldAction, preloaded *WorldView) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if seat < 0 || seat >= 8 || action.X < 0 || action.X > 3072 || action.Y < 0 || action.Y > 3072 || action.X2 < 0 || action.X2 > 3072 || action.Y2 < 0 || action.Y2 > 3072 || action.ID < 0 || action.ObjectType < 0 || action.ObjectType > 40 {
		return errors.New("invalid redalert action")
	}
	kinds := map[string]int{"select": 0, "command": 1, "build": 2, "hold": 3, "cancel": 4, "placement": 5, "place": 6, "stop": 7, "area": 8, "sell": 9, "repair": 10, "guard": 11, "scatter": 12, "selectAdd": 13, "dismiss": 14, "forceAttack": 15, "forceMove": 16, "special": 17}
	kind, ok := kinds[action.Kind]
	if !ok {
		return errors.New("unknown redalert action")
	}
	var cachedView *WorldView
	if preloaded != nil {
		cachedView = preloaded
	}
	loadControlView := func() (*WorldView, error) {
		if cachedView != nil {
			return cachedView, nil
		}
		var loaded WorldView
		if err := w.readJSON(ctx, "raWorldControlView", &loaded, 2097152, uint64(seat)); err != nil {
			return nil, err
		}
		cachedView = &loaded
		return cachedView, nil
	}
	if len(action.Units) > 0 {
		if len(action.Units) > 64 || kind != 1 && kind != 7 && kind != 11 && kind != 12 && kind != 15 && kind != 16 {
			return errors.New("invalid redalert unit command")
		}
		view, err := loadControlView()
		if err != nil {
			return err
		}
		owned := map[[2]int]bool{}
		for _, object := range view.Objects {
			if object.Owner == seat+12 && object.Selectable && object.Sub == 0 {
				owned[[2]int{object.Type, object.ID}] = true
			}
		}
		seen := map[[2]int]bool{}
		for _, unit := range action.Units {
			if !owned[unit] || seen[unit] {
				return errors.New("redalert command contains an unavailable or duplicate unit")
			}
			seen[unit] = true
		}
		for index, unit := range action.Units {
			selectKind := 13
			if index == 0 {
				selectKind = 0
			}
			values, err := w.call(ctx, "raWorldAction", uint64(seat), uint64(selectKind), uint64(unit[0]), uint64(unit[1]), 0, 0, 0, 0)
			if err != nil || len(values) != 1 || values[0] != 1 {
				return errors.New("original redalert rejected unit selection")
			}
		}
	}
	if kind == 0 || kind == 13 || kind == 9 || kind == 10 || kind >= 2 && kind <= 6 || kind == 17 {
		view, err := loadControlView()
		if err != nil {
			return err
		}
		found := false
		if kind == 17 && action.ID == 8 && view.ChronoTarget {
			for _, item := range view.Buildables {
				if item.Type == 11 && item.ID == 2 && item.Completed && item.BuildableType == action.ObjectType {
					found = true
				}
			}
		}
		if kind == 0 || kind == 13 || kind == 9 || kind == 10 {
			for _, item := range view.Objects {
				found = found || item.Type == action.ObjectType && item.ID == action.ID && item.Owner == seat+12 && item.Selectable && (kind == 0 || kind == 13 || item.Type == 4)
			}
		} else {
			for _, item := range view.Buildables {
				if item.BuildableType == action.ObjectType && item.ID == action.ID {
					found = true
					if kind == 17 && (item.Type != 11 || !item.Completed) {
						return errors.New("redalert special weapon is not ready")
					}
					if kind >= 5 && kind <= 6 && !item.Completed {
						return errors.New("redalert building is not completed")
					}
					if kind == 6 && !CanPlace(*view, item, action.X, action.Y) {
						return errors.New("redalert building placement is not legal")
					}
				}
			}
		}
		if !found {
			return errors.New("redalert production is not available")
		}
	}
	if (kind == 1 || kind == 15 || kind == 16) && action.ObjectType > 0 {
		var visible WorldView
		if err := w.readJSON(ctx, "raWorldView", &visible, 2097152, uint64(seat)); err != nil {
			return err
		}
		found := false
		for _, object := range visible.Objects {
			if object.Type == action.ObjectType-1 && object.ID == action.ID && object.Sub == 0 && object.Selectable && object.CenterX >= 0 && object.CenterX <= 3072 && object.CenterY >= 0 && object.CenterY <= 3072 {
				action.X, action.Y = object.CenterX, object.CenterY
				found = true
				break
			}
		}
		if !found {
			return nil
		}
	}
	values, err := w.call(ctx, "raWorldAction", uint64(seat), uint64(kind), uint64(action.ObjectType), uint64(action.ID), uint64(action.X), uint64(action.Y), uint64(action.X2), uint64(action.Y2))
	if err != nil {
		return err
	}
	if len(values) != 1 || values[0] != 1 {
		return errors.New("original redalert rejected the action")
	}
	return nil
}

func (w *World) Close(ctx context.Context) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return nil
	}
	w.closed = true
	if w.output != nil {
		w.diagnostic = w.output.String()
	}
	var err error
	if w.module != nil {
		if w.reusable && !w.owned && !w.module.IsClosed() {
			err = w.factory.release(ctx, w.host)
		} else {
			err = w.module.Close(ctx)
		}
	}
	w.module, w.host, w.output = nil, nil, nil
	if w.owned {
		return w.factory.Close(ctx)
	}
	return err
}

func (w *World) Frame() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return int(w.frame)
}

func (w *World) Diagnostics() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return w.diagnostic
	}
	return w.output.String()
}
