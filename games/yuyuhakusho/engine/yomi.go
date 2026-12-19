package engine

const YomiID = 11
const yomiStance = 5

type YomiState struct {
	Slots     uint8
	Charged   uint8
	Empowered uint8
}

func (w *ChuWorldState) MatchesFighter(slot, id uint8) bool {
	if slot >= 4 || id > YomiID || (w.Yomi.Slots&(1<<slot) != 0) != (id == YomiID) {
		return false
	}
	if id == YomiID {
		id = yomiStance
	}
	return w.Match.Characters[slot] == id+1
}

func (y YomiState) Valid(slots uint8) bool {
	return y.Slots == slots && (y.Charged|y.Empowered)&^slots == 0
}

func yomiBit(id uint16) uint8 {
	if id < 0x8400 || id >= 0x9400 {
		return 0
	}
	return 1 << ((id - 0x8400) / 0x400)
}

func selectYomiAttack(state Fighter5AttackState, mode ChuAttackMode) (Fighter5AttackState, error) {
	if mode != ChuGroundSpecial && mode != ChuAirSpecial {
		return SelectFighter5Attack(state, mode)
	}
	body := &state.Body
	request := body.Request
	if mode == ChuGroundSpecial {
		switch request {
		case 1, 3:
			return SelectFighter5Attack(state, mode)
		case 6:
			if body.Health > 111 || state.ChildSize != 0 {
				return state, nil
			}
			variant, ok := fighter5ProjectileVariant(state.Controls.Changed)
			if !ok || !spendChuEnergy(&state.ChuAttackState, 200) {
				return state, nil
			}
			body.Gravity = int32(uint32(variant) << 24)
			state.AlternateVelocity &= 0xffff
			body.Request = 0
			enterChuAttack(&state.ChuAttackState, 0x31, 0xa3, 0, false)
			return state, nil
		}
	}
	if request != 4 || state.ChildSize != 0 || mode == ChuAirSpecial && (body.Ground>>16)-(body.Y>>16) > 128 {
		return state, nil
	}
	variant, ok := fighter5ProjectileVariant(state.Controls.Changed)
	if !ok || !spendChuEnergy(&state.ChuAttackState, 12) {
		return state, nil
	}
	if mode == ChuAirSpecial {
		body.Request = 0
		body.Gravity = 3 << 24
		enterChuAttack(&state.ChuAttackState, 0x30, 0xac, 0, false)
	} else {
		setFighter5Projectile(&state, variant, 0x2f)
	}
	return state, nil
}

func (w *ChuWorldState) yomiTarget(source WorldObject) (WorldObject, bool) {
	var nearest WorldObject
	distance := int32(1 << 30)
	for id := uint16(0x8400); id < 0x9400; id += 0x400 {
		other := w.Objects[id]
		if other.Header.Behavior != 0x12668 || other.Body.Health < 0 || other.Body.Team == source.Body.Team || other.Body.Ground>>16 != source.Body.Ground>>16 {
			continue
		}
		d := (other.Body.X >> 16) - (source.Body.X >> 16)
		if d < 0 {
			d = -d
		}
		if d < distance {
			nearest, distance = other, d
		}
	}
	return nearest, nearest.ObjectID != 0
}

func (w *ChuWorldState) guideYomiShot(shot WorldObject) WorldObject {
	bit := yomiBit(shot.ObjectID)
	if w.Yomi.Slots&bit == 0 || shot.Header.Behavior == 0x146ba || w.Clock.PauseFlags&128 != 0 || w.Clock.SlowFlag != 0 {
		return shot
	}
	body := &shot.Body
	variant := uint8(uint32(body.Gravity) >> 24)
	ultimate := shot.Header.Behavior == 0x143e4
	if shot.Header.Stage == 0 {
		w.Yomi.Empowered = w.Yomi.Empowered&^bit | w.Yomi.Charged&bit
		w.Yomi.Charged &^= bit
		body.Team -= 16
		body.ActionKind, body.Pose = 1, 0x14
		body.VelocityX, body.VerticalVelocity = 7<<16, 0
		body.Y += 18 << 16
		switch {
		case ultimate:
			body.Pose, body.VelocityX = 0x19, 5<<16
		case variant == 1:
			body.Pose, body.VelocityX = 0x15, 5<<16
		case variant == 2:
			body.Pose, body.VerticalVelocity = 0x15, -4<<16
		case variant == 3:
			body.Pose, body.VerticalVelocity = 0x16, 4<<16
		}
		if body.Facing&1 != 0 {
			body.VelocityX = -body.VelocityX
		}
	}
	if variant == 1 || ultimate {
		if target, ok := w.yomiTarget(shot); ok {
			dy := (target.Body.Y >> 16) - 40 - (body.Y >> 16)
			body.VerticalVelocity = clampYomiVelocity(body.VerticalVelocity+min(1, max(-1, dy))*0x4000, dy)
		}
	}
	return shot
}

func clampYomiVelocity(speed, dy int32) int32 {
	if dy >= -2 && dy <= 2 {
		return 0
	}
	return min(2<<16, max(-2<<16, speed))
}

func (w *ChuWorldState) yomiContact(o WorldObject, c *CollisionActor) {
	bit := yomiBit(o.ObjectID)
	c.Yomi = o.Header.Behavior == 0x12668 && w.Yomi.Slots&bit != 0
	switch o.Header.Behavior {
	case 0x1313e, 0x12ee8, 0x1300c, 0x147ae:
		c.DemonShot = true
	case 0x1414e, 0x143e4:
		c.DemonShot = w.Yomi.Slots&bit != 0
		if c.DemonShot && w.Yomi.Empowered&bit != 0 {
			c.AttackValue = uint8(min(255, int(c.AttackValue)+12))
		}
	}
}

func absorbYomiShot(a, b *AttackContactActor) bool {
	if !b.Yomi || !a.DemonShot || b.GuardMask == 0 || b.Health < 0 {
		return false
	}
	b.Absorbed = true
	b.AuxiliaryB8 = min(223<<16, b.AuxiliaryB8+(18<<16))
	b.HitStopTicks, b.Shake = 0, 0
	return true
}

func (w *ChuWorldState) yomiDraw(id uint16) uint16 {
	bit := yomiBit(id)
	if w.Yomi.Slots&bit == 0 {
		return 0
	}
	o := w.Objects[id]
	var code uint16
	switch o.Header.Behavior {
	case 0x12668:
		code = 0x8000 | uint16(o.Body.Pose)
		if w.Yomi.Charged&bit != 0 {
			code |= 0x4000
		}
	case 0x1414e:
		code = 0x1000
		if w.Yomi.Empowered&bit != 0 {
			code = 0x2000
		}
	case 0x143e4:
		code = 0x2000
	case 0x146ba:
		code = 0x3000
	}
	return code
}
