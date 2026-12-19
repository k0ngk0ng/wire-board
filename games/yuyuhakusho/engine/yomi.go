package engine

const YomiID = 11
const yomiStance = 5

const (
	YomiListen uint8 = 0x50 + iota
	YomiRing
	YomiSeal
	YomiEclipse
	YomiFall
	YomiSweep
)

type YomiState struct {
	Slots   uint8
	Charged uint8
	Casts   [4]YomiCast `json:",omitzero"`
}

type YomiCast struct {
	Tick, Variant    uint8
	X, Y             int16
	Boost, Countered bool
}

type yomiContext struct {
	cast             YomiCast
	facing           uint8
	targetX, targetY int16
	charged          bool
}

func IsYomiTechnique(action uint8) bool { return action >= YomiListen && action <= YomiSweep }

func (w *ChuWorldState) YomiWon() bool {
	winner := w.Match.WinnerCode
	return w.Match.TeamResult == 0 && winner >= 1 && winner <= 4 && w.Yomi.Slots&(1<<(winner-1)) != 0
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
	if y.Slots != slots || y.Charged&^slots != 0 {
		return false
	}
	for i, cast := range y.Casts {
		if cast.Tick > 72 || cast.Variant > 2 || slots&(1<<i) == 0 && cast != (YomiCast{}) {
			return false
		}
	}
	return true
}

func yomiBit(id uint16) uint8 {
	if id < 0x8400 || id >= 0x9400 {
		return 0
	}
	return 1 << ((id - 0x8400) / 0x400)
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

func (w *ChuWorldState) yomiContext(o WorldObject) *yomiContext {
	index := (o.ObjectID - 0x8400) / 0x400
	ctx := &yomiContext{cast: w.Yomi.Casts[index], facing: o.Body.Facing, charged: w.Yomi.Charged&(1<<index) != 0}
	x := int16(o.Body.X >> 16)
	offset := int16(86)
	if o.Body.Facing != 0 {
		offset = -offset
	}
	ctx.targetX = min(w.Camera.Right-8, max(w.Camera.Left+8, x+offset))
	ctx.targetY = int16(o.Body.Ground>>16) - 40
	if target, ok := w.yomiTarget(o); ok {
		ctx.targetX, ctx.targetY = int16(target.Body.X>>16), int16(target.Body.Y>>16)-40
		if ctx.targetX < x {
			ctx.facing = 1
		} else if ctx.targetX > x {
			ctx.facing = 0
		}
	}
	return ctx
}

func (w *ChuWorldState) yomiContact(o WorldObject, c *CollisionActor) {
	bit := yomiBit(o.ObjectID)
	c.Yomi = o.Header.Behavior == 0x12668 && w.Yomi.Slots&bit != 0
	if c.Yomi {
		cast := w.Yomi.Casts[(o.ObjectID-0x8400)/0x400]
		c.Listening = c.ActionKind == YomiListen && cast.Tick < 13 && !cast.Countered
		c.DemonShot = c.ActionKind == YomiSeal || c.ActionKind == YomiEclipse
		return
	}
	switch o.Header.Behavior {
	case 0x1313e, 0x12ee8, 0x1300c, 0x147ae:
		c.DemonShot = true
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
	o := w.Objects[id]
	if o.Header.Behavior == 0x10522 && w.YomiWon() {
		return 1
	}
	bit := yomiBit(id)
	if w.Yomi.Slots&bit == 0 || o.Header.Behavior != 0x12668 {
		return 0
	}
	code := uint16(0x8000)
	if w.Yomi.Charged&bit != 0 {
		code |= 0x4000
	}
	if !IsYomiTechnique(o.Body.ActionKind) {
		return code | uint16(o.Body.Pose)
	}
	cast := w.Yomi.Casts[(id-0x8400)/0x400]
	if cast.Boost {
		code |= 0x4000
	}
	if cast.Countered {
		code |= 0x2000
	}
	return code | 0x1000 | uint16(cast.Variant)<<8 | uint16(o.Body.ActionKind)
}
