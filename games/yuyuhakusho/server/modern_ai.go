package yuyuhakusho

import "github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"

type modernBrain struct {
	Target   uint8
	Delay    uint8
	Plan     []engine.Buttons `json:",omitempty"`
	Health   int16
	Pattern  uint32
	Observed [4]opponentRead
}

type opponentRead struct {
	Jumps, Shots, Close uint8
	Air, Shot           bool
}

func separation(a, b int32) int {
	d := int(a>>16) - int(b>>16)
	if d < 0 {
		return -d
	}
	return d
}

func (s *State) think(seat int, config engine.ChuSessionOptions) engine.Buttons {
	slot := config.Players[seat].Slot
	self := s.World.Objects[0x8400+uint16(slot)*1024]
	brain := &s.Brains[seat]
	if self.Header.Behavior != 0x12668 || self.Body.Health < 0 || s.World.Match.Disabled != 0 {
		brain.Plan = nil
		brain.Delay = 0
		return 0
	}
	if self.Body.Health < brain.Health {
		brain.Plan = nil
		brain.Delay = s.Options.Pace / 2
	}
	brain.Health = self.Body.Health
	if brain.Delay > 0 {
		brain.Delay--
	} else {
		brain.Delay = s.Options.Pace - 1
		s.choosePlan(brain, seat, self, config)
	}
	if len(brain.Plan) == 0 {
		return 0
	}
	key := brain.Plan[0]
	brain.Plan = brain.Plan[1:]
	return key
}

func (s *State) choosePlan(brain *modernBrain, seat int, self engine.WorldObject, config engine.ChuSessionOptions) {
	const (
		down  = engine.ButtonDown
		up    = engine.ButtonUp
		heavy = engine.ButtonA
		light = engine.ButtonB
		block = engine.ButtonC
	)
	slot := config.Players[seat].Slot
	best, target := 100000, -1
	var opponent engine.WorldObject
	var danger bool
	var guard engine.Buttons
	for _, p := range config.Players {
		if p.Slot == slot || config.Team(p.Slot) == config.Team(slot) {
			continue
		}
		id := 0x8400 + uint16(p.Slot)*1024
		rival := s.World.Objects[id]
		if rival.Header.Behavior != 0x12668 || rival.Body.Health < 0 {
			continue
		}
		child := s.World.Objects[id+256]
		same := rival.Body.Ground>>16 == self.Body.Ground>>16
		distance := separation(self.Body.X, rival.Body.X)
		shot := child.Header.Behavior != 0 && child.Body.Y != 0 && child.Body.Ground>>16 == self.Body.Ground>>16
		airborne := rival.Body.Y>>16 < rival.Body.Ground>>16-12
		habit := &brain.Observed[p.Slot]
		if airborne && !habit.Air {
			habit.Jumps = min(8, habit.Jumps+1)
		}
		if shot && !habit.Shot {
			habit.Shots = min(8, habit.Shots+1)
		}
		habit.Air, habit.Shot = airborne, shot
		if same && distance < 35 {
			habit.Close = min(12, habit.Close+1)
		} else if habit.Close > 0 {
			habit.Close--
		}
		score := distance
		if !same {
			score += 150
		}
		if p.Slot == brain.Target {
			score -= 18
		}
		if rival.Body.Health < 48 {
			score -= 12
		}
		if same && distance < 72 && rival.Body.ActionKind == 3 && rival.Body.Pose >= 0x80 && rival.Body.Pose <= 0x87 {
			guard = block
			if rival.Body.Pose == 0x84 || rival.Body.Pose == 0x86 {
				guard |= down
			}
		}
		if same && distance < 80 && rival.Body.Clock.Flags&16 != 0 {
			if rival.Body.Auxiliary64&4 != 0 {
				guard = block
			} else if rival.Body.Auxiliary64&8 != 0 {
				guard = block | down
			}
		}
		if shot && separation(child.Body.X, self.Body.X) < 80 {
			danger = true
			score -= 36
		}
		if score < best {
			best, target, opponent = score, int(p.Slot), rival
		}
	}
	if target < 0 {
		return
	}
	brain.Target = uint8(target)
	h := brain.Observed[target]
	if brain.Pattern == 0 {
		brain.Pattern = uint32(s.Epoch[seat]) + uint32(slot+1)*73 + uint32(s.Options.Characters[seat])
	}
	brain.Pattern = brain.Pattern*1664525 + 1013904223
	roll := int(brain.Pattern>>16) % 100
	forward := engine.ButtonRight
	if self.Body.X>>16 > opponent.Body.X>>16 {
		forward = engine.ButtonLeft
	}
	distance := separation(self.Body.X, opponent.Body.X)
	onFloor := self.Body.Y>>16 == self.Body.Ground>>16
	energy := int(self.Energy >> 16)
	id := s.Options.Characters[seat]
	pace := int(s.Options.Pace)
	hold := func(buttons engine.Buttons, n int) {
		for i := 0; i < n; i++ {
			brain.Plan = append(brain.Plan, buttons)
		}
	}
	cadence := 2
	if pace == 4 {
		cadence = 1
	}
	combo := func(keys ...engine.Buttons) {
		for _, key := range keys {
			hold(key, cadence)
		}
	}
	if self.Body.Ground>>16 == opponent.Body.Ground>>16 && (forward == engine.ButtonLeft) != (self.Body.Facing != 0) {
		brain.Plan = nil
		hold(forward, pace)
		return
	}
	if guard != 0 && distance > 24 && roll < 108-pace*3 {
		brain.Plan = nil
		hold(guard, pace)
		return
	}
	if len(brain.Plan) > 0 {
		return
	}
	if self.Body.Ground>>16 != opponent.Body.Ground>>16 {
		if int(slot) > target || roll < 24 {
			combo(engine.ButtonY, 0)
			hold(forward, 6)
		} else {
			hold(forward, pace)
		}
		return
	}
	if danger && roll < 88-pace*2 {
		if onFloor && (roll < 28 || h.Shots >= 2) {
			combo(up|forward, forward, forward, light)
		} else {
			hold(block, pace)
		}
		return
	}
	if !onFloor {
		if distance < 54 {
			combo(forward|heavy, 0, light)
		} else {
			hold(forward, pace)
		}
		return
	}
	if h.Air && distance < 60 && roll < 42+int(h.Jumps)*6 {
		if id == 0 {
			combo(down, up, up|light, 0)
		} else {
			combo(up|forward, light, 0, heavy)
		}
		return
	}
	if self.Body.Health <= 111 && (energy >= 200 || id == 5 && energy >= 50) && roll < 35 {
		switch id {
		case 0, 3:
			combo(forward, down, forward, forward|heavy, 0)
		case 1, 10:
			combo(down, forward, down, down|heavy, 0)
		case 2, 5:
			combo(down, 0, down, forward, forward|heavy, 0)
		case 4:
			combo(down, forward, down, forward, forward|heavy, 0)
		case 6:
			combo(down, 0, down, down|heavy|light, 0)
		case 7:
			hold(down|heavy|light, 16)
		case 8:
			combo(forward, down, forward, down, down|heavy, 0)
		case 9:
			combo(down, forward, forward|up, forward|up|heavy, 0)
		}
		return
	}
	if id == 1 && distance > 34 && energy >= 16 && roll < 84 {
		switch {
		case distance <= 92:
			combo(heavy|light, 0)
		case distance <= 155:
			combo(down, down|forward, forward, heavy, 0)
		default:
			combo(down, 0, down, heavy, 0)
		}
		return
	}
	if id == 7 && distance > 36 && roll < 80 {
		ally := s.World.Objects[self.ObjectID+256]
		if ally.Header.Behavior != 0 {
			if self.Body.Health < 96 && distance > 95 && roll < 38 {
				hold(light, 12)
			} else if h.Air {
				combo(up|heavy, 0)
			} else {
				combo(heavy, 0, down|heavy, 0)
			}
		} else if energy >= 16 && distance > 96 {
			combo(down, 0, down, heavy, 0)
		} else if energy >= 16 {
			combo(down, down|forward, forward, light, 0)
		} else {
			combo(down|heavy, 0)
		}
		return
	}
	if id == 10 && distance < 118 {
		switch {
		case distance < 41:
			combo(forward|heavy, forward, forward|heavy, forward)
		case distance < 57:
			combo(down|light, 0)
		case energy >= 20 && roll < 52:
			combo(down, down|forward, forward, heavy, 0)
		default:
			combo(forward|heavy, forward)
		}
		return
	}
	switch {
	case distance <= 34 && (roll < 84 || h.Close > 2):
		combo(forward|heavy, forward, forward|heavy, forward)
	case distance <= 50:
		if opponent.Body.Pose == 9 || opponent.Body.Pose == 10 {
			hold(forward, 4)
		} else if roll < 65 {
			combo(forward|light, forward, forward|light, forward)
		} else {
			combo(down|light, 0, light, 0)
		}
	case !h.Air && roll < 78:
		combo(forward, 0, forward)
		hold(forward, 5)
	case distance > 108 && energy < 45 && roll < 90:
		hold(light, 32)
	case energy >= 40 && roll < 92:
		if id == 9 || id == 2 || id == 10 {
			combo(down, 0, down, heavy, 0, heavy, 0)
		} else {
			combo(down, down|forward, forward, light, 0)
		}
	case roll >= 92:
		combo(forward|up, forward)
		hold(forward, 10)
		combo(heavy, 0)
	default:
		hold(forward, pace)
	}
}
