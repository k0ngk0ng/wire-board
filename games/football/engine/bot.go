package engine

func BotInput(s *State, seat int) Input {
	seq := s.Inputs[seat].ReceivedSeq + 1
	if s.Finished || s.Phase == "countdown" || s.Phase == "goal" || s.Phase == "halftime" || s.Phase == "foul" || s.Phase == "offside" || s.Phase == "backpass" || s.Phase == "shootout_pause" {
		return Input{Seq: seq}
	}
	controlledID := s.Controlled[seat]
	if controlledID < 0 || controlledID >= len(s.Players) {
		return Input{Seq: seq}
	}
	p := &s.Players[controlledID]
	dir := s.AttackDir[seat]

	lastBtn := s.Inputs[seat].PrevButtons
	if n := len(s.Inputs[seat].Pending); n > 0 {
		lastBtn = s.Inputs[seat].Pending[n-1].Buttons
	}
	tap := func(btn int) int {
		if lastBtn&btn != 0 {
			return 0
		}
		return btn
	}

	if s.Phase == "shootout_aim" || s.Phase == "shootout_live" {
		if s.Shootout == nil {
			return Input{Seq: seq}
		}
		h := (s.Seed + uint64(s.Shootout.Turn+1)*2654435761 + uint64(seat+1)*40503) % 100
		if s.Shootout.KickerSide == seat {
			if s.Phase == "shootout_live" {
				return Input{Seq: seq}
			}
			aimChoices := [5]int{-860, -440, 0, 440, 860}
			aimY := aimChoices[h%5]
			targetCharge := 22 + int((h/5)%18)
			if p.ActionTick < 0 && p.Action == "shot" {
				if p.Charge >= targetCharge {
					return Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: 0}
				}
				return Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: BtnShoot}
			}
			return Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: tap(BtnShoot)}
		}
		if s.Phase == "shootout_live" && p.ActionTick == 0 {
			pick := (h / 7) % 3
			if pick == 0 {
				return Input{Seq: seq, MoveX: 0, MoveY: -1000, Buttons: tap(BtnLoft)}
			}
			if pick == 1 {
				return Input{Seq: seq, MoveX: 0, MoveY: 1000, Buttons: tap(BtnLoft)}
			}
		}
		return Input{Seq: seq}
	}

	if s.Phase == "penalty" {
		if s.SetPieceSide == seat {
			aimY := 850
			if (s.Frame+int64(seat))%2 == 0 {
				aimY = -850
			}
			if p.ActionTick < 0 && p.Action == "shot" {
				if p.Charge >= 28 {
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: 0}
				}
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: BtnShoot}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: tap(BtnShoot)}
		}
		diveY := 1000
		if (s.Frame+int64(s.Score[0]))%2 == 0 {
			diveY = -1000
		}
		return Input{Seq: seq, MoveX: 0, MoveY: diveY, Buttons: tap(BtnLoft)}
	}

	if s.Phase == "kickoff" || s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" || s.Phase == "free_kick" {
		if (s.Phase == "throw_in" || s.Phase == "corner") && !s.SetPieceReady {
			return Input{Seq: seq}
		}
		if s.SetPieceSide == seat {
			if s.Phase == "kickoff" {
				mx, my := -dir*707, 707
				if s.KickoffPartner >= 0 && s.KickoffPartner < len(s.Players) && !s.Players[s.KickoffPartner].SentOff {
					partner := &s.Players[s.KickoffPartner]
					mx, my = scaledVector(partner.X-p.X, partner.Y-p.Y, 1000)
				}
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnPass)}
			}
			if s.Phase == "throw_in" {
				inY := -866
				if s.SetPieceY < 0 {
					inY = 866
				}
				return Input{Seq: seq, MoveX: dir * 500, MoveY: inY, Buttons: tap(BtnPass)}
			}
			if s.Phase == "corner" {
				aimX := -dir * 260
				aimY := clampInt(-s.SetPieceY, -1000, 1000)
				if p.ActionTick < 0 && p.Action == "loft" {
					if p.Charge >= 28 {
						return Input{Seq: seq, MoveX: aimX, MoveY: aimY, Buttons: 0}
					}
					return Input{Seq: seq, MoveX: aimX, MoveY: aimY, Buttons: BtnLoft}
				}
				return Input{Seq: seq, MoveX: aimX, MoveY: aimY, Buttons: tap(BtnLoft)}
			}
			autoDur := scaledFrames(SetPieceAuto, s.Options.GameSpeed)
			waitTicks := scaledFrames(24, s.Options.GameSpeed)
			if s.Frame < s.PhaseUntil-autoDur+waitTicks {
				return Input{Seq: seq}
			}
			if s.Phase == "goal_kick" {
				aimY := 0
				if (s.Frame+int64(s.Seed))%3 == 1 {
					aimY = 320
				} else if (s.Frame+int64(s.Seed))%3 == 2 {
					aimY = -320
				}
				if p.ActionTick < 0 && p.Action == "loft" {
					if p.Charge >= 48 {
						return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: 0}
					}
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: BtnLoft}
				}
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: tap(BtnLoft)}
			}
			if s.Phase == "free_kick" {
				goalX := dir * PitchHalfX
				distToGoal := int(isqrt(distSq(s.SetPieceX, s.SetPieceY, goalX, 0)))
				oppKeeperY := 0
				for i := range s.Players {
					if s.Players[i].Side != seat && s.Players[i].Role == "keeper" {
						oppKeeperY = s.Players[i].Y
						break
					}
				}
				shotAimY := 820
				if oppKeeperY > 0 {
					shotAimY = -820
				}
				if p.ActionTick < 0 && p.Action == "shot" {
					wantCharge := clampInt(24+(distToGoal-16000)/750, 24, 38)
					if p.Charge >= wantCharge {
						return Input{Seq: seq, MoveX: dir * 1000, MoveY: shotAimY, Buttons: 0}
					}
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: shotAimY, Buttons: BtnShoot}
				}
				if p.ActionTick < 0 && p.Action == "loft" {
					var target *Player
					for i := range s.Players {
						m := &s.Players[i]
						if m.Side == seat && m.ID != p.ID && m.Role != "keeper" && !m.SentOff && (goalX-m.X)*dir < 22000 {
							target = m
							break
						}
					}
					mx, my := dir*1000, 0
					if target != nil {
						mx, my = scaledVector(target.X-p.X, target.Y-p.Y, 1000)
					}
					if p.Charge >= 30 {
						return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: 0}
					}
					return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnLoft}
				}
				if distToGoal <= 29000 && absInt(s.SetPieceY) <= 16500 {
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: shotAimY, Buttons: tap(BtnShoot)}
				}
				if distToGoal <= 42000 {
					var boxMate *Player
					for i := range s.Players {
						m := &s.Players[i]
						if m.Side == seat && m.ID != p.ID && m.Role != "keeper" && !m.SentOff && !isPlayerOffsidePos(s, m, seat) && (goalX-m.X)*dir < 22000 {
							boxMate = m
							break
						}
					}
					if boxMate != nil && (s.Frame+int64(s.Seed))%3 != 0 {
						mx, my := scaledVector(boxMate.X-p.X, boxMate.Y-p.Y, 1000)
						return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnLoft)}
					}
				}
				var bestShort *Player
				bestD2 := int64(1 << 62)
				for i := range s.Players {
					m := &s.Players[i]
					if m.Side != seat || m.ID == p.ID || m.Role == "keeper" || m.SentOff || isPlayerOffsidePos(s, m, seat) {
						continue
					}
					d2 := distSq(p.X, p.Y, m.X, m.Y)
					if d2 >= int64(4000)*int64(4000) && d2 <= int64(24000)*int64(24000) && d2 < bestD2 {
						bestD2 = d2
						bestShort = m
					}
				}
				if bestShort != nil {
					mx, my := scaledVector(bestShort.X-p.X, bestShort.Y-p.Y, 1000)
					return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnPass)}
				}
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnPass)}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnPass)}
		}
		return Input{Seq: seq}
	}

	cadence := 4
	shootRange := 29000
	aimMag := 740
	pressDist := 6200
	sprintCarryMin := 360
	sprintDefMin := 340
	useThrough := true
	useDoublePress := false
	useKeeperRush := false
	tacklePeriod := 36
	switch s.Options.Difficulty {
	case "easy":
		cadence = 10
		shootRange = 23000
		aimMag = 320
		pressDist = 3600
		sprintCarryMin = MaxStamina + 1
		sprintDefMin = MaxStamina + 1
		useThrough = false
		tacklePeriod = 0
	case "hard":
		cadence = 2
		shootRange = 34000
		aimMag = 900
		pressDist = 7600
		sprintCarryMin = 220
		sprintDefMin = 200
		useThrough = true
		useDoublePress = true
		useKeeperRush = true
		tacklePeriod = 18
	}

	if p.Role == "keeper" && s.Ball.Owner == p.ID {
		if p.ActionTick < 0 && p.Action == "loft" {
			if p.Charge >= 44 {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: 0}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnLoft}
		}
		holdWait := 18
		if s.Options.Difficulty == "easy" {
			holdWait = 28
		}
		if p.KeeperHold > 0 && p.KeeperHold < holdWait {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: 0}
		}
		mate := findPassTarget(s, p, dir*1000, 0)
		if mate != nil && distSq(p.X, p.Y, mate.X, mate.Y) < int64(28000)*int64(28000) {
			mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnPass)}
		}
		return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnLoft)}
	}

	if s.Ball.Owner == p.ID {
		goalX := dir * PitchHalfX
		oppKeeperY := 0
		for i := range s.Players {
			if s.Players[i].Side != seat && s.Players[i].Role == "keeper" {
				oppKeeperY = s.Players[i].Y
				break
			}
		}
		aimCorner := aimMag
		if oppKeeperY > 0 {
			aimCorner = -aimMag
		}
		distToGoal := int(isqrt(distSq(p.X, p.Y, goalX, 0)))
		xDistToGoal := (goalX - p.X) * dir
		chargeTarget := clampInt(12+distToGoal/1200, 12, 46)
		if s.Options.Difficulty == "easy" {
			chargeTarget = clampInt(chargeTarget-6, 10, 34)
		}

		nearestOppDist := int64(1 << 62)
		var nearestOpp *Player
		for i := range s.Players {
			opp := &s.Players[i]
			if opp.Side == seat || opp.Role == "keeper" || opp.SentOff || opp.Action == "fallen" {
				continue
			}
			d := distSq(p.X, p.Y, opp.X, opp.Y)
			if d < nearestOppDist {
				nearestOppDist = d
				nearestOpp = opp
			}
		}

		if p.ActionTick < 0 && p.Action == "shot" {
			underPressure := nearestOppDist < int64(2600)*int64(2600) && p.Charge >= 12
			if p.Charge >= chargeTarget || underPressure || xDistToGoal <= 9000 && p.Charge >= 14 {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: 0}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: BtnShoot}
		}

		if p.ActionTick < 0 && p.Action == "loft" {
			aimX, aimY := p.FacingX, p.FacingY
			if aimX == 0 && aimY == 0 {
				aimX = dir * 1000
			}
			if p.Charge >= 26 || nearestOppDist < int64(2400)*int64(2400) {
				return Input{Seq: seq, MoveX: aimX, MoveY: aimY, Buttons: 0}
			}
			return Input{Seq: seq, MoveX: aimX, MoveY: aimY, Buttons: BtnLoft}
		}

		if xDistToGoal <= 16500 {
			if absInt(p.Y) <= 16500 {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: tap(BtnShoot)}
			}
			for i := range s.Players {
				mate := &s.Players[i]
				if mate.Side == seat && mate.ID != p.ID && mate.Role != "keeper" && !mate.SentOff && absInt(mate.Y) < 15000 && (goalX-mate.X)*dir < 26000 {
					mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
					btn := BtnLoft
					if distSq(p.X, p.Y, mate.X, mate.Y) < int64(14000)*int64(14000) {
						btn = BtnPass
					}
					return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(btn)}
				}
			}
			inwardX := goalX - dir*8500
			mx, my := scaledVector(inwardX-p.X, -p.Y, 1000)
			btns := 0
			if !p.Exhausted && p.Stamina > sprintCarryMin {
				btns = BtnSprint
			}
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
		}

		if distToGoal < shootRange && absInt(p.Y) < 19000 {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: tap(BtnShoot)}
		}

		if useThrough && s.Frame%int64(cadence*3) == 0 {
			if runner, _, _ := findThroughTarget(s, p, dir*1000, 0); runner != nil && !isPlayerOffsidePos(s, runner, seat) && (runner.X-p.X)*dir > 6500 {
				mx, my := scaledVector(runner.X-p.X, runner.Y-p.Y, 1000)
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnThrough)}
			}
		}

		if nearestOpp != nil && nearestOppDist < int64(7800)*int64(7800) && s.Frame%int64(cadence) == 0 {
			mate := findPassTarget(s, p, dir*1000, 0)
			if mate != nil && mate.Role != "keeper" && !isPlayerOffsidePos(s, mate, seat) && (mate.X-p.X)*dir > 1500 {
				mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnPass)}
			}
		}

		moveTargetX := goalX - dir*10500
		moveTargetY := clampInt(p.Y*60/100, -9000, 9000)
		if nearestOpp != nil && nearestOppDist < int64(6000)*int64(6000) && xDistToGoal > 20000 {
			if nearestOpp.Y >= p.Y {
				moveTargetY = clampInt(p.Y-6500, -PitchHalfY+4500, PitchHalfY-4500)
			} else {
				moveTargetY = clampInt(p.Y+6500, -PitchHalfY+4500, PitchHalfY-4500)
			}
		}
		mx, my := scaledVector(moveTargetX-p.X, moveTargetY-p.Y, 1000)
		btns := 0
		if !p.Exhausted && p.Stamina > sprintCarryMin {
			btns = BtnSprint
		}
		return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
	}

	bestID := controlledID
	bestDist := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != seat || mate.Role == "keeper" || mate.SentOff || mate.Action == "fallen" {
			continue
		}
		d := distSq(mate.X, mate.Y, s.Ball.X, s.Ball.Y)
		if d < bestDist {
			bestDist = d
			bestID = i
		}
	}
	if bestID != controlledID && (s.Ball.PassTarget != controlledID || s.Ball.Owner >= 0) && s.Frame%int64(cadence*2) == 0 {
		return Input{Seq: seq, Buttons: tap(BtnSwitch)}
	}

	if canHeaderBall(s, p) {
		goalX := dir * PitchHalfX
		ownGoalX := -dir * PitchHalfX
		if (goalX-p.X)*dir <= 19000 && absInt(p.Y) <= 16500 {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimMag, Buttons: tap(BtnShoot)}
		}
		if (p.X-ownGoalX)*dir <= 20000 {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnLoft)}
		}
		return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnPass)}
	}

	leadX := s.Ball.X + s.Ball.VX*4
	leadY := s.Ball.Y + s.Ball.VY*4
	if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != seat {
		carrier := &s.Players[s.Ball.Owner]
		tdx, tdy := scaledVector(p.X-carrier.X, p.Y-carrier.Y, 1000)
		inFrontDot := (tdx*carrier.FacingX + tdy*carrier.FacingY) / 1000
		if inFrontDot < 50 {
			leadX = carrier.X + carrier.FacingX*1900/1000
			sideOffset := 1200
			if p.Y < carrier.Y {
				sideOffset = -1200
			}
			leadY = carrier.Y + carrier.FacingY*1900/1000 + sideOffset
		}
	}
	mx, my := scaledVector(leadX-p.X, leadY-p.Y, 1000)
	distBallSq := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	btns := 0
	if !p.Exhausted && distBallSq > int64(2200)*int64(2200) && p.Stamina > sprintDefMin {
		btns |= BtnSprint
	}
	if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != seat {
		carrier := &s.Players[s.Ball.Owner]
		tdx, tdy := scaledVector(p.X-carrier.X, p.Y-carrier.Y, 1000)
		inFrontDot := (tdx*carrier.FacingX + tdy*carrier.FacingY) / 1000
		if inFrontDot >= 50 && distBallSq < int64(pressDist)*int64(pressDist) {
			btns |= BtnPass
		}
		if useDoublePress && distBallSq > int64(3200)*int64(3200) && distBallSq < int64(16000)*int64(16000) {
			btns |= BtnShoot
		}
		frontApproach := inFrontDot >= 150 && (mx*carrier.FacingX+my*carrier.FacingY)/1000 < -200
		if tacklePeriod > 0 && frontApproach && distBallSq < int64(1250)*int64(1250) && s.Frame%int64(tacklePeriod) == 0 && p.ActionTick == 0 {
			btns |= tap(BtnLoft)
		}
		ownGoalX := -dir * PitchHalfX
		if useKeeperRush && absInt(carrier.X-ownGoalX) < 17000 && absInt(carrier.Y) < 9500 {
			btns |= BtnThrough
		}
	}
	return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
}
