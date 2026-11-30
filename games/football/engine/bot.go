package engine

func BotInput(s *State, seat int) Input {
	seq := s.Inputs[seat].ReceivedSeq + 1
	if s.Finished || s.Phase == "countdown" || s.Phase == "goal" || s.Phase == "halftime" || s.Phase == "foul" {
		return Input{Seq: seq}
	}
	controlledID := s.Controlled[seat]
	if controlledID < 0 || controlledID >= len(s.Players) {
		return Input{Seq: seq}
	}
	p := &s.Players[controlledID]
	dir := s.AttackDir[seat]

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
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: BtnShoot}
		}
		diveY := 1000
		if (s.Frame+int64(s.Score[0]))%2 == 0 {
			diveY = -1000
		}
		return Input{Seq: seq, MoveX: 0, MoveY: diveY, Buttons: BtnLoft}
	}

	if s.Phase == "kickoff" || s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" || s.Phase == "free_kick" {
		if s.SetPieceSide == seat {
			if s.Phase == "corner" {
				return Input{Seq: seq, MoveX: -dir * 300, MoveY: clampInt(-s.SetPieceY, -1000, 1000), Buttons: BtnLoft}
			}
			if s.Phase == "goal_kick" {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnLoft}
			}
			if s.Phase == "free_kick" {
				goalX := dir * PitchHalfX
				if distSq(s.SetPieceX, s.SetPieceY, goalX, 0) < int64(36000)*int64(36000) {
					aimY := 820
					if s.SetPieceY > 0 {
						aimY = -820
					}
					return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimY, Buttons: BtnShoot}
				}
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnLoft}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnPass}
		}
		return Input{Seq: seq}
	}

	cadence := 3
	shootRange := 33000
	switch s.Options.Difficulty {
	case "easy":
		cadence = 8
		shootRange = 25000
	case "hard":
		cadence = 2
		shootRange = 41000
	}

	if p.Role == "keeper" && s.Ball.Owner == p.ID {
		if p.KeeperHold < 18 {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: 0}
		}
		mate := findPassTarget(s, p, dir*1000, 0)
		if mate != nil && distSq(p.X, p.Y, mate.X, mate.Y) < int64(28000)*int64(28000) {
			mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnPass}
		}
		return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnLoft}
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
		aimCorner := 880
		if oppKeeperY > 0 {
			aimCorner = -880
		}
		distToGoal := int(isqrt(distSq(p.X, p.Y, goalX, 0)))
		xDistToGoal := (goalX - p.X) * dir
		chargeTarget := clampInt(12+distToGoal/1200, 12, 46)
		if s.Options.Difficulty == "easy" {
			chargeTarget = clampInt(chargeTarget-6, 10, 36)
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
			if p.Charge >= chargeTarget || underPressure {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: 0}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: BtnShoot}
		}

		if xDistToGoal <= 6000 {
			if absInt(p.Y) <= 13500 {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: BtnShoot}
			}
			boxTargetX := goalX - dir*10500
			for i := range s.Players {
				mate := &s.Players[i]
				if mate.Side == seat && mate.ID != p.ID && mate.Role != "keeper" && !mate.SentOff && absInt(mate.Y) < 11000 && absInt(goalX-mate.X) < 18000 {
					mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
					return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnLoft}
				}
			}
			mx, my := scaledVector(boxTargetX-p.X, -p.Y, 1000)
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnSprint}
		}

		if distToGoal < shootRange && absInt(p.Y) < 19000 {
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: aimCorner, Buttons: BtnShoot}
		}

		if s.Frame%int64(cadence*3) == 0 {
			if runner, _, _ := findThroughTarget(s, p, dir*1000, 0); runner != nil && (runner.X-p.X)*dir > 6500 {
				mx, my := scaledVector(runner.X-p.X, runner.Y-p.Y, 1000)
				if s.Options.Difficulty != "easy" || nearestOppDist < int64(6500)*int64(6500) {
					return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnThrough}
				}
			}
		}

		if nearestOpp != nil && nearestOppDist < int64(7800)*int64(7800) && s.Frame%int64(cadence) == 0 {
			mate := findPassTarget(s, p, dir*1000, 0)
			if mate != nil && mate.Role != "keeper" && (mate.X-p.X)*dir > 1500 {
				mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnPass}
			}
		}

		moveTargetX := goalX - dir*12000
		if xDistToGoal < 16000 {
			moveTargetX = goalX - dir*6500
		}
		moveTargetY := clampInt(p.Y*65/100, -10000, 10000)
		if nearestOpp != nil && nearestOppDist < int64(6000)*int64(6000) && xDistToGoal > 11000 {
			if nearestOpp.Y >= p.Y {
				moveTargetY = clampInt(p.Y-6500, -PitchHalfY+4500, PitchHalfY-4500)
			} else {
				moveTargetY = clampInt(p.Y+6500, -PitchHalfY+4500, PitchHalfY-4500)
			}
		}
		mx, my := scaledVector(moveTargetX-p.X, moveTargetY-p.Y, 1000)
		btns := 0
		if p.Stamina > 220 && s.Options.Difficulty != "easy" {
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
		return Input{Seq: seq, Buttons: BtnSwitch}
	}

	leadX := s.Ball.X + s.Ball.VX*4
	leadY := s.Ball.Y + s.Ball.VY*4
	mx, my := scaledVector(leadX-p.X, leadY-p.Y, 1000)
	distBallSq := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	btns := 0
	if distBallSq > int64(2200)*int64(2200) && p.Stamina > 200 {
		btns |= BtnSprint
	}
	if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != seat {
		carrier := &s.Players[s.Ball.Owner]
		if distBallSq < int64(6800)*int64(6800) {
			btns |= BtnPass
		}
		if s.Options.Difficulty == "hard" && distBallSq > int64(3200)*int64(3200) && distBallSq < int64(16000)*int64(16000) {
			btns |= BtnShoot
		}
		frontApproach := (mx*carrier.FacingX+my*carrier.FacingY)/1000 < -200
		if frontApproach && distBallSq < int64(1250)*int64(1250) && s.Frame%int64(cadence*10) == 0 && p.ActionTick == 0 {
			btns |= BtnLoft
		}
		ownGoalX := -dir * PitchHalfX
		if s.Options.Difficulty == "hard" && absInt(carrier.X-ownGoalX) < 17000 && absInt(carrier.Y) < 9500 {
			btns |= BtnThrough
		}
	}
	return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
}
