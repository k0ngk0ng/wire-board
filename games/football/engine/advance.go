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
			s.PhaseUntil = s.Frame + scaledFrames(KickoffAutoFrame, s.Options.GameSpeed)
			s.Referee.Action = "whistle"
			emitEvent(s, "whistle", -1, s.KickoffSide, 0, 0)
		}
		return
	case "goal":
		stepBallInNet(s)
		stepReferee(s)
		if s.Frame >= s.PhaseUntil {
			if s.Half == 3 {
				s.Finished = true
				s.Phase = "finished"
				emitEvent(s, "fulltime", -1, -1, 0, 0)
				return
			}
			s.setupKickoff(1-s.LastScorer, "kickoff", s.Frame+scaledFrames(KickoffAutoFrame, s.Options.GameSpeed))
			emitEvent(s, "whistle", -1, s.KickoffSide, 0, 0)
		}
		return
	case "halftime":
		stepReferee(s)
		if s.Frame >= s.PhaseUntil {
			for i := range s.Players {
				s.Players[i].Stamina = clampInt(s.Players[i].Stamina+450, 0, MaxStamina)
				s.Players[i].Exhausted = false
			}
			s.Half = 2
			s.AttackDir = [2]int{-1, 1}
			s.setupKickoff(1, "kickoff", s.Frame+scaledFrames(KickoffAutoFrame, s.Options.GameSpeed))
			emitEvent(s, "whistle", -1, 1, 0, 0)
		}
		return
	case "foul":
		for i := range s.Players {
			p := &s.Players[i]
			if p.Action == "fallen" && p.ActionTick > 0 {
				progressPlayerAction(s, p)
			}
		}
		stepReferee(s)
		if s.Frame >= s.PhaseUntil {
			if s.ForfeitSide == 1 || s.ForfeitSide == 2 {
				offenderSide := s.ForfeitSide - 1
				winner := 1 - offenderSide
				s.Score[winner] = 3
				s.Score[offenderSide] = 0
				s.Finished = true
				s.Phase = "finished"
				s.PhaseUntil = 0
				s.Referee.Action = "whistle"
				s.Referee.Card = ""
				emitEvent(s, "fulltime", -1, winner, 0, 0)
				return
			}
			if s.FoulIsPenalty {
				spotX := s.AttackDir[s.FoulSide] * (PitchHalfX - PenaltySpotDist)
				s.setupSetPiece("penalty", s.FoulSide, spotX, 0)
				emitEvent(s, "penalty", -1, s.FoulSide, spotX, 0)
			} else {
				s.setupSetPiece("free_kick", s.FoulSide, s.FoulSpotX, s.FoulSpotY)
				emitEvent(s, "free_kick", -1, s.FoulSide, s.FoulSpotX, s.FoulSpotY)
			}
		}
		return
	case "offside", "backpass":
		stepReferee(s)
		if s.Frame >= s.PhaseUntil {
			s.setupSetPiece("free_kick", s.FoulSide, s.FoulSpotX, s.FoulSpotY)
			emitEvent(s, "free_kick", -1, s.FoulSide, s.FoulSpotX, s.FoulSpotY)
		}
		return
	case "shootout_pause":
		if s.Shootout != nil && s.Shootout.LastOutcome == "goal" {
			stepBallInNet(s)
		}
		stepReferee(s)
		if s.Frame >= s.PhaseUntil {
			if winner := shootoutWinner(s.Shootout); winner >= 0 {
				s.Finished = true
				s.Phase = "finished"
				s.PhaseUntil = 0
				emitEvent(s, "fulltime", -1, winner, 0, 0)
				return
			}
			s.Shootout.Turn++
			s.Shootout.KickerSide = 1 - s.Shootout.KickerSide
			s.Shootout.Round = s.Shootout.Turn/2 + 1
			s.setupShootoutKick()
		}
		return
	case "shootout_aim", "shootout_live":
		if s.Shootout == nil {
			s.Finished = true
			s.Phase = "finished"
			return
		}
		if s.Phase == "shootout_aim" && s.Frame >= s.PhaseUntil {
			kicker := &s.Players[s.Shootout.KickerID]
			aimY := 720
			if s.Shootout.Turn%2 == 0 {
				aimY = -720
			}
			kicker.Charge = 28
			s.Phase = "shootout_live"
			s.PhaseUntil = s.Frame + scaledFrames(ShootoutLiveLimit, s.Options.GameSpeed)
			s.Shootout.ShotLaunched = true
			startKickAction(s, kicker, "shot", 1000, aimY)
		}
		for seat := range 2 {
			applySeatInput(s, seat, active[seat], prevButtons[seat])
		}
		stepShootoutBall(s)
		stepReferee(s)
		return
	}

	if (s.Phase == "throw_in" || s.Phase == "corner") && !s.SetPieceReady {
		stepSetPieceApproach(s, active, prevButtons)
		return
	}

	s.MatchClockFrame++
	if s.Phase == "kickoff" && s.Frame >= s.PhaseUntil {
		s.Phase = "play"
		s.PhaseUntil = 0
		if s.Ball.Owner >= 0 {
			taker := &s.Players[s.Ball.Owner]
			s.NoOffsideKick = true
			s.KickoffLaunch = true
			aimX, aimY := taker.FacingX, taker.FacingY
			if s.KickoffPartner >= 0 && s.KickoffPartner < len(s.Players) {
				partner := &s.Players[s.KickoffPartner]
				aimX, aimY = scaledVector(partner.X-taker.X, partner.Y-taker.Y, 1000)
			}
			startKickAction(s, taker, "pass", aimX, aimY)
		}
	} else if (s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" || s.Phase == "free_kick" || s.Phase == "penalty") && s.Frame >= s.PhaseUntil {
		prevPhase := s.Phase
		s.Phase = "play"
		s.PhaseUntil = 0
		s.WallPlayers = nil
		if s.Ball.Owner >= 0 {
			taker := &s.Players[s.Ball.Owner]
			kind := "pass"
			if prevPhase == "penalty" {
				kind = "shot"
				taker.Charge = 30
			} else if prevPhase == "throw_in" {
				kind = "throw_in"
				s.NoOffsideKick = true
			} else if prevPhase == "corner" {
				kind = "loft"
				taker.Charge = 30
				s.NoOffsideKick = true
			} else if prevPhase == "goal_kick" || taker.Role == "keeper" {
				kind = "loft"
				taker.Charge = 44
				s.NoOffsideKick = true
			}
			startKickAction(s, taker, kind, taker.FacingX, taker.FacingY)
		}
	}

	for seat := range 2 {
		applySeatInput(s, seat, active[seat], prevButtons[seat])
		if s.Phase == "foul" || s.Phase == "offside" || s.Phase == "backpass" {
			return
		}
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
					if p.Side != side || p.Role == "keeper" || p.SentOff || p.Action == "fallen" || i == s.Controlled[side] {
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
		if p.SentOff {
			continue
		}
		if i == s.Controlled[p.Side] {
			continue
		}
		if s.Phase == "goal_kick" && i == s.Ball.Owner {
			continue
		}
		if p.ActionTick > 0 {
			progressPlayerAction(s, p)
			if s.Phase == "foul" || s.Phase == "offside" || s.Phase == "backpass" {
				return
			}
			continue
		}
		if p.Role == "keeper" {
			stepKeeperAI(s, p, keeperRush[p.Side])
		} else {
			stepTeammateAI(s, p, pressHelper[p.Side] == i)
		}
	}

	for side := range 2 {
		ctrl := s.Controlled[side]
		if ctrl >= 0 && ctrl < len(s.Players) && s.Players[ctrl].Role == "keeper" && s.Ball.Owner != ctrl && s.Phase == "play" {
			ownGoalX := -s.AttackDir[side] * PitchHalfX
			oppOwns := s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != side
			if oppOwns || (s.Ball.PassTarget < 0 && absInt(s.Ball.X-ownGoalX) > 20000) {
				switchPlayer(s, side, true, 0, 0)
			}
		}
	}

	separatePlayers(s)
	stepBall(s)
	stepReferee(s)

	if s.Ball.Owner >= 0 {
		s.Stats[s.Players[s.Ball.Owner].Side].PossessionTicks++
	}

	if s.Phase == "play" {
		checkClockTransitions(s)
	}
}

func stepSetPieceApproach(s *State, active [2]Input, prevButtons [2]int) {
	takerID := s.SetPieceTaker
	if takerID < 0 || takerID >= len(s.Players) {
		s.SetPieceReady = true
		return
	}
	taker := &s.Players[takerID]
	dx := s.SetPieceX - taker.X
	dy := s.SetPieceY - taker.Y
	if distSq(taker.X, taker.Y, s.SetPieceX, s.SetPieceY) <= int64(680)*int64(680) || s.Frame >= s.PhaseUntil {
		s.completeSetPieceArrival()
		stepReferee(s)
		return
	}
	mx, my := scaledVector(dx, dy, 1000)
	taker.VX = approachInt(taker.VX, mx*140/1000, AccelStep)
	taker.VY = approachInt(taker.VY, my*140/1000, AccelStep)
	taker.X = clampInt(taker.X+taker.VX, -PitchHalfX, PitchHalfX)
	taker.Y = clampInt(taker.Y+taker.VY, -PitchHalfY, PitchHalfY)
	if mx != 0 || my != 0 {
		taker.FacingX = mx
		taker.FacingY = my
	}
	taker.Action = "run"

	defSeat := 1 - s.SetPieceSide
	applySeatInput(s, defSeat, active[defSeat], prevButtons[defSeat])

	for i := range s.Players {
		p := &s.Players[i]
		if p.SentOff || i == takerID || i == s.Controlled[defSeat] {
			continue
		}
		if p.Role == "keeper" {
			stepKeeperAI(s, p, false)
		} else {
			stepTeammateAI(s, p, false)
		}
	}
	separatePlayers(s)
	stepReferee(s)
}

func shootoutWinner(so *ShootoutState) int {
	if so == nil {
		return -1
	}
	g0, g1 := so.Goals[0], so.Goals[1]
	k0, k1 := so.KicksTaken[0], so.KicksTaken[1]
	if k0 <= 5 && k1 <= 5 && !(k0 == 5 && k1 == 5) {
		rem0 := 5 - k0
		rem1 := 5 - k1
		if g0 > g1+rem1 {
			return 0
		}
		if g1 > g0+rem0 {
			return 1
		}
		return -1
	}
	if k0 == k1 && g0 != g1 {
		if g0 > g1 {
			return 0
		}
		return 1
	}
	return -1
}

func recordShootoutOutcome(s *State, scored bool, outcome string) {
	so := s.Shootout
	if so == nil {
		return
	}
	side := so.KickerSide
	so.KicksTaken[side]++
	if scored {
		so.Goals[side]++
		so.History[side] = append(so.History[side], "goal")
		emitEvent(s, "goal", so.KickerID, side, s.Ball.X, s.Ball.Y)
	} else {
		so.History[side] = append(so.History[side], "miss")
		if outcome == "saved" {
			emitEvent(s, "save", so.KeeperID, 1-side, s.Ball.X, s.Ball.Y)
		} else {
			emitEvent(s, "whistle", -1, side, s.Ball.X, s.Ball.Y)
		}
	}
	so.LastOutcome = outcome
	s.Phase = "shootout_pause"
	s.PhaseUntil = s.Frame + scaledFrames(ShootoutPauseFrames, s.Options.GameSpeed)
}

func stepShootoutBall(s *State) {
	b := &s.Ball
	if b.Owner >= 0 {
		owner := &s.Players[b.Owner]
		b.X = owner.X + owner.FacingX*DribbleOffset/1000
		b.Y = owner.Y + owner.FacingY*DribbleOffset/1000
		b.Z = BallRadius
		b.VX = 0
		b.VY = 0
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
	}
	if b.Z <= BallRadius {
		b.Z = BallRadius
		if b.VZ < -28 {
			b.VZ = (-b.VZ) * 48 / 100
		} else {
			b.VZ = 0
		}
	}

	if checkGoalFrameCollision(s, prevX, prevY, prevZ) {
		recordShootoutOutcome(s, false, "miss")
		return
	}

	if s.Shootout != nil {
		keeper := &s.Players[s.Shootout.KeeperID]
		reachXY := 960
		reachZ := 2100
		if keeper.Action == "dive" {
			reachXY = 1280
			reachZ = 2250
		}
		if s.Options.Difficulty == "easy" {
			reachXY -= 180
		} else if s.Options.Difficulty == "hard" {
			reachXY += 120
		}
		if b.Z <= reachZ && pointSegDistSq(keeper.X, keeper.Y, prevX, prevY, b.X, b.Y) <= int64(reachXY)*int64(reachXY) {
			b.VX = -absInt(b.VX) / 3
			b.VY = keeper.DiveDir * 240
			b.VZ = 90
			recordShootoutOutcome(s, false, "saved")
			return
		}
	}

	if checkGoalCrossed(prevX, prevY, prevZ, b.X, b.Y, b.Z) == 1 {
		recordShootoutOutcome(s, true, "goal")
		return
	}

	if b.X > PitchHalfX+BallRadius || b.X < -PitchHalfX || absInt(b.Y) > PitchHalfY+BallRadius || b.VX <= 25 || s.Frame >= s.PhaseUntil {
		recordShootoutOutcome(s, false, "miss")
	}
}

func checkClockTransitions(s *State) {
	if s.Half == 1 && s.MatchClockFrame >= s.HalfFrames {
		s.Phase = "halftime"
		s.PhaseUntil = s.Frame + scaledFrames(HalftimeFrames, s.Options.GameSpeed)
		s.Referee.Action = "whistle"
		emitEvent(s, "halftime", -1, -1, 0, 0)
		return
	}
	if s.Half == 2 && s.MatchClockFrame >= s.HalfFrames*2 {
		if s.Score[0] == s.Score[1] {
			if s.Options.Overtime == "penalties" {
				s.setupShootout()
				return
			}
			if s.Options.Overtime == "golden" {
				s.Half = 3
				s.OvertimeEndFrame = s.MatchClockFrame + int64(OvertimeSeconds)*int64(EffectiveFPS(s.Options))
				s.setupKickoff(0, "kickoff", s.Frame+scaledFrames(KickoffAutoFrame, s.Options.GameSpeed))
				emitEvent(s, "overtime", -1, 0, 0, 0)
				return
			}
		}
		s.Finished = true
		s.Phase = "finished"
		s.Referee.Action = "whistle"
		emitEvent(s, "fulltime", -1, -1, 0, 0)
		return
	}
	if s.Half == 3 && s.MatchClockFrame >= s.OvertimeEndFrame {
		s.Finished = true
		s.Phase = "finished"
		s.Referee.Action = "whistle"
		emitEvent(s, "fulltime", -1, -1, 0, 0)
	}
}

func stepReferee(s *State) {
	ref := &s.Referee
	var targetX, targetY int
	if s.Phase == "foul" {
		anchorX, anchorY := s.FoulSpotX, s.FoulSpotY
		if s.FoulActor >= 0 && s.FoulActor < len(s.Players) {
			anchorX = s.Players[s.FoulActor].X
			anchorY = s.Players[s.FoulActor].Y
		}
		targetX = clampInt(anchorX-1900, -PitchHalfX+3000, PitchHalfX-3000)
		targetY = clampInt(anchorY-1900, -PitchHalfY+2500, PitchHalfY-2500)
	} else {
		offsetX := -7000
		if s.Ball.X < 0 {
			offsetX = 7000
		}
		offsetY := -11500
		if s.Ball.Y < -8000 {
			offsetY = 11500
		}
		targetX = clampInt(s.Ball.X+offsetX, -PitchHalfX+8000, PitchHalfX-8000)
		targetY = clampInt(s.Ball.Y+offsetY, -PitchHalfY+5000, PitchHalfY-5000)
	}
	dx := targetX - ref.X
	dy := targetY - ref.Y
	d2 := distSq(ref.X, ref.Y, targetX, targetY)
	if d2 > int64(900)*int64(900) {
		mx, my := scaledVector(dx, dy, 1000)
		speed := 98
		if s.Phase == "foul" {
			speed = 136
		}
		ref.VX = approachInt(ref.VX, mx*speed/1000, 16)
		ref.VY = approachInt(ref.VY, my*speed/1000, 16)
		ref.X = clampInt(ref.X+ref.VX, -PitchHalfX+2500, PitchHalfX-2500)
		ref.Y = clampInt(ref.Y+ref.VY, -PitchHalfY+2500, PitchHalfY-2500)
		if s.Phase != "foul" {
			ref.Action = "run"
			ref.Card = ""
		}
	} else {
		ref.VX = approachInt(ref.VX, 0, 16)
		ref.VY = approachInt(ref.VY, 0, 16)
		ref.X = clampInt(ref.X+ref.VX, -PitchHalfX+2500, PitchHalfX-2500)
		ref.Y = clampInt(ref.Y+ref.VY, -PitchHalfY+2500, PitchHalfY-2500)
		if s.Phase == "play" {
			ref.Action = "idle"
			ref.Card = ""
		}
	}
	if s.Phase == "foul" {
		if s.FoulCard == "second_yellow" {
			ref.Action = "card"
			halfDur := scaledFrames(FoulCardPauseFrames, s.Options.GameSpeed) / 2
			if s.PhaseUntil-s.Frame > halfDur {
				ref.Card = "yellow"
			} else {
				ref.Card = "red"
			}
		} else if s.FoulCard != "" {
			ref.Action = "card"
			ref.Card = s.FoulCard
		} else {
			ref.Action = "whistle"
			ref.Card = ""
		}
	}
	lookX, lookY := s.Ball.X-ref.X, s.Ball.Y-ref.Y
	if s.Phase == "foul" && s.FoulActor >= 0 && s.FoulActor < len(s.Players) {
		lookX = s.Players[s.FoulActor].X - ref.X
		lookY = s.Players[s.FoulActor].Y - ref.Y
	}
	fx, fy := scaledVector(lookX, lookY, 1000)
	if fx != 0 || fy != 0 {
		ref.FacingX = fx
		ref.FacingY = fy
	}
}

func predictAerialLanding(b Ball) (int, int) {
	if b.PassTarget >= 0 && (b.PassTargetX != 0 || b.PassTargetY != 0) {
		return b.PassTargetX, b.PassTargetY
	}
	sx, sy, sz := b.X, b.Y, b.Z
	svx, svy, svz := b.VX, b.VY, b.VZ
	for range 80 {
		sx += svx
		sy += svy
		sz += svz
		svz -= Gravity
		svx = svx * 997 / 1000
		svy = svy * 997 / 1000
		if sz <= 1800 && svz < 0 {
			break
		}
	}
	return clampInt(sx, -PitchHalfX+1500, PitchHalfX-1500), clampInt(sy, -PitchHalfY+1500, PitchHalfY-1500)
}

func isClosestAerialContender(s *State, p *Player, landX, landY int) bool {
	myDist := distSq(p.X, p.Y, landX, landY)
	if myDist > int64(18000)*int64(18000) {
		return false
	}
	for i := range s.Players {
		other := &s.Players[i]
		if other.Side != p.Side || other.ID == p.ID || other.Role == "keeper" || other.SentOff || other.Action == "fallen" {
			continue
		}
		if distSq(other.X, other.Y, landX, landY) < myDist {
			return false
		}
	}
	return true
}

func stepTeammateAI(s *State, p *Player, pressing bool) {
	if s.Phase == "free_kick" || s.Phase == "goal_kick" {
		if isWallPlayer(s, p.ID) {
			movePlayer(s, p, 0, 0, false)
			fx, fy := scaledVector(s.SetPieceX-p.X, s.SetPieceY-p.Y, 1000)
			if fx != 0 || fy != 0 {
				p.FacingX = fx
				p.FacingY = fy
			}
			return
		}
		movePlayer(s, p, 0, 0, false)
		fx, fy := scaledVector(s.SetPieceX-p.X, s.SetPieceY-p.Y, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
		enforceSetPieceDistance(s, p)
		return
	}

	if s.Phase == "corner" {
		attDir := s.AttackDir[s.SetPieceSide]
		goalX := attDir * PitchHalfX
		boxSlotsY := []int{-6200, -1800, 2200, 6200, -10500}
		slot := p.ID % len(boxSlotsY)
		var tx, ty int
		if p.Side == s.SetPieceSide {
			if p.Role == "forward" || p.Role == "winger" || p.Role == "midfielder" {
				tx = goalX - attDir*(7200+(slot%3)*2600)
				ty = boxSlotsY[slot]
			} else {
				tx = goalX - attDir*28000
				ty = clampInt(p.HomeY*attDir, -18000, 18000)
			}
		} else {
			if p.Role == "defender" || p.Role == "midfielder" {
				tx = goalX - attDir*(6200+(slot%3)*2400)
				ty = boxSlotsY[slot]
			} else {
				tx = goalX - attDir*24000
				ty = clampInt(p.HomeY*s.AttackDir[p.Side], -18000, 18000)
			}
		}
		tx = clampInt(tx, -PitchHalfX+2500, PitchHalfX-2500)
		ty = clampInt(ty, -PitchHalfY+2500, PitchHalfY-2500)
		if distSq(p.X, p.Y, tx, ty) < int64(800)*int64(800) {
			movePlayer(s, p, 0, 0, false)
			fx, fy := scaledVector(s.SetPieceX-p.X, s.SetPieceY-p.Y, 1000)
			if fx != 0 || fy != 0 {
				p.FacingX = fx
				p.FacingY = fy
			}
			return
		}
		mx, my := scaledVector(tx-p.X, ty-p.Y, 1000)
		movePlayer(s, p, mx, my, false)
		return
	}

	if s.Phase == "play" && s.Ball.Owner == -1 && s.Ball.PassTarget == p.ID {
		var tx, ty int
		if s.Ball.PassKind == "loft" {
			toSpotDot := int64(s.Ball.PassTargetX-s.Ball.X)*int64(s.Ball.VX) + int64(s.Ball.PassTargetY-s.Ball.Y)*int64(s.Ball.VY)
			if toSpotDot > 0 || s.Ball.Z > 450 {
				tx = s.Ball.PassTargetX
				ty = s.Ball.PassTargetY
				if distSq(p.X, p.Y, tx, ty) <= int64(360)*int64(360) {
					movePlayer(s, p, 0, 0, false)
					fx, fy := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
					if fx != 0 || fy != 0 {
						p.FacingX = fx
						p.FacingY = fy
					}
					return
				}
			} else {
				tx = s.Ball.X + s.Ball.VX*4
				ty = s.Ball.Y + s.Ball.VY*4
			}
		} else if s.Ball.PassKind == "through" {
			toSpotDot := int64(s.Ball.PassTargetX-s.Ball.X)*int64(s.Ball.VX) + int64(s.Ball.PassTargetY-s.Ball.Y)*int64(s.Ball.VY)
			ballToSpot := distSq(s.Ball.X, s.Ball.Y, s.Ball.PassTargetX, s.Ball.PassTargetY)
			if toSpotDot > 0 && ballToSpot > int64(4500)*int64(4500) {
				tx = s.Ball.PassTargetX
				ty = s.Ball.PassTargetY
			} else {
				tx = s.Ball.X + s.Ball.VX*5
				ty = s.Ball.Y + s.Ball.VY*5
			}
		} else {
			tx = s.Ball.X + s.Ball.VX*4
			ty = s.Ball.Y + s.Ball.VY*4
		}
		tx = clampInt(tx, -PitchHalfX+1200, PitchHalfX-1200)
		ty = clampInt(ty, -PitchHalfY+1200, PitchHalfY-1200)
		mx, my := scaledVector(tx-p.X, ty-p.Y, 1000)
		needSprint := s.Ball.PassKind == "through" || distSq(p.X, p.Y, tx, ty) > int64(1800)*int64(1800)
		movePlayer(s, p, mx, my, needSprint && p.Stamina > 120)
		return
	}

	if s.Phase == "play" && s.Ball.Owner == -1 && (s.Ball.Z > 1100 || s.Ball.VZ > 180 || s.Ball.PassKind == "loft") {
		landX, landY := predictAerialLanding(s.Ball)
		if isClosestAerialContender(s, p, landX, landY) {
			if distSq(p.X, p.Y, landX, landY) <= int64(420)*int64(420) {
				movePlayer(s, p, 0, 0, false)
				fx, fy := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
				if fx != 0 || fy != 0 {
					p.FacingX = fx
					p.FacingY = fy
				}
				return
			}
			mx, my := scaledVector(landX-p.X, landY-p.Y, 1000)
			needSprint := distSq(p.X, p.Y, landX, landY) > int64(1500)*int64(1500) && p.Stamina > 140
			movePlayer(s, p, mx, my, needSprint)
			return
		}
	}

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
	} else if s.Ball.PassTarget >= 0 || s.Ball.LastTouchSide >= 0 {
		ownerSide = s.Ball.LastTouchSide
	}
	targetX := baseX + (s.Ball.X-baseX)*45/100
	targetY := baseY + (s.Ball.Y-baseY)*28/100
	if ownerSide == p.Side {
		offsideLine := offsideThresholdForSide(s, p.Side)
		maxOnsideAlong := offsideLine - 750
		switch p.Role {
		case "forward":
			desiredAlong := clampInt(s.Ball.X*dir+18500, -PitchHalfX+6000, PitchHalfX-4500)
			if desiredAlong > maxOnsideAlong {
				desiredAlong = maxOnsideAlong
			}
			targetX = desiredAlong * dir
			targetY = clampInt(baseY+(s.Ball.Y-baseY)*25/100, -14000, 14000)
		case "winger":
			desiredAlong := clampInt(s.Ball.X*dir+16500, -PitchHalfX+6000, PitchHalfX-4500)
			if desiredAlong > maxOnsideAlong {
				desiredAlong = maxOnsideAlong
			}
			targetX = desiredAlong * dir
			targetY = clampInt(baseY+(s.Ball.Y-baseY)*20/100, -PitchHalfY+3500, PitchHalfY-3500)
		case "midfielder":
			targetX = clampInt(s.Ball.X+dir*7500+baseX/5, -PitchHalfX+7500, PitchHalfX-7500)
			targetY = clampInt(baseY+(s.Ball.Y-baseY)*35/100, -PitchHalfY+4500, PitchHalfY-4500)
		case "defender":
			targetX = clampInt(baseX+dir*14500+(s.Ball.X-baseX)*28/100, -PitchHalfX+9500, PitchHalfX-14000)
			targetY = clampInt(baseY+(s.Ball.Y-baseY)*28/100, -PitchHalfY+4500, PitchHalfY-4500)
		}
	} else {
		ownGoalX := -dir * PitchHalfX
		ballFromOwn := (s.Ball.X - ownGoalX) * dir
		defLineDist := 26000
		if ballFromOwn >= 56000 {
			defLineDist = clampInt(36000+(ballFromOwn-56000)/4, 36000, 46000)
		} else if ballFromOwn >= 24000 {
			defLineDist = clampInt(18500+(ballFromOwn-24000)*55/100, 18500, 36000)
		} else {
			defLineDist = clampInt(9500+ballFromOwn*38/100, 9500, 18500)
		}
		switch p.Role {
		case "defender":
			targetX = clampInt(ownGoalX+dir*defLineDist, -PitchHalfX+7500, PitchHalfX-7500)
			targetY = clampInt(baseY*65/100+s.Ball.Y*35/100, -PitchHalfY+4500, PitchHalfY-4500)
		case "midfielder":
			midDist := clampInt(defLineDist+12500, 16000, 56000)
			targetX = clampInt(ownGoalX+dir*midDist, -PitchHalfX+10000, PitchHalfX-10000)
			targetY = clampInt(baseY*60/100+s.Ball.Y*40/100, -PitchHalfY+4500, PitchHalfY-4500)
		case "winger":
			targetX = clampInt(s.Ball.X-dir*2500, -PitchHalfX+9000, PitchHalfX-9000)
			targetY = clampInt(baseY*75/100+s.Ball.Y*25/100, -PitchHalfY+4000, PitchHalfY-4000)
		case "forward":
			targetX = clampInt(s.Ball.X+dir*5500, -PitchHalfX+12000, PitchHalfX-12000)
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
	needSprint := distSq(p.X, p.Y, targetX, targetY) > int64(13000)*int64(13000) && p.Stamina > 320
	movePlayer(s, p, mx, my, needSprint)
	if s.Phase != "play" {
		enforceSetPieceDistance(s, p)
	}
}

func stepKeeperAI(s *State, p *Player, rush bool) {
	dir := s.AttackDir[p.Side]
	ownGoalX := -dir * PitchHalfX
	if s.Ball.Owner == p.ID {
		s.Controlled[p.Side] = p.ID
		return
	}
	p.KeeperHold = 0

	if rush && absInt(s.Ball.X-ownGoalX) <= 32000 {
		if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != p.Side && distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(1020)*int64(1020) {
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
			clearBallPass(&s.Ball)
			p.KeeperHold = 1
			s.Controlled[p.Side] = p.ID
			s.Stats[p.Side].Saves++
			emitEvent(s, "save", p.ID, p.Side, p.X, p.Y)
			return
		}
		distFromGoal := clampInt((s.Ball.X-ownGoalX)*dir, 1800, 22000)
		targetX := ownGoalX + dir*distFromGoal
		targetY := clampInt(s.Ball.Y, -16000, 16000)
		p.DiveDir = 0
		mx, my := scaledVector(targetX-p.X, targetY-p.Y, 1000)
		movePlayer(s, p, mx, my, true)
		return
	}

	keeperLineX := ownGoalX + dir*2100
	goalLineX := ownGoalX + dir*650
	ballDistToGoal := absInt(s.Ball.X - ownGoalX)
	ballApproaching := s.Ball.Owner == -1 && (s.Ball.VX*dir < -90) && ballDistToGoal < 92000
	longShot := ballDistToGoal >= 30000
	reactWindow := 16
	diveWindow := 12
	diveThreshY := 720
	sprintTrack := true
	standingReachZ := 2280
	reactDelay := int64(4)
	switch s.Options.Difficulty {
	case "easy":
		reactWindow = 10
		diveWindow = 8
		diveThreshY = 1050
		sprintTrack = false
		standingReachZ = 2040
		reactDelay = 6
		if longShot {
			reactWindow = 48
			diveWindow = 14
			sprintTrack = true
		}
	case "hard":
		reactWindow = 22
		diveWindow = 16
		diveThreshY = 560
		sprintTrack = true
		standingReachZ = 2380
		reactDelay = 2
		if longShot {
			reactWindow = 85
			diveWindow = 22
		}
	default:
		if longShot {
			reactWindow = 68
			diveWindow = 18
		}
	}
	isTeammateFootBackpass := s.Ball.LastTouchSide == p.Side && s.Ball.LastTouch != p.ID && isProhibitedBackpass(s.LastTouchKind)
	inReactionDelay := !longShot && s.LastShotFrame > 0 && s.Frame-s.LastShotFrame < reactDelay
	if ballApproaching && s.Ball.VX != 0 && !isTeammateFootBackpass && !inReactionDelay {
		lineTick, lineY, lineZ, goalTick, goalY, goalZ := predictBallToKeeper(s.Ball, keeperLineX, goalLineX, dir, reactWindow)
		useTick, predY, predZ, interceptX := 0, 0, 0, keeperLineX
		if goalTick > 0 && absInt(goalY) <= GoalHalfY+950 && goalZ <= GoalHeight+650 {
			if lineTick == 0 || lineZ > standingReachZ-180 || longShot {
				useTick, predY, predZ, interceptX = goalTick, goalY, goalZ, goalLineX
			} else {
				useTick, predY, predZ, interceptX = lineTick, lineY, lineZ, keeperLineX
			}
		} else if lineTick > 0 && absInt(lineY) <= GoalHalfY+950 && lineZ <= GoalHeight+700 {
			useTick, predY, predZ, interceptX = lineTick, lineY, lineZ, keeperLineX
		}
		if useTick >= 1 && useTick <= reactWindow {
			clampedPredY := clampInt(predY, -GoalHalfY+120, GoalHalfY-120)
			diffY := clampedPredY - p.Y
			canRunThere := useTick > diveWindow || (longShot && absInt(diffY) <= useTick*125)
			if !canRunThere && absInt(diffY) > diveThreshY && useTick <= diveWindow && p.ActionTick == 0 {
				p.Action = "dive"
				p.ActionTick = 1
				if diffY > 0 {
					p.DiveDir = 1
				} else {
					p.DiveDir = -1
				}
				p.DiveTargetY = clampedPredY
				progressPlayerAction(s, p)
				return
			}
			mx, my := scaledVector(interceptX-p.X, clampedPredY-p.Y, 1000)
			if distSq(p.X, p.Y, interceptX, clampedPredY) < int64(180)*int64(180) {
				movePlayer(s, p, 0, 0, false)
			} else {
				movePlayer(s, p, mx, my, sprintTrack)
			}
			p.FacingX = dir * 1000
			p.FacingY = 0
			_ = predZ
			return
		}
	}

	teammatePass := s.Ball.PassTarget >= 0 && s.Ball.PassTarget < len(s.Players) && s.Players[s.Ball.PassTarget].Side == p.Side && s.Ball.PassTarget != p.ID
	if s.Ball.Owner == -1 && !teammatePass && s.Ball.Z <= 1450 && absInt(s.Ball.X-ownGoalX) < 12500 && absInt(s.Ball.Y) < 11500 && absInt(s.Ball.VX) < 320 && absInt(s.Ball.VY) < 320 {
		mx, my := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
		movePlayer(s, p, mx, my, true)
		return
	}

	depth := clampInt(1600+(34000-absInt(s.Ball.X-ownGoalX))/9, 1600, 4600)
	targetX := ownGoalX + dir*depth
	targetY := clampInt(s.Ball.Y*GoalHalfY/21000, -GoalHalfY+350, GoalHalfY-350)
	dx := targetX - p.X
	dy := targetY - p.Y
	if distSq(p.X, p.Y, targetX, targetY) < int64(250)*int64(250) {
		movePlayer(s, p, 0, 0, false)
		p.FacingX = dir * 1000
		p.FacingY = 0
		return
	}
	mx, my := scaledVector(dx, dy, 1000)
	movePlayer(s, p, mx, my, false)
	p.FacingX = dir * 1000
	p.FacingY = 0
}

func predictBallToKeeper(b Ball, lineX, goalX, dir, maxTicks int) (int, int, int, int, int, int) {
	sx, sy, sz := b.X, b.Y, b.Z
	svx, svy, svz := b.VX, b.VY, b.VZ
	lineTick, lineY, lineZ := 0, 0, 0
	goalTick, goalY, goalZ := 0, 0, 0
	for tick := 1; tick <= maxTicks; tick++ {
		prevX, prevY, prevZ := sx, sy, sz
		sx += svx
		sy += svy
		sz += svz
		inAir := sz > BallRadius || svz > 0
		if inAir {
			svz -= Gravity
			svx = svx * 997 / 1000
			svy = svy * 997 / 1000
		} else {
			svx = svx * 984 / 1000
			svy = svy * 984 / 1000
		}
		if sz <= BallRadius {
			sz = BallRadius
			if svz < -28 {
				svz = (-svz) * 48 / 100
			} else {
				svz = 0
			}
		}
		if lineTick == 0 && ((dir > 0 && prevX >= lineX && sx <= lineX) || (dir < 0 && prevX <= lineX && sx >= lineX)) {
			den := sx - prevX
			if den != 0 {
				num := lineX - prevX
				lineY = prevY + int(int64(sy-prevY)*int64(num)/int64(den))
				lineZ = prevZ + int(int64(sz-prevZ)*int64(num)/int64(den))
			} else {
				lineY, lineZ = sy, sz
			}
			lineTick = tick
		}
		if goalTick == 0 && ((dir > 0 && prevX >= goalX && sx <= goalX) || (dir < 0 && prevX <= goalX && sx >= goalX)) {
			den := sx - prevX
			if den != 0 {
				num := goalX - prevX
				goalY = prevY + int(int64(sy-prevY)*int64(num)/int64(den))
				goalZ = prevZ + int(int64(sz-prevZ)*int64(num)/int64(den))
			} else {
				goalY, goalZ = sy, sz
			}
			goalTick = tick
			break
		}
		if svx*dir >= 0 {
			break
		}
	}
	return lineTick, lineY, lineZ, goalTick, goalY, goalZ
}

func separatePlayers(s *State) {
	minDist := 680
	minDistSq := int64(minDist) * int64(minDist)
	for i := range s.Players {
		a := &s.Players[i]
		if a.SentOff {
			continue
		}
		for j := i + 1; j < len(s.Players); j++ {
			b := &s.Players[j]
			if b.SentOff {
				continue
			}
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
		holdingThrowIn := (s.Phase == "throw_in" && s.SetPieceReady && b.Owner == s.SetPieceTaker) || owner.Action == "throw_in"
		if holdingThrowIn {
			b.X = owner.X + owner.FacingX*240/1000
			b.Y = owner.Y + owner.FacingY*240/1000
			b.Z = 1950
		} else {
			b.X = owner.X + owner.FacingX*DribbleOffset/1000
			b.Y = owner.Y + owner.FacingY*DribbleOffset/1000
			if owner.Role == "keeper" && owner.KeeperHold > 0 {
				b.Z = 1050
			} else {
				b.Z = BallRadius
			}
		}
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
		clearBallPass(b)
		return
	}

	if checkBallCapture(s, prevX, prevY, prevZ) {
		return
	}

	if goalEnd := checkGoalCrossed(prevX, prevY, prevZ, b.X, b.Y, b.Z); goalEnd != 0 {
		clearBallPass(b)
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
		s.PhaseUntil = s.Frame + scaledFrames(GoalPauseFrames, s.Options.GameSpeed)
		return
	}

	if s.Phase == "play" {
		checkOutOfBounds(s)
	}
}

func checkGoalCrossed(prevX, prevY, prevZ, bx, by, bz int) int {
	if bx > PitchHalfX+BallRadius {
		cy, cz := by, bz
		if prevX <= PitchHalfX+BallRadius && bx != prevX {
			tNum := PitchHalfX + BallRadius - prevX
			tDen := bx - prevX
			cy = prevY + int(int64(by-prevY)*int64(tNum)/int64(tDen))
			cz = prevZ + int(int64(bz-prevZ)*int64(tNum)/int64(tDen))
		}
		return IsGoal(bx, cy, cz)
	}
	if bx < -PitchHalfX-BallRadius {
		cy, cz := by, bz
		if prevX >= -PitchHalfX-BallRadius && bx != prevX {
			tNum := -PitchHalfX - BallRadius - prevX
			tDen := bx - prevX
			cy = prevY + int(int64(by-prevY)*int64(tNum)/int64(tDen))
			cz = prevZ + int(int64(bz-prevZ)*int64(tNum)/int64(tDen))
		}
		return IsGoal(bx, cy, cz)
	}
	return 0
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

func pointSegDistSq(px, py, x1, y1, x2, y2 int) int64 {
	dx := int64(x2 - x1)
	dy := int64(y2 - y1)
	lenSq := dx*dx + dy*dy
	if lenSq == 0 {
		return distSq(px, py, x1, y1)
	}
	tNum := int64(px-x1)*dx + int64(py-y1)*dy
	if tNum <= 0 {
		return distSq(px, py, x1, y1)
	}
	if tNum >= lenSq {
		return distSq(px, py, x2, y2)
	}
	cx := x1 + int(dx*tNum/lenSq)
	cy := y1 + int(dy*tNum/lenSq)
	return distSq(px, py, cx, cy)
}

func closestPointOnSeg3D(px, py, x1, y1, z1, x2, y2, z2 int) (int, int, int, int64) {
	dx := int64(x2 - x1)
	dy := int64(y2 - y1)
	lenSq := dx*dx + dy*dy
	if lenSq == 0 {
		return x1, y1, z1, distSq(px, py, x1, y1)
	}
	tNum := int64(px-x1)*dx + int64(py-y1)*dy
	if tNum <= 0 {
		return x1, y1, z1, distSq(px, py, x1, y1)
	}
	if tNum >= lenSq {
		return x2, y2, z2, distSq(px, py, x2, y2)
	}
	cx := x1 + int(dx*tNum/lenSq)
	cy := y1 + int(dy*tNum/lenSq)
	cz := z1 + int(int64(z2-z1)*tNum/lenSq)
	return cx, cy, cz, distSq(px, py, cx, cy)
}

func keeperReachCheck(s *State, keeper *Player, prevX, prevY, prevZ, bx, by, bz int) (bool, int64, int, int, int, bool) {
	cx, cy, cz, d2 := closestPointOnSeg3D(keeper.X, keeper.Y, prevX, prevY, prevZ, bx, by, bz)
	dx := absInt(cx - keeper.X)
	dySigned := cy - keeper.Y
	dy := absInt(dySigned)
	ownGoalX := -s.AttackDir[keeper.Side] * PitchHalfX
	nearLine := absInt(keeper.X-ownGoalX) <= 3400
	longFlight := s.LastShotFrame == 0 || s.Frame-s.LastShotFrame > 24

	if keeper.Action == "dive" {
		if dx > 580 {
			return false, 0, 0, 0, 0, false
		}
		if keeper.DiveDir != 0 && dySigned*keeper.DiveDir < 0 {
			if dy <= 300 && cz <= 1050 {
				return true, d2, dy, cy, cz, true
			}
			return false, 0, 0, 0, 0, false
		}
		maxY := 920
		maxZ := 2080
		switch s.Options.Difficulty {
		case "easy":
			maxY = 760
			maxZ = 1840
		case "hard":
			maxY = 1040
			maxZ = 2180
		}
		if nearLine && longFlight {
			maxZ += 260
		}
		taperStart := maxY * 70 / 100
		if dy > taperStart {
			maxZ -= (dy - taperStart) * 60 / 100
		}
		if dy <= maxY && cz <= maxZ {
			return true, d2, dy, cy, cz, dy > 360 || cz > 1650
		}
		return false, 0, 0, 0, 0, false
	}

	if dx > 520 {
		return false, 0, 0, 0, 0, false
	}
	maxY := 660
	baseZ := 2280
	switch s.Options.Difficulty {
	case "easy":
		maxY = 560
		baseZ = 2040
	case "hard":
		maxY = 720
		baseZ = 2380
	}
	if nearLine && longFlight {
		baseZ += 160
	}
	maxZ := baseZ - dy*35/100
	if dy <= maxY && cz <= maxZ {
		return true, d2, dy, cy, cz, dy > 340 || cz > 1750
	}
	return false, 0, 0, 0, 0, false
}

func checkAerialDuel(s *State, prevX, prevY int) bool {
	b := &s.Ball
	if s.Phase != "play" || b.Owner != -1 || b.Z < 1200 || b.Z > 2550 || b.VZ > 160 {
		return false
	}
	type contender struct {
		id     int
		dist   int
		active bool
		intent int
	}
	list := make([]contender, 0, 6)
	hasSide := [2]bool{}
	anyActive := false
	for i := range s.Players {
		p := &s.Players[i]
		if p.SentOff || p.Role == "keeper" || p.Action == "fallen" || p.Action == "dive" {
			continue
		}
		if b.ControlLockPlayer == p.ID && s.Frame < b.ControlLockUntil {
			continue
		}
		d2 := pointSegDistSq(p.X, p.Y, prevX, prevY, b.X, b.Y)
		reach := 1250
		if p.Action == "header" && p.Charge > 0 {
			reach = 1380
		}
		if d2 <= int64(reach)*int64(reach) {
			active := p.Action == "header" && p.Charge > 0
			if active {
				anyActive = true
			}
			hasSide[p.Side] = true
			list = append(list, contender{id: i, dist: int(isqrt(d2)), active: active, intent: p.Charge})
		}
	}
	if len(list) == 0 {
		return false
	}
	contested := hasSide[0] && hasSide[1]
	inDangerBox := false
	if !contested && !anyActive && b.Z >= 1450 {
		c := &s.Players[list[0].id]
		oppGoalX := s.AttackDir[c.Side] * PitchHalfX
		if absInt(b.X-oppGoalX) <= 18500 && absInt(b.Y) <= 16500 && b.PassKind == "loft" {
			inDangerBox = true
		}
	}
	if !anyActive && !contested && !inDangerBox {
		return false
	}
	bestIdx := 0
	bestScore := -1 << 30
	for idx, c := range list {
		p := &s.Players[c.id]
		score := 4000 - c.dist + p.Stamina/4
		if c.active {
			score += 550
		}
		if p.Role == "defender" || p.Role == "forward" {
			score += 200
		}
		if p.Exhausted {
			score -= 350
		}
		score += shotHash(s.Seed, s.Frame, p.ID, b.Z, p.X, p.Y, 9) / 4
		if score > bestScore {
			bestScore = score
			bestIdx = idx
		}
	}
	winC := list[bestIdx]
	winner := &s.Players[winC.id]
	for idx, c := range list {
		p := &s.Players[c.id]
		if idx == bestIdx {
			if p.Action != "header" {
				p.Action = "header"
				p.ActionTick = 4
			}
			p.Charge = 0
		} else {
			p.Action = "header"
			p.ActionTick = 1
			p.Charge = 0
		}
	}
	intent := 0
	if winC.active {
		intent = winC.intent
	}
	executeHeader(s, winner, intent)
	return true
}

func checkBallCapture(s *State, prevX, prevY, prevZ int) bool {
	if checkAerialDuel(s, prevX, prevY) {
		return true
	}
	b := &s.Ball
	ballSpeed := int(isqrt(int64(b.VX)*int64(b.VX) + int64(b.VY)*int64(b.VY)))
	bestID := -1
	bestDist := int64(1 << 62)
	keeperDY := 0
	keeperHitY := 0
	keeperIsEdge := false
	for i := range s.Players {
		p := &s.Players[i]
		if p.SentOff || p.Action == "fallen" {
			continue
		}
		if b.ControlLockPlayer == p.ID && s.Frame < b.ControlLockUntil {
			continue
		}
		if p.Role == "keeper" {
			hit, d2, dy, hitY, _, isEdge := keeperReachCheck(s, p, prevX, prevY, prevZ, b.X, b.Y, b.Z)
			if hit && d2 < bestDist {
				bestDist = d2
				bestID = i
				keeperDY = dy
				keeperHitY = hitY
				keeperIsEdge = isEdge
			}
			continue
		}
		reachXY := 760
		reachZ := 1350
		if b.PassKind == "loft" && b.PassTarget == p.ID {
			reachXY = 920
			reachZ = 1650
		} else if ballSpeed > 820 && b.PassTarget != p.ID {
			reachXY = 480
			reachZ = 1820
		}
		if b.Z > reachZ {
			continue
		}
		d2 := pointSegDistSq(p.X, p.Y, prevX, prevY, b.X, b.Y)
		if d2 <= int64(reachXY)*int64(reachXY) && d2 < bestDist {
			bestDist = d2
			bestID = i
		}
	}
	if bestID < 0 {
		return false
	}
	catcher := &s.Players[bestID]
	if catcher.Role != "keeper" && s.OffsideMask != 0 && catcher.Side == s.OffsideSide && (s.OffsideMask&(1<<uint(catcher.ID))) != 0 {
		triggerOffside(s, catcher)
		return true
	}
	if catcher.Role != "keeper" && ballSpeed > 820 && b.PassTarget != catcher.ID {
		nx, ny := scaledVector(b.X-catcher.X, b.Y-catcher.Y, 1000)
		if nx == 0 && ny == 0 {
			nx = -s.AttackDir[b.LastTouchSide] * 1000
		}
		b.VX = nx * 360 / 1000
		b.VY = ny * 360 / 1000
		b.VZ = 90
		b.LastTouch = catcher.ID
		b.LastTouchSide = catcher.Side
		s.LastTouchKind = "deflect"
		if catcher.Side != s.OffsideSide {
			s.OffsideMask = 0
		}
		b.ControlLockPlayer = catcher.ID
		b.ControlLockUntil = s.Frame + 10
		clearBallPass(b)
		emitEvent(s, "bounce", catcher.ID, catcher.Side, b.X, b.Y)
		return true
	}

	if catcher.Role == "keeper" && b.LastTouchSide == catcher.Side && b.LastTouch != catcher.ID && isProhibitedBackpass(s.LastTouchKind) {
		if catcher.Action == "dive" || s.LastTouchKind == "throw_in" || b.Z > 450 || ballSpeed > 680 {
			triggerBackpassViolation(s, catcher)
			return true
		}
		b.Owner = catcher.ID
		b.LastTouch = catcher.ID
		b.LastTouchSide = catcher.Side
		s.LastTouchKind = "keeper"
		s.OffsideMask = 0
		b.VX = 0
		b.VY = 0
		b.VZ = 0
		b.Z = BallRadius
		clearBallPass(b)
		catcher.KeeperHold = 0
		catcher.DiveDir = 0
		catcher.Action = "idle"
		catcher.ActionTick = 0
		s.Controlled[catcher.Side] = catcher.ID
		return true
	}

	wasFastShot := catcher.Role == "keeper" && b.LastTouchSide != catcher.Side && ballSpeed > 380
	farCorner := absInt(keeperHitY) >= 1800
	mustParry := catcher.Role == "keeper" && wasFastShot &&
		((catcher.Action == "dive" && (ballSpeed > 480 || keeperDY > 360 || farCorner)) ||
			(ballSpeed > 680 && (keeperIsEdge || farCorner)))
	if mustParry {
		dir := s.AttackDir[catcher.Side]
		parryY := catcher.DiveDir
		if parryY == 0 {
			if keeperHitY >= catcher.Y {
				parryY = 1
			} else {
				parryY = -1
			}
		}
		b.Owner = -1
		b.LastTouch = catcher.ID
		b.LastTouchSide = catcher.Side
		s.LastTouchKind = "keeper"
		b.ControlLockPlayer = catcher.ID
		b.ControlLockUntil = s.Frame + 14
		clearBallPass(b)
		b.VX = dir * clampInt(260+ballSpeed/8, 280, 420)
		b.VY = parryY * clampInt(340+ballSpeed/6, 360, 520)
		b.VZ = 125
		s.Stats[catcher.Side].Saves++
		emitEvent(s, "save", catcher.ID, catcher.Side, catcher.X, catcher.Y)
		return true
	}

	b.Owner = catcher.ID
	b.LastTouch = catcher.ID
	b.LastTouchSide = catcher.Side
	s.OffsideMask = 0
	b.VX = 0
	b.VY = 0
	b.VZ = 0
	clearBallPass(b)
	if catcher.Role == "keeper" {
		s.LastTouchKind = "keeper"
		b.Z = 1050
		catcher.KeeperHold = 1
		catcher.DiveDir = 0
		catcher.Action = "idle"
		catcher.ActionTick = 0
		s.Controlled[catcher.Side] = catcher.ID
		if wasFastShot {
			s.Stats[catcher.Side].Saves++
			emitEvent(s, "save", catcher.ID, catcher.Side, catcher.X, catcher.Y)
		}
	} else {
		s.LastTouchKind = "trap"
		b.Z = BallRadius
		s.Controlled[catcher.Side] = catcher.ID
	}
	return true
}

func checkOutOfBounds(s *State) {
	b := &s.Ball
	if absInt(b.Y) > PitchHalfY+BallRadius {
		clearBallPass(b)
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
		clearBallPass(b)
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
