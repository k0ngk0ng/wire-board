package engine

func prepareYomiCommands(state CommandState) (CommandState, error) {
	for _, bind := range [...]struct {
		slot  uint8
		steps []uint8
	}{
		{6, []uint8{8, 0, 8, 255}},
		{7, []uint8{4, 0, 4, 255}},
		{2, []uint8{2, 0, 2, 255}},
		{3, []uint8{2, 10, 8, 255}},
		{5, []uint8{2, 0, 2, 8, 255}},
	} {
		next, err := RecognizeCommand(state, bind.slot, CommandDirection, CommandProgram{Window: 12, Steps: bind.steps})
		if err != nil {
			return state, err
		}
		if int(next.Indices[bind.slot]) == len(bind.steps)-1 {
			next.Request = bind.slot + 1
			next.Indices[bind.slot], next.Timeouts[bind.slot] = 0, 0
		}
		state = next
	}
	return state, nil
}

func selectYomiAttack(state ChuAttackState, mode ChuAttackMode, ctx *yomiContext) (ChuAttackState, error) {
	if mode == ChuAirAttack || mode == ChuGroundAttack {
		return selectMartialStrike(state, mode)
	}
	pressed := state.Controls.Pressed | state.Controls.Changed&state.Controls.Held
	variant := uint8(0)
	if pressed&ButtonA == 0 {
		if pressed&ButtonB != 0 {
			variant = 1
		} else if pressed&ButtonC != 0 {
			variant = 2
		}
	}
	request := state.Body.Request
	if state.Controls.Held&(ButtonA|ButtonB|ButtonC) == ButtonA|ButtonB && pressed&(ButtonA|ButtonB) != 0 {
		request = 1
	}
	if mode == ChuAirSpecial && request != 4 {
		return state, nil
	}
	var action uint8
	var cost int16
	switch request {
	case 1:
		action, cost = YomiListen, 16
		if state.Controls.Held&ButtonDown != 0 {
			action = YomiSweep
		}
	case 3:
		if pressed&(ButtonA|ButtonB) == 0 {
			return state, nil
		}
		action, cost = YomiRing, 14
		if variant == 1 {
			cost = 8
		}
	case 4, 6:
		if state.ChildSize != 0 || pressed&(ButtonA|ButtonB|ButtonC) == 0 {
			return state, nil
		}
		action, cost = YomiSeal, 12
		if mode == ChuAirSpecial {
			if (state.Body.Ground>>16)-(state.Body.Y>>16) > 128 {
				return state, nil
			}
			action = YomiFall
		} else if request == 6 {
			if state.Body.Health > 111 {
				return state, nil
			}
			action, cost = YomiEclipse, 200
		}
	default:
		return state, nil
	}
	if !spendChuEnergy(&state, cost) {
		return state, nil
	}
	ctx.cast = YomiCast{X: ctx.targetX, Y: ctx.targetY, Variant: variant, Boost: ctx.charged}
	ctx.charged = false
	if action == YomiSeal && variant == 2 {
		ctx.cast.Y = int16(state.Body.Ground>>16) - 92
	}
	if action != YomiFall {
		state.Body.Facing = ctx.facing
	}
	state.Body.Request = 0
	state.Body.Commands = [16]uint8{}
	state.Body.VelocityX, state.Body.VerticalVelocity = 0, 0
	pose := uint8(0)
	if action == YomiSweep {
		pose = 2
	}
	if action == YomiFall {
		pose = 8
	}
	enterChuAttack(&state, action, pose, 0, false)
	return state, nil
}

func advanceYomiTechnique(body *FighterBodyState, c *YomiCast) {
	c.Tick++
	direction := int32(1)
	if body.Facing != 0 {
		direction = -1
	}
	var duration uint8
	switch body.ActionKind {
	case YomiListen:
		duration = 29
		if c.Countered && c.Tick >= 13 && c.Tick <= 15 {
			body.X += direction * 6 << 16
		}
	case YomiRing:
		duration = 33
		if c.Variant == 1 {
			duration = 21
		}
	case YomiSeal:
		duration = 42
		if c.Variant != 0 {
			duration = 31
		}
	case YomiSweep:
		duration = 25
		if c.Tick >= 4 && c.Tick <= 8 {
			body.X += direction * 3 << 16
		}
	case YomiEclipse:
		duration = 71
	case YomiFall:
		if c.Tick >= 5 && c.Tick < 24 {
			body.X += direction * 3 << 16
			body.Y = min(body.Ground, body.Y+(8<<16))
			if body.Y >= body.Ground {
				c.Tick = 24
				body.ExtraJump = 0
				body.Pose = 2
			}
		}
		duration = 38
	}
	body.GroundActionState = ResetActionState(body.GroundActionState)
	body.EnabledStages = 0
	if c.Tick >= duration {
		body.ActionKind, body.Pose, body.EnabledStages = 0, 0, 0x0b
		body.Request = 0
		*c = YomiCast{}
	}
}

func submitYomiAttack(state *ChuTailState, c YomiCast) {
	body := &state.Body
	body.EnabledStages, body.Auxiliary64 = 0, 0
	state.GuardMask, state.AttackValue = 0, 0
	x, y := int16(body.X>>16), int16(body.Y>>16)
	hit := AnimationShapeRecord{Owner: state.ObjectID, X: x, Y: y - 36, Width: 40, Height: 38}
	damage, reaction, flags := uint8(0), uint8(5), uint8(0x2e)
	first := true
	switch body.ActionKind {
	case YomiListen:
		if !c.Countered || c.Tick != 15 {
			return
		}
		damage = 32
		hit.Width = 64
	case YomiRing:
		start, reach := uint8(15), uint8(108)
		damage = 22
		if c.Variant == 1 {
			start, reach, damage = 8, 72, 14
		}
		if c.Tick < start || c.Tick > start+2 {
			return
		}
		first = c.Tick == start
		hit.Width = reach - (start+2-c.Tick)*24
	case YomiSeal:
		at := [...]uint8{28, 18, 20}[c.Variant]
		if c.Tick != at {
			return
		}
		damage = [...]uint8{24, 15, 19}[c.Variant]
		reaction = 1
		hit.X, hit.Y = c.X, c.Y
		hit.Width = [...]uint8{19, 15, 24}[c.Variant]
		hit.Height = hit.Width
	case YomiEclipse:
		hit.X, hit.Y, hit.Width, hit.Height = c.X, c.Y, 65, 64
		switch c.Tick {
		case 16, 27, 38:
			damage, reaction, flags = 8, 2, 0x2c
		case 51:
			damage = 42
		default:
			return
		}
	case YomiFall:
		if c.Tick != 24 {
			return
		}
		damage, hit.Width, hit.Y, hit.Height = 23, 58, y-19, 20
	case YomiSweep:
		if c.Tick != 9 {
			return
		}
		damage, hit.Y, hit.Height, hit.Width, flags = 17, y-11, 11, 52, 0x29
	default:
		return
	}
	if c.Boost && (body.ActionKind != YomiEclipse || c.Tick == 51) {
		damage += 12
	}
	if first {
		state.TargetMask = 0xffffffff
	}
	state.AttackValue, state.StunDamage, state.EffectKind, state.Reaction = damage, damage/2, 2, reaction
	body.Auxiliary64 = flags
	buffer := &state.Buffers[0]
	if buffer.Offset < 256 {
		buffer.Records[buffer.Offset/16] = hit
		buffer.Offset += 16
	}
}
