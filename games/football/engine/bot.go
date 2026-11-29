package engine

func BotInput(s *State, seat int) Input {
	seq := s.Inputs[seat].ReceivedSeq + 1
	if s.Finished || s.Phase == "countdown" || s.Phase == "goal" || s.Phase == "halftime" {
		return Input{Seq: seq}
	}
	controlledID := s.Controlled[seat]
	if controlledID < 0 || controlledID >= len(s.Players) {
		return Input{Seq: seq}
	}
	p := &s.Players[controlledID]
	dir := s.AttackDir[seat]

	if s.Phase == "kickoff" || s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" {
		if s.SetPieceSide == seat {
			if s.Phase == "corner" {
				return Input{Seq: seq, MoveX: -dir * 300, MoveY: clampInt(-s.SetPieceY, -1000, 1000), Buttons: BtnLoft}
			}
			if s.Phase == "goal_kick" {
				return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnLoft}
			}
			return Input{Seq: seq, MoveX: dir * 1000, MoveY: 0, Buttons: BtnPass}
		}
		return Input{Seq: seq}
	}

	cadence := 4
	chargeTarget := 26
	shootRange := 23000
	switch s.Options.Difficulty {
	case "easy":
		cadence = 10
		chargeTarget = 18
		shootRange = 19000
	case "hard":
		cadence = 2
		chargeTarget = 34
		shootRange = 26500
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
		targetCornerY := 2300
		if oppKeeperY > 0 {
			targetCornerY = -2300
		}
		if p.ActionTick < 0 && p.Action == "shot" {
			mx, my := scaledVector(goalX-p.X, targetCornerY-p.Y, 1000)
			if p.Charge >= chargeTarget {
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: 0}
			}
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnShoot}
		}
		distToGoal := isqrt(distSq(p.X, p.Y, goalX, 0))
		if distToGoal < int64(shootRange) && (goalX-p.X)*dir > 4000 {
			mx, my := scaledVector(goalX-p.X, targetCornerY-p.Y, 1000)
			return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: BtnShoot}
		}
		nearestOppDist := int64(1 << 62)
		var nearestOpp *Player
		for i := range s.Players {
			opp := &s.Players[i]
			if opp.Side == seat || opp.Role == "keeper" {
				continue
			}
			d := distSq(p.X, p.Y, opp.X, opp.Y)
			if d < nearestOppDist {
				nearestOppDist = d
				nearestOpp = opp
			}
		}
		if nearestOpp != nil && nearestOppDist < int64(4200)*int64(4200) && s.Frame%int64(cadence) == 0 {
			mate := findPassTarget(s, p, dir*1000, 0, true)
			if mate != nil && (mate.X-p.X)*dir > 2500 {
				mx, my := scaledVector(mate.X-p.X, mate.Y-p.Y, 1000)
				btn := BtnPass
				if s.Options.Difficulty == "hard" && (mate.X-p.X)*dir > 9000 {
					btn = BtnThrough
				}
				return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btn}
			}
		}
		moveTargetY := clampInt(p.Y/2, -9000, 9000)
		if nearestOpp != nil && nearestOppDist < int64(5500)*int64(5500) {
			if nearestOpp.Y >= p.Y {
				moveTargetY = clampInt(p.Y-6000, -PitchHalfY+4000, PitchHalfY-4000)
			} else {
				moveTargetY = clampInt(p.Y+6000, -PitchHalfY+4000, PitchHalfY-4000)
			}
		}
		mx, my := scaledVector(goalX-p.X, moveTargetY-p.Y, 1000)
		btns := 0
		if p.Stamina > 250 && s.Options.Difficulty != "easy" {
			btns = BtnSprint
		}
		return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
	}

	bestID := controlledID
	bestDist := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != seat || mate.Role == "keeper" {
			continue
		}
		d := distSq(mate.X, mate.Y, s.Ball.X, s.Ball.Y)
		if d < bestDist {
			bestDist = d
			bestID = i
		}
	}
	if bestID != controlledID && s.Frame%int64(cadence*4) == 0 {
		return Input{Seq: seq, Buttons: BtnSwitch}
	}
	leadX := s.Ball.X + s.Ball.VX*4
	leadY := s.Ball.Y + s.Ball.VY*4
	mx, my := scaledVector(leadX-p.X, leadY-p.Y, 1000)
	distBallSq := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
	btns := 0
	if distBallSq > int64(2500)*int64(2500) && p.Stamina > 220 {
		btns |= BtnSprint
	}
	if s.Ball.Owner >= 0 && s.Players[s.Ball.Owner].Side != seat {
		if distBallSq < int64(1300)*int64(1300) && s.Frame%int64(cadence*3) == 0 && p.ActionTick == 0 {
			btns |= BtnLoft
		}
	}
	return Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: btns}
}
