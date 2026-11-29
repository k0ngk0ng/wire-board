package engine

func Advance(s *State, targetFrame int64) {
	if s.Finished {
		return
	}
	for s.Frame < targetFrame && !s.Finished {
		stepFrame(s)
	}
}

func stepFrame(s *State) {
	s.Frame++
	var active [2]Input
	var prevButtons [2]int
	for seat := range 2 {
		si := &s.Inputs[seat]
		prevButtons[seat] = si.PrevButtons
		if len(si.Pending) > 0 {
			next := si.Pending[0]
			si.Pending = si.Pending[1:]
			si.Current = next
			si.AppliedSeq = next.Seq
		}
		active[seat] = si.Current
		si.PrevButtons = active[seat].Buttons
		if si.Current.Cancel {
			si.Current = Input{Seq: si.Current.Seq}
		}
	}

	switch s.Phase {
	case "countdown":
		if s.Frame >= s.PhaseUntil {
			s.Phase = "kickoff"
			s.PhaseUntil = s.Frame + KickoffAutoFrame
			emitEvent(s, "whistle", -1, s.KickoffSide, 0, 0)
		}
		return
	case "goal":
		stepBallInNet(s)
		if s.Frame >= s.PhaseUntil {
			if s.Half == 3 {
				s.Finished = true
				s.Phase = "finished"
				emitEvent(s, "fulltime", -1, -1, 0, 0)
				return
			}
			s.setupKickoff(1-s.LastScorer, "kickoff", s.Frame+KickoffAutoFrame)
			emitEvent(s, "whistle", -1, s.KickoffSide, 0, 0)
		}
		return
	case "halftime":
		if s.Frame >= s.PhaseUntil {
			s.Half = 2
			s.AttackDir = [2]int{-1, 1}
			s.setupKickoff(1, "kickoff", s.Frame+KickoffAutoFrame)
			emitEvent(s, "whistle", -1, 1, 0, 0)
		}
		return
	}

	s.MatchClockFrame++
	if s.Phase == "kickoff" && s.Frame >= s.PhaseUntil {
		s.Phase = "play"
		s.PhaseUntil = 0
	} else if (s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick") && s.Frame >= s.PhaseUntil {
		s.Phase = "play"
		s.PhaseUntil = 0
		if s.Ball.Owner >= 0 {
			taker := &s.Players[s.Ball.Owner]
			kind := "pass"
			if taker.Role == "keeper" {
				kind = "loft"
			}
			startKickAction(s, taker, kind, taker.FacingX, taker.FacingY)
		}
	}

	for seat := range 2 {
		applySeatInput(s, seat, active[seat], prevButtons[seat])
	}

	pressHelper := [2]int{-1, -1}
	keeperRush := [2]bool{false, false}
	if s.Phase == "play" {
		for side := range 2 {
			opponentHasBall := s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != side
			if active[side].Buttons&BtnShoot != 0 && opponentHasBall {
				bestID := -1
				bestDist := int64(1 << 62)
				for i := range s.Players {
					p := &s.Players[i]
					if p.Side != side || p.Role == "keeper" || i == s.Controlled[side] {
						continue
					}
					d := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
					if d < bestDist {
						bestDist = d
						bestID = i
					}
				}
				pressHelper[side] = bestID
			}
			if active[side].Buttons&BtnThrough != 0 && (s.Ball.Owner < 0 || opponentHasBall) {
				keeperRush[side] = true
			}
		}
	}

	for i := range s.Players {
		p := &s.Players[i]
		if i == s.Controlled[p.Side] {
			continue
		}
		if s.Phase == "goal_kick" && i == s.Ball.Owner {
			continue
		}
		if p.ActionTick > 0 {
			progressPlayerAction(s, p)
			continue
		}
		if p.Role == "keeper" {
			stepKeeperAI(s, p, keeperRush[p.Side])
		} else {
			stepTeammateAI(s, p, pressHelper[p.Side] == i)
		}
	}

	separatePlayers(s)
	stepBall(s)

	if s.Ball.Owner >= 0 {
		s.Stats[s.Players[s.Ball.Owner].Side].PossessionTicks++
	}

	if s.Phase == "play" {
		checkClockTransitions(s)
	}
}

func checkClockTransitions(s *State) {
	if s.Half == 1 && s.MatchClockFrame >= s.HalfFrames {
		s.Phase = "halftime"
		s.PhaseUntil = s.Frame + HalftimeFrames
		emitEvent(s, "halftime", -1, -1, 0, 0)
		return
	}
	if s.Half == 2 && s.MatchClockFrame >= s.HalfFrames*2 {
		if s.Score[0] == s.Score[1] && s.Options.Overtime == "golden" {
			s.Half = 3
			s.OvertimeEndFrame = s.MatchClockFrame + OvertimeSeconds*FPS
			s.setupKickoff(0, "kickoff", s.Frame+KickoffAutoFrame)
			emitEvent(s, "overtime", -1, 0, 0, 0)
			return
		}
		s.Finished = true
		s.Phase = "finished"
		emitEvent(s, "fulltime", -1, -1, 0, 0)
		return
	}
	if s.Half == 3 && s.MatchClockFrame >= s.OvertimeEndFrame {
		s.Finished = true
		s.Phase = "finished"
		emitEvent(s, "fulltime", -1, -1, 0, 0)
	}
}

func stepTeammateAI(s *State, p *Player, pressing bool) {
	if pressing {
		attemptStandingPoke(s, p)
		if s.Ball.Owner == p.ID {
			return
		}
		targetX := clampInt(s.Ball.X, -PitchHalfX+2000, PitchHalfX-2000)
		targetY := clampInt(s.Ball.Y, -PitchHalfY+2000, PitchHalfY-2000)
		mx, my := scaledVector(targetX-p.X, targetY-p.Y, 1000)
		needSprint := distSq(p.X, p.Y, targetX, targetY) > int64(1600)*int64(1600) && p.Stamina > 200
		movePlayer(s, p, mx, my, needSprint)
		return
	}
	dir := s.AttackDir[p.Side]
	baseX := p.HomeX * dir
	baseY := p.HomeY * dir
	ownerSide := -1
	if s.Ball.Owner >= 0 {
		ownerSide = s.Players[s.Ball.Owner].Side
	}
	targetX := baseX + (s.Ball.X-baseX)*45/100
	targetY := baseY + (s.Ball.Y-baseY)*30/100
	if ownerSide == p.Side {
		switch p.Role {
		case "forward":
			targetX = clampInt(s.Ball.X+dir*16000, -PitchHalfX+5000, PitchHalfX-5000)
		case "support":
			targetX = clampInt(s.Ball.X+dir*10000, -PitchHalfX+6000, PitchHalfX-6000)
			if p.HomeY*dir < 0 {
				targetY = clampInt(s.Ball.Y-14000, -PitchHalfY+4000, PitchHalfY-4000)
			} else {
				targetY = clampInt(s.Ball.Y+14000, -PitchHalfY+4000, PitchHalfY-4000)
			}
		case "defender":
			targetX = clampInt(baseX+dir*14000, -PitchHalfX+10000, PitchHalfX-10000)
		}
	} else {
		ownGoalX := -dir * PitchHalfX
		targetX = (ownGoalX + s.Ball.X*2) / 3
		if p.Role == "defender" {
			targetX = (ownGoalX*2 + s.Ball.X) / 3
		}
		if p.Role == "forward" {
			targetX = clampInt(s.Ball.X-dir*4000, -PitchHalfX+8000, PitchHalfX-8000)
		}
	}
	targetX = clampInt(targetX, -PitchHalfX+3000, PitchHalfX-3000)
	targetY = clampInt(targetY, -PitchHalfY+3000, PitchHalfY-3000)
	dx := targetX - p.X
	dy := targetY - p.Y
	if distSq(p.X, p.Y, targetX, targetY) < int64(900)*int64(900) {
		movePlayer(s, p, 0, 0, false)
		fx, fy := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
		return
	}
	mx, my := scaledVector(dx, dy, 1000)
	needSprint := distSq(p.X, p.Y, targetX, targetY) > int64(14000)*int64(14000) && p.Stamina > 350
	movePlayer(s, p, mx, my, needSprint)
	if s.Phase != "play" {
		enforceSetPieceDistance(s, p)
	}
}

func stepKeeperAI(s *State, p *Player, rush bool) {
	dir := s.AttackDir[p.Side]
	ownGoalX := -dir * PitchHalfX
	if s.Ball.Owner == p.ID {
		p.KeeperHold++
		p.DiveDir = 0
		movePlayer(s, p, 0, 0, false)
		p.FacingX = dir * 1000
		p.FacingY = 0
		if p.KeeperHold >= 28 {
			p.KeeperHold = 0
			startKickAction(s, p, "loft", dir*1000, clampInt(s.Players[s.Controlled[p.Side]].Y-p.Y, -600, 600))
		}
		return
	}
	p.KeeperHold = 0
	if p.DiveDir != 0 && s.Ball.Owner != -1 {
		p.DiveDir = 0
	}
	if rush && absInt(s.Ball.X-ownGoalX) <= 32000 {
		if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != p.Side && distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(980)*int64(980) {
			victim := &s.Players[s.Ball.Owner]
			victim.Charge = 0
			if victim.ActionTick < 0 {
				victim.Action = "idle"
				victim.ActionTick = 0
			}
			s.Ball.Owner = p.ID
			s.Ball.LastTouch = p.ID
			s.Ball.LastTouchSide = p.Side
			s.Ball.ControlLockPlayer = victim.ID
			s.Ball.ControlLockUntil = s.Frame + 22
			s.Stats[p.Side].Saves++
			emitEvent(s, "save", p.ID, p.Side, p.X, p.Y)
			return
		}
		distFromGoal := clampInt((s.Ball.X-ownGoalX)*dir, 1800, 24000)
		targetX := ownGoalX + dir*distFromGoal
		targetY := clampInt(s.Ball.Y, -16000, 16000)
		p.DiveDir = 0
		mx, my := scaledVector(targetX-p.X, targetY-p.Y, 1000)
		movePlayer(s, p, mx, my, true)
		return
	}
	ballApproaching := s.Ball.Owner == -1 && (s.Ball.VX*dir < -180) && absInt(s.Ball.X-ownGoalX) < 28000
	targetX := ownGoalX + dir*2600
	targetY := clampInt(s.Ball.Y*65/100, -GoalHalfY+350, GoalHalfY-350)
	if ballApproaching && s.Ball.VX != 0 {
		ticksToLine := (targetX - s.Ball.X) / s.Ball.VX
		if ticksToLine > 0 && ticksToLine < 40 {
			predY := clampInt(s.Ball.Y+s.Ball.VY*ticksToLine, -GoalHalfY+200, GoalHalfY-200)
			targetY = predY
			if absInt(predY-p.Y) > 600 {
				if predY > p.Y {
					p.DiveDir = 1
				} else {
					p.DiveDir = -1
				}
			}
		}
	} else {
		p.DiveDir = 0
	}
	dx := targetX - p.X
	dy := targetY - p.Y
	if distSq(p.X, p.Y, targetX, targetY) < int64(250)*int64(250) {
		movePlayer(s, p, 0, 0, false)
		p.FacingX = dir * 1000
		p.FacingY = 0
		return
	}
	mx, my := scaledVector(dx, dy, 1000)
	movePlayer(s, p, mx, my, ballApproaching)
	p.FacingX = dir * 1000
	p.FacingY = 0
}

func separatePlayers(s *State) {
	minDist := 680
	minDistSq := int64(minDist) * int64(minDist)
	for i := range s.Players {
		for j := i + 1; j < len(s.Players); j++ {
			a := &s.Players[i]
			b := &s.Players[j]
			dx := b.X - a.X
			dy := b.Y - a.Y
			d2 := int64(dx)*int64(dx) + int64(dy)*int64(dy)
			if d2 >= minDistSq {
				continue
			}
			dist := int(isqrt(d2))
			nx, ny := 1000, 0
			if dist > 0 {
				nx = dx * 1000 / dist
				ny = dy * 1000 / dist
			}
			push := (minDist - dist) / 2
			if push < 1 {
				push = 1
			}
			a.X = clampInt(a.X-nx*push/1000, -PitchHalfX, PitchHalfX)
			a.Y = clampInt(a.Y-ny*push/1000, -PitchHalfY, PitchHalfY)
			b.X = clampInt(b.X+nx*push/1000, -PitchHalfX, PitchHalfX)
			b.Y = clampInt(b.Y+ny*push/1000, -PitchHalfY, PitchHalfY)
		}
	}
}

func stepBallInNet(s *State) {
	b := &s.Ball
	b.X += b.VX
	b.Y += b.VY
	b.Z += b.VZ
	if b.Z > BallRadius || b.VZ > 0 {
		b.VZ -= Gravity
	}
	if b.Z <= BallRadius {
		b.Z = BallRadius
		if b.VZ < -28 {
			b.VZ = (-b.VZ) * 48 / 100
		} else {
			b.VZ = 0
		}
	}
	b.VX = b.VX * 920 / 1000
	b.VY = b.VY * 920 / 1000
	netLimitX := PitchHalfX + GoalDepth - BallRadius
	if b.X > netLimitX {
		b.X = netLimitX
		b.VX = -absInt(b.VX) * 30 / 100
	} else if b.X < -netLimitX {
		b.X = -netLimitX
		b.VX = absInt(b.VX) * 30 / 100
	}
	netLimitY := GoalHalfY - BallRadius
	if b.Y > netLimitY {
		b.Y = netLimitY
		b.VY = -absInt(b.VY) * 30 / 100
	} else if b.Y < -netLimitY {
		b.Y = -netLimitY
		b.VY = absInt(b.VY) * 30 / 100
	}
}

func stepBall(s *State) {
	b := &s.Ball
	if b.Owner >= 0 {
		owner := &s.Players[b.Owner]
		b.X = owner.X + owner.FacingX*DribbleOffset/1000
		b.Y = owner.Y + owner.FacingY*DribbleOffset/1000
		b.Z = BallRadius
		b.VX = owner.VX
		b.VY = owner.VY
		b.VZ = 0
		return
	}

	prevX, prevY, prevZ := b.X, b.Y, b.Z
	b.X += b.VX
	b.Y += b.VY
	b.Z += b.VZ
	inAir := b.Z > BallRadius || b.VZ > 0
	if inAir {
		b.VZ -= Gravity
		b.VX = b.VX * 997 / 1000
		b.VY = b.VY * 997 / 1000
	} else {
		b.VX = b.VX * 984 / 1000
		b.VY = b.VY * 984 / 1000
		if absInt(b.VX) < 4 {
			b.VX = 0
		}
		if absInt(b.VY) < 4 {
			b.VY = 0
		}
	}
	if b.Z <= BallRadius {
		b.Z = BallRadius
		if b.VZ < -28 {
			b.VZ = (-b.VZ) * 48 / 100
			if b.VZ > 60 {
				emitEvent(s, "bounce", -1, -1, b.X, b.Y)
			}
		} else {
			b.VZ = 0
		}
	}

	if checkGoalFrameCollision(s, prevX, prevY, prevZ) {
		return
	}

	if goalEnd := IsGoal(b.X, b.Y, b.Z); goalEnd != 0 {
		scoringSide := 0
		if s.AttackDir[0] != goalEnd {
			scoringSide = 1
		}
		s.Score[scoringSide]++
		s.LastScorer = scoringSide
		emitEvent(s, "goal", b.LastTouch, scoringSide, b.X, b.Y)
		if s.Half == 3 {
			s.Finished = true
			s.Phase = "finished"
			s.PhaseUntil = 0
			emitEvent(s, "fulltime", -1, scoringSide, b.X, b.Y)
			return
		}
		s.Phase = "goal"
		s.PhaseUntil = s.Frame + GoalPauseFrames
		return
	}

	if checkBallCapture(s) {
		return
	}

	if s.Phase == "play" {
		checkOutOfBounds(s)
	}
}

func checkGoalFrameCollision(s *State, prevX, prevY, prevZ int) bool {
	b := &s.Ball
	hitR := GoalPostRadius + BallRadius
	hitRSq := int64(hitR) * int64(hitR)
	for _, endSign := range []int{-1, 1} {
		goalX := endSign * PitchHalfX
		crosses := (prevX <= goalX && b.X >= goalX-hitR) || (prevX >= goalX && b.X <= goalX+hitR)
		if !crosses && absInt(b.X-goalX) > hitR {
			continue
		}
		sampleY := b.Y
		sampleZ := b.Z
		if b.X != prevX {
			tNum := goalX - prevX
			tDen := b.X - prevX
			if tDen != 0 && ((tDen > 0 && tNum >= 0 && tNum <= tDen) || (tDen < 0 && tNum <= 0 && tNum >= tDen)) {
				sampleY = prevY + int(int64(b.Y-prevY)*int64(tNum)/int64(tDen))
				sampleZ = prevZ + int(int64(b.Z-prevZ)*int64(tNum)/int64(tDen))
			}
		}
		if sampleZ <= GoalHeight+hitR {
			for _, postSign := range []int{-1, 1} {
				postY := postSign * GoalHalfY
				if absInt(sampleY-postY) <= hitR || distSq(b.X, b.Y, goalX, postY) <= hitRSq {
					nx, ny := scaledVector(prevX-goalX, sampleY-postY, 1000)
					if nx*endSign >= 0 {
						nx = -endSign * 850
					}
					if nx == 0 && ny == 0 {
						nx = -endSign * 1000
					}
					b.X = goalX + nx*(hitR+40)/1000
					b.Y = postY + ny*(hitR+40)/1000
					speed := int(isqrt(int64(b.VX)*int64(b.VX) + int64(b.VY)*int64(b.VY)))
					rebound := max(speed*68/100, 180)
					b.VX = nx * rebound / 1000
					b.VY = ny * rebound / 1000
					emitEvent(s, "post", -1, -1, b.X, b.Y)
					return true
				}
			}
		}
		if absInt(sampleY) <= GoalHalfY+hitR && absInt(sampleZ-GoalHeight) <= hitR {
			nx, nz := scaledVector(prevX-goalX, sampleZ-GoalHeight, 1000)
			if nx*endSign >= 0 {
				nx = -endSign * 850
			}
			if nx == 0 && nz == 0 {
				nx = -endSign * 1000
			}
			b.X = goalX + nx*(hitR+40)/1000
			b.Z = max(BallRadius, GoalHeight+nz*(hitR+40)/1000)
			speed := int(isqrt(int64(b.VX)*int64(b.VX) + int64(b.VZ)*int64(b.VZ)))
			rebound := max(speed*65/100, 160)
			b.VX = nx * rebound / 1000
			b.VZ = nz * rebound / 1000
			emitEvent(s, "post", -1, -1, b.X, b.Y)
			return true
		}
	}
	return false
}

func checkBallCapture(s *State) bool {
	b := &s.Ball
	bestID := -1
	bestDist := int64(1 << 62)
	for i := range s.Players {
		p := &s.Players[i]
		if b.ControlLockPlayer == p.ID && s.Frame < b.ControlLockUntil {
			continue
		}
		reachXY := 740
		reachZ := 1350
		if p.Role == "keeper" {
			reachXY = 1080
			reachZ = 2280
		}
		if b.Z > reachZ {
			continue
		}
		d2 := distSq(p.X, p.Y, b.X, b.Y)
		if d2 <= int64(reachXY)*int64(reachXY) && d2 < bestDist {
			bestDist = d2
			bestID = i
		}
	}
	if bestID < 0 {
		return false
	}
	catcher := &s.Players[bestID]
	wasFastShot := catcher.Role == "keeper" && b.LastTouchSide != catcher.Side && (absInt(b.VX) > 380 || absInt(b.VY) > 380)
	b.Owner = catcher.ID
	b.LastTouch = catcher.ID
	b.LastTouchSide = catcher.Side
	b.VX = 0
	b.VY = 0
	b.VZ = 0
	b.Z = BallRadius
	if wasFastShot {
		s.Stats[catcher.Side].Saves++
		emitEvent(s, "save", catcher.ID, catcher.Side, catcher.X, catcher.Y)
	}
	if catcher.Role != "keeper" {
		s.Controlled[catcher.Side] = catcher.ID
	}
	return true
}

func checkOutOfBounds(s *State) {
	b := &s.Ball
	if absInt(b.Y) > PitchHalfY+BallRadius {
		awardSide := 1 - b.LastTouchSide
		if awardSide < 0 || awardSide > 1 {
			awardSide = 0
		}
		spotY := PitchHalfY - 200
		if b.Y < 0 {
			spotY = -PitchHalfY + 200
		}
		spotX := clampInt(b.X, -PitchHalfX+2500, PitchHalfX-2500)
		s.setupSetPiece("throw_in", awardSide, spotX, spotY)
		emitEvent(s, "throw_in", -1, awardSide, spotX, spotY)
		return
	}
	if absInt(b.X) > PitchHalfX+BallRadius {
		endSign := 1
		if b.X < 0 {
			endSign = -1
		}
		defendingSide := 1
		if s.AttackDir[0] != endSign {
			defendingSide = 0
		}
		if b.LastTouchSide == defendingSide {
			attackingSide := 1 - defendingSide
			spotX := endSign * (PitchHalfX - 400)
			spotY := PitchHalfY - 400
			if b.Y < 0 {
				spotY = -PitchHalfY + 400
			}
			s.setupSetPiece("corner", attackingSide, spotX, spotY)
			emitEvent(s, "corner", -1, attackingSide, spotX, spotY)
		} else {
			spotX := endSign * (PitchHalfX - 5200)
			spotY := 0
			s.setupSetPiece("goal_kick", defendingSide, spotX, spotY)
			emitEvent(s, "goal_kick", -1, defendingSide, spotX, spotY)
		}
	}
}
