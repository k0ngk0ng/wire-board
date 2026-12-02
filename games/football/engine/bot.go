package engine

func BotInput(s *State, seat int) Input {
	seq := s.Inputs[seat].ReceivedSeq + 1
	if s.Finished || s.Phase == "countdown" || s.Phase == "goal" || s.Phase == "halftime" || s.Phase == "foul" || s.Phase == "shootout_pause" {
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
			if s.Phase == "throw_in" {
				inY := -866
				if s.SetPieceY < 0 {
					inY = 866
				}
				return Input{Seq: seq, MoveX: dir * 500, MoveY: inY, Buttons: tap(BtnPass)}
			}
			if s.Phase == "corner" {
				return Input{Seq: seq, MoveX: -dir * 300, MoveY: clampInt(-s.SetPieceY, -1000, 1000), Buttons: tap(BtnLoft)}
			}
			if s.Phase == "goal_kick" {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnLoft)}
			}
			if s.Phase == "free_kick" {
				goalX := dir * PitchHalfX
				if distSq(s.SetPieceX, s.SetPieceY, goalX, 0) < int64(36000)*int64(36000) {
					aimY := 820
					if s.SetPieceY > 0 {
						aimY = -820
					}
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: tap(BtnShoot)}
				}
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: tap(BtnLoft)}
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
		holdWait := 18
		if s.Options.Difficulty == "easy" {
			holdWait = 28
		}
		if p.KeeperHold < holdWait {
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
			if runner, _, _ := findThroughTarget(s, p, dir*1000, 0); runner != nil && (runner.X-p.X)*dir > 6500 {
				mx, my := scaledVector(runner.X-p.X, runner.Y-p.Y, 1000)
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: tap(BtnThrough)}
			}
		}

		if nearestOpp != nil && nearestOppDist < int64(7800)*int64(7800) && s.Frame%int64(cadence) == 0 {
			mate := findPassTarget(s, p, dir*1000, 0)
			if mate != nil && mate.Role != "keeper" && (mate.X-p.X)*dir > 1500 {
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

	leadX := s.Ball.X + s.Ball.VX*4
	leadY := s.Ball.Y + s.Ball.VY*4
	mx, my := scaledVector(leadX-p.X, leadY-p.Y, 1000)
	distBallSq := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	btns := 0
	if !p.Exhausted && distBallSq > int64(2200)*int64(2200) && p.Stamina > sprintDefMin {
		btns |= BtnSprint
	}
	if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != seat {
		carrier := &s.Players[s.Ball.Owner]
		if distBallSq < int64(pressDist)*int64(pressDist) {
			btns |= BtnPass
		}
		if useDoublePress && distBallSq > int64(3200)*int64(3200) && distBallSq < int64(16000)*int64(16000) {
			btns |= BtnShoot
		}
		frontApproach := (mx*carrier.FacingX+my*carrier.FacingY)/1000 < -200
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
