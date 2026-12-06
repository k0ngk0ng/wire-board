package cs16

import (
	"fmt"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type PlayerView struct {
	Stamina          int                  `json:"stamina,omitempty"`
	VelocityModifier int                  `json:"velocityModifier,omitempty"`
	Flashlight       bool                 `json:"flashlight,omitempty"`
	FlashlightCharge *int                 `json:"flashlightCharge,omitempty"`
	NightVisionOwned bool                 `json:"nightVisionOwned,omitempty"`
	NightVision      bool                 `json:"nightVision,omitempty"`
	DeathAt          int64                `json:"deathAt,omitempty"`
	DeathHitgroup    int                  `json:"deathHitgroup,omitempty"`
	DeathVX          int                  `json:"deathVX,omitempty"`
	DeathVY          int                  `json:"deathVY,omitempty"`
	DeathVZ          int                  `json:"deathVZ,omitempty"`
	Seat             int                  `json:"seat"`
	Team             string               `json:"team"`
	Character        string               `json:"character"`
	Alive            bool                 `json:"alive"`
	Life             int                  `json:"life"`
	Visible          bool                 `json:"visible"`
	X                *int                 `json:"x,omitempty"`
	Y                *int                 `json:"y,omitempty"`
	Z                *int                 `json:"z,omitempty"`
	VX               *int                 `json:"vx,omitempty"`
	VY               *int                 `json:"vy,omitempty"`
	VZ               *int                 `json:"vz,omitempty"`
	RemX             *int                 `json:"remX,omitempty"`
	RemY             *int                 `json:"remY,omitempty"`
	RemZ             *int                 `json:"remZ,omitempty"`
	Input            *engine.Input        `json:"input,omitempty"`
	Previous         *engine.Input        `json:"previous,omitempty"`
	Yaw              *int                 `json:"yaw,omitempty"`
	Pitch            *int                 `json:"pitch,omitempty"`
	Health           *int                 `json:"health,omitempty"`
	Armor            *int                 `json:"armor,omitempty"`
	Money            *int                 `json:"money,omitempty"`
	Helmet           *bool                `json:"helmet,omitempty"`
	Defuser          *bool                `json:"defuser,omitempty"`
	Weapon           string               `json:"weapon,omitempty"`
	Ammo             *int                 `json:"ammo,omitempty"`
	Reserve          *int                 `json:"reserve,omitempty"`
	Inventory        []engine.WeaponState `json:"inventory,omitempty"`
	Kills            int                  `json:"kills"`
	Deaths           int                  `json:"deaths"`
	Crouch           bool                 `json:"crouch"`
	Grounded         bool                 `json:"grounded"`
	WaterLevel       *int                 `json:"waterLevel,omitempty"`
	ReceivedSeq      int64                `json:"receivedSeq"`
	AppliedSeq       int64                `json:"appliedSeq"`
	NextAttack       int64                `json:"nextAttack,omitempty"`
	RecoilYaw        int                  `json:"recoilYaw,omitempty"`
	RecoilPitch      int                  `json:"recoilPitch,omitempty"`
	FlashUntil       int64                `json:"flashUntil,omitempty"`
	FlashStrength    int                  `json:"flashStrength,omitempty"`
	Action           string               `json:"action,omitempty"`
	ActionSince      int64                `json:"actionSince,omitempty"`
}

type EventView struct {
	FX       int    `json:"fx,omitempty"`
	Dir      int    `json:"dir,omitempty"`
	Hitgroup int    `json:"hitgroup,omitempty"`
	ID       int64  `json:"id"`
	Frame    int64  `json:"frame"`
	Kind     string `json:"type"`
	Seat     int    `json:"seat"`
	Target   int    `json:"target"`
	Weapon   string `json:"weapon,omitempty"`
	X        *int   `json:"x,omitempty"`
	Y        *int   `json:"y,omitempty"`
	Z        *int   `json:"z,omitempty"`
	Value    int    `json:"value,omitempty"`
	Life     int    `json:"life,omitempty"`
	Global   bool   `json:"global,omitempty"`
}

type View struct {
	BuyZone     bool                 `json:"buyZone,omitempty"`
	PlantZone   bool                 `json:"plantZone,omitempty"`
	Schema      int                  `json:"schema"`
	Epoch       string               `json:"epoch"`
	ServerAt    int64                `json:"serverAt"`
	StartAt     int64                `json:"startAt"`
	Frame       int64                `json:"frame"`
	MapID       string               `json:"mapId"`
	RulesSHA256 string               `json:"rulesSHA256"`
	Options     engine.Options       `json:"options"`
	Players     []PlayerView         `json:"players"`
	Events      []EventView          `json:"events"`
	EventID     int64                `json:"eventId"`
	Round       int                  `json:"round"`
	Phase       string               `json:"phase"`
	PhaseEndsAt int64                `json:"phaseEndsAt"`
	BuyEndsAt   int64                `json:"buyEndsAt"`
	BuyAllowed  bool                 `json:"buyAllowed"`
	TeamScores  [2]int               `json:"teamScores"`
	Bomb        engine.Bomb          `json:"bomb"`
	BombCue     int                  `json:"bombCue,omitempty"`
	Hostages    []engine.Hostage     `json:"hostages"`
	Grenades    []engine.Grenade     `json:"grenades"`
	Drops       []engine.Drop        `json:"drops"`
	Brushes     *[]engine.BrushState `json:"brushes,omitempty"`
	Finished    bool                 `json:"finished"`
	You         int                  `json:"you"`
	CanAct      bool                 `json:"canAct"`
	CatchingUp  bool                 `json:"catchingUp"`
	Recover     bool                 `json:"recover,omitempty"`
}

func hasViewSeat(state *matchState, seat int) bool {
	return seat >= 0 && seat < len(state.World.Players)
}

func pointVisible(state *matchState, seat int, position engine.Vec3) bool {
	if !hasViewSeat(state, seat) {
		return true
	}
	if state.World.Players[seat].Alive {
		return pointVisibleFrom(state, seat, position)
	}
	for index, player := range state.World.Players {
		if player.Alive && player.Team == state.World.Players[seat].Team && pointVisibleFrom(state, index, position) {
			return true
		}
	}
	return false
}

func pointVisibleFrom(state *matchState, seat int, position engine.Vec3) bool {
	trace := engine.TraceWorld(&state.World, engine.Eye(state.World.Players[seat]), position, -1)
	return trace.Fraction >= engine.NormalUnit && !trace.StartSolid
}

func opposingVisible(state *matchState, seat, target int) bool {
	if !hasViewSeat(state, seat) {
		return true
	}
	if state.World.Players[seat].Alive {
		return engine.Visible(&state.World, seat, target)
	}
	for index, player := range state.World.Players {
		if player.Alive && player.Team == state.World.Players[seat].Team && engine.Visible(&state.World, index, target) {
			return true
		}
	}
	return false
}

func eventAudible(state *matchState, seat int, position engine.Vec3, radius int) bool {
	if !hasViewSeat(state, seat) {
		return true
	}
	viewer := state.World.Players[seat]
	if viewer.Alive {
		return engine.Distance(engine.Position(viewer), position) <= radius*engine.Unit
	}
	for _, player := range state.World.Players {
		if player.Alive && player.Team == viewer.Team && engine.Distance(engine.Position(player), position) <= radius*engine.Unit {
			return true
		}
	}
	return false
}

func eventVisible(state *matchState, seat int, event engine.Event) bool {
	if event.Kind == "buy" || event.Kind == "nightvision" {
		return hasViewSeat(state, seat) && event.Seat == seat
	}
	if !hasViewSeat(state, seat) || event.Seat == seat || (event.Kind == "hit" || event.Kind == "kill" || event.Kind == "death" || event.Kind == "knife_hit") && event.Target == seat {
		return true
	}
	switch event.Kind {
	case "round_start", "round_end", "kill", "death", "bomb_planted", "bomb_defused", "bomb_exploded", "hostage_rescued", "finished":
		return true
	case "buy":
		return false
	}
	if event.Seat >= 0 && event.Seat < len(state.World.Players) {
		if state.World.Players[event.Seat].Team == state.World.Players[seat].Team || opposingVisible(state, seat, event.Seat) {
			return true
		}
	}
	if event.Kind == "shot" || event.Kind == "fire" || event.Kind == "step" || event.Kind == "land" || event.Kind == "knife_air" || event.Kind == "knife_hit" || event.Kind == "knife_wall" || event.Kind == "flashlight" || event.Kind == "explode" {
		radius := 2048
		switch event.Kind {
		case "step", "knife_air", "knife_hit", "knife_wall":
			radius = 1250
		case "land":
			radius = 512
		case "flashlight":
			radius = 256
		}
		return eventAudible(state, seat, engine.Vec3{X: event.X, Y: event.Y, Z: event.Z}, radius)
	}
	return false
}

func projectedEvent(event engine.Event) EventView {
	value := EventView{ID: event.ID, Frame: event.Frame, Kind: event.Kind, Seat: event.Seat, Target: event.Target, Weapon: event.Weapon, X: &event.X, Y: &event.Y, Z: &event.Z, Value: event.Value, Hitgroup: event.Hitgroup, Life: event.Life, FX: event.FX}
	switch event.Kind {
	case "round_start", "round_end", "finished", "kill", "death", "bomb_planted", "bomb_defused", "bomb_exploded", "hostage_rescued":
		value.Global = true
		value.X, value.Y, value.Z = nil, nil, nil
		if event.Kind != "kill" && event.Kind != "death" {
			value.Seat, value.Target = -1, -1
		}
	}
	return value
}

func bombSoundCue(world *engine.State) int {
	installedAt := world.Bomb.ExplodesAt - 45*engine.FPS
	if !world.Bomb.Planted || world.Frame < installedAt+50 || world.Frame >= world.Bomb.ExplodesAt {
		return 0
	}
	index := (world.Frame - installedAt - 50) / 140
	elapsed := 50 + index*140
	stage, boundary, interval := 1, int64(1100), int64(990)
	for stage < 5 && elapsed >= boundary {
		stage++
		boundary += interval
		interval = interval * 9 / 10
	}
	return int(index+1)*8 + stage
}

func projection(state *matchState, seat int) View {
	world := &state.World
	brushes := world.Brushes
	if brushes == nil {
		brushes = []engine.BrushState{}
	}
	value := View{Schema: 1, Epoch: state.Epoch, ServerAt: state.BaseAt + world.Frame*1000/engine.FPS, StartAt: state.BaseAt, Frame: world.Frame, MapID: world.MapID, RulesSHA256: state.RulesSHA256, Options: world.Options, Players: make([]PlayerView, len(world.Players)), Events: []EventView{}, EventID: world.EventID, Round: world.Round, Phase: world.Phase, PhaseEndsAt: world.PhaseEndsAt, BuyEndsAt: world.BuyEndsAt, TeamScores: world.TeamScores, Bomb: world.Bomb, Hostages: []engine.Hostage{}, Grenades: []engine.Grenade{}, Drops: []engine.Drop{}, Brushes: &brushes, Finished: world.Finished, You: seat, CanAct: hasViewSeat(state, seat) && world.Players[seat].Alive && !world.Finished, BuyAllowed: engine.CanBuy(world, seat)}
	value.BombCue = bombSoundCue(world)
	value.Bomb.PickupAt, value.Bomb.ExplodesAt = 0, 0
	value.BuyZone, value.PlantZone = engine.InBuyZone(world, seat), engine.InBombZone(world, seat)
	value.CatchingUp = state.ObservedAt-value.ServerAt > 200
	value.CanAct = value.CanAct && !value.CatchingUp
	value.BuyAllowed = value.BuyAllowed && !value.CatchingUp
	for index, player := range world.Players {
		visible := !hasViewSeat(state, seat) || index == seat || world.Players[seat].Team == player.Team || player.Alive && opposingVisible(state, seat, index) || !player.Alive && pointVisible(state, seat, engine.Position(player))
		view := PlayerView{Seat: player.Seat, Team: player.Team, Character: player.Character, Alive: player.Alive, Life: player.Life, Visible: visible, Kills: player.Kills, Deaths: player.Deaths}
		if visible {
			view.X, view.Y, view.Z = &player.X, &player.Y, &player.Z
			view.Yaw, view.Pitch = &player.Yaw, &player.Pitch
			view.Weapon, view.Crouch = player.Weapon, player.Crouch
			view.Flashlight = player.Flashlight
			if !hasViewSeat(state, seat) || world.Players[seat].Team == player.Team {
				health := player.Health
				view.Health = &health
			}
			if !player.Alive {
				view.DeathAt, view.DeathHitgroup = player.DeathAt, player.DeathHitgroup
				view.DeathVX, view.DeathVY, view.DeathVZ = player.DeathVX, player.DeathVY, player.DeathVZ
			}
		}
		if index == seat {
			view.VX, view.VY, view.VZ = &player.VX, &player.VY, &player.VZ
			view.RemX, view.RemY, view.RemZ = &player.RemX, &player.RemY, &player.RemZ
			logicalInput, logicalPrevious := player.Input, player.Previous
			logicalInput.QueuedFrame, logicalPrevious.QueuedFrame = 0, 0
			view.Input, view.Previous = &logicalInput, &logicalPrevious
			view.Health, view.Armor, view.Money = &player.Health, &player.Armor, &player.Money
			helmet := player.Helmet && (player.Armor > 0 || player.ArmorRemainder > 0)
			view.Helmet, view.Defuser = &helmet, &player.Defuser
			view.NightVisionOwned, view.NightVision = player.NightVisionOwned, player.NightVision
			view.Ammo, view.Reserve = &player.Ammo, &player.Reserve
			view.Inventory = append([]engine.WeaponState{}, player.Inventory...)
			view.Grounded = player.Grounded
			view.WaterLevel = &player.WaterLevel
			view.Stamina, view.VelocityModifier, view.FlashlightCharge = player.Stamina, player.VelocityModifier, &player.FlashlightCharge
			view.ReceivedSeq, view.AppliedSeq = player.ReceivedSeq, player.AppliedSeq
			view.NextAttack, view.RecoilYaw, view.RecoilPitch = player.NextAttack, player.RecoilYaw, player.RecoilPitch
			view.FlashUntil, view.FlashStrength = player.FlashUntil, player.FlashStrength
			view.Action, view.ActionSince = player.Action, player.ActionSince
		}
		value.Players[index] = view
	}
	for _, hostage := range world.Hostages {
		if hostage.Rescued || !hasViewSeat(state, seat) || world.Players[seat].Team == "ct" || pointVisible(state, seat, engine.Vec3{X: hostage.X, Y: hostage.Y, Z: hostage.Z}) {
			value.Hostages = append(value.Hostages, hostage)
		}
	}
	for _, grenade := range world.Grenades {
		if grenade.Active || grenade.Owner == seat || pointVisible(state, seat, engine.Vec3{X: grenade.X, Y: grenade.Y, Z: grenade.Z}) {
			value.Grenades = append(value.Grenades, grenade)
		}
	}
	for _, drop := range world.Drops {
		if pointVisible(state, seat, engine.Vec3{X: drop.X, Y: drop.Y, Z: drop.Z}) {
			drop.Moving, drop.VX, drop.VY, drop.VZ = false, 0, 0, 0
			value.Drops = append(value.Drops, drop)
		}
	}
	if hasViewSeat(state, seat) && world.Players[seat].Team == "ct" {
		value.Bomb.Carrier = -1
		if !pointVisible(state, seat, engine.Vec3{X: world.Bomb.X, Y: world.Bomb.Y, Z: world.Bomb.Z}) && !(world.Bomb.Planted && eventAudible(state, seat, engine.Vec3{X: world.Bomb.X, Y: world.Bomb.Y, Z: world.Bomb.Z}, 1000)) {
			value.Bomb.X, value.Bomb.Y, value.Bomb.Z = 0, 0, 0
			value.Bomb.Dropped = false
		}
	}
	if hasViewSeat(state, seat) && world.Players[seat].Team == "t" {
		value.Bomb.Defuser = -1
		value.Bomb.DefuseAt = 0
	}
	for _, event := range world.Events {
		if eventVisible(state, seat, event) {
			projected := projectedEvent(event)
			if event.Kind == "hit" && hasViewSeat(state, seat) && event.Target == seat {
				projected.Dir = event.Dir
			}
			if event.Kind == "hit" && event.Target >= 0 && event.Target < len(value.Players) && !value.Players[event.Target].Visible {
				projected.X, projected.Y, projected.Z, projected.FX = nil, nil, nil, 0
			}
			value.Events = append(value.Events, projected)
		}
	}
	return value
}

func project(match gameapi.Match, seat int) (any, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	value := projection(state, seat)
	if len(value.Events) > 24 {
		value.Events = value.Events[len(value.Events)-24:]
	}
	return value, nil
}

func syncSnapshot(match gameapi.Match, seat int) (any, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	value := projection(state, seat)
	value.Events = []EventView{}
	value.Recover = true
	return value, nil
}

func streamView(match gameapi.Match, seat int, cursor string) (gameapi.StreamViewResult, error) {
	baseline, valid := readStreamCursorView(cursor, seat)
	state, err := decodeViewState(match)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	brushDigest := fmt.Sprintf("%x", hashBrushes(state.World.Brushes))
	if valid {
		catchingUp := state.ObservedAt-state.BaseAt-state.World.Frame*1000/engine.FPS > 200
		canAct := hasViewSeat(state, seat) && state.World.Players[seat].Alive && !state.World.Finished && !catchingUp
		if baseline.Header == projectionHeader(state.Epoch, state.World.Frame, state.World.EventID, state.World.Round, state.World.Brushes, canAct, catchingUp, seat) {
			return gameapi.StreamViewResult{Cursor: cursor, Unchanged: true}, nil
		}
	}
	recover := cursor != "" && !valid
	if valid {
		recover = baseline.Epoch != state.Epoch || baseline.Frame > state.World.Frame || baseline.EventID > state.World.EventID || baseline.Round > state.World.Round
		if len(state.World.Events) > 0 && baseline.EventID < state.World.Events[0].ID-1 {
			recover = true
		}
	}
	value := projection(state, seat)
	value.Recover = recover
	lastEvent := int64(0)
	if recover {
		lastEvent = value.EventID
	} else if valid {
		lastEvent = baseline.EventID
	}
	events := make([]EventView, 0, len(value.Events))
	for _, event := range value.Events {
		if event.ID > lastEvent {
			events = append(events, event)
		}
	}
	value.Events = events
	nextCursor, err := makeStreamCursorView(value, brushDigest)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	if valid && !recover {
		delta, deltaErr := fieldDeltaView(baseline, value)
		if deltaErr == nil {
			return gameapi.StreamViewResult{Data: delta, Cursor: nextCursor}, nil
		}
		value.Recover, value.Events = true, []EventView{}
	}
	return gameapi.StreamViewResult{Data: value, Cursor: nextCursor}, nil
}
