package engine

import "errors"

func QueueInput(s *State, seat int, input Input) error {
	if seat < 0 || seat > 1 {
		return errors.New("无效席位")
	}
	if input.Seq <= s.Inputs[seat].ReceivedSeq || input.Seq > MaxInputSeq {
		return errors.New("操作序号已过期")
	}
	if input.MoveX < -1000 || input.MoveX > 1000 || input.MoveY < -1000 || input.MoveY > 1000 {
		return errors.New("移动方向超出范围")
	}
	if input.Buttons < 0 || input.Buttons&^BtnMask != 0 {
		return errors.New("操作按键无效")
	}
	if input.Cancel && (input.MoveX != 0 || input.MoveY != 0 || input.Buttons != 0) {
		return errors.New("取消操作必须释放全部按键")
	}
	seatInput := &s.Inputs[seat]
	seatInput.ReceivedSeq = input.Seq
	if input.Cancel {
		seatInput.Pending = []Input{input}
		return nil
	}
	if len(seatInput.Pending) >= MaxPendingInputs {
		seatInput.Pending = seatInput.Pending[len(seatInput.Pending)-MaxPendingInputs+1:]
	}
	seatInput.Pending = append(seatInput.Pending, input)
	return nil
}

func ClearInput(s *State, seat int) {
	if seat < 0 || seat > 1 {
		return
	}
	s.Inputs[seat].Current = Input{Seq: s.Inputs[seat].Current.Seq, Cancel: true}
	s.Inputs[seat].Pending = nil
	s.Inputs[seat].PrevButtons = 0
	if controlled := s.Controlled[seat]; controlled >= 0 && controlled < len(s.Players) {
		p := &s.Players[controlled]
		if p.Charge > 0 && p.ActionTick < 0 {
			p.Charge = 0
			p.Action = "idle"
			p.ActionTick = 0
		}
	}
}

func actionTiming(kind string) (int, int) {
	switch kind {
	case "pass":
		return 5, 22
	case "through":
		return 5, 24
	case "loft":
		return 7, 28
	case "shot":
		return 6, 30
	case "tackle":
		return 7, 28
	default:
		return 0, 0
	}
}

func switchPlayer(s *State, side int, allowSame bool) {
	current := s.Controlled[side]
	bestID := -1
	bestDist := int64(1 << 62)
	secondID := -1
	secondDist := int64(1 << 62)
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side != side || p.Role == "keeper" {
			continue
		}
		d := distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)
		if d < bestDist {
			secondID, secondDist = bestID, bestDist
			bestID, bestDist = i, d
		} else if d < secondDist {
			secondID, secondDist = i, d
		}
	}
	if bestID < 0 {
		return
	}
	if !allowSame && bestID == current && secondID >= 0 {
		s.Controlled[side] = secondID
		return
	}
	s.Controlled[side] = bestID
}

func findPassTarget(s *State, passer *Player, aimX, aimY int, through bool) *Player {
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = passer.FacingX, passer.FacingY
	}
	var best *Player
	bestScore := int64(-1 << 60)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != passer.Side || mate.ID == passer.ID {
			continue
		}
		if mate.Role == "keeper" && through {
			continue
		}
		dx := mate.X - passer.X
		dy := mate.Y - passer.Y
		dist := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
		if dist < 1500 || dist > 56000 {
			continue
		}
		nx, ny := scaledVector(dx, dy, 1000)
		dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
		if dot < 250000 {
			continue
		}
		score := dot*3 - dist*18
		if mate.Role == "keeper" {
			score -= 600000
		}
		if through && dx*s.AttackDir[passer.Side] > 0 {
			score += 350000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	return best
}

func canKickBall(s *State, p *Player) bool {
	if s.Ball.Owner == p.ID {
		return true
	}
	if s.Ball.Owner != -1 {
		return false
	}
	if s.Ball.ControlLockPlayer == p.ID && s.Frame < s.Ball.ControlLockUntil {
		return false
	}
	if s.Ball.Z > 1950 {
		return false
	}
	return distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(1100)*int64(1100)
}

func startKickAction(s *State, p *Player, kind string, aimX, aimY int) {
	p.Action = kind
	p.ActionTick = 1
	p.AimX = aimX
	p.AimY = aimY
	if aimX != 0 || aimY != 0 {
		fx, fy := scaledVector(aimX, aimY, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
	}
}

func executeKick(s *State, p *Player) {
	if !canKickBall(s, p) {
		return
	}
	aimX, aimY := p.AimX, p.AimY
	if aimX == 0 && aimY == 0 {
		aimX, aimY = p.FacingX, p.FacingY
	}
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = s.AttackDir[p.Side]*1000, 0
	}
	speed := 580
	vz := 25
	var receiver *Player
	switch p.Action {
	case "pass":
		receiver = findPassTarget(s, p, aimX, aimY, false)
		if receiver != nil {
			dx := receiver.X + receiver.VX*6 - p.X
			dy := receiver.Y + receiver.VY*6 - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(480+dist/75, 550, 740)
		} else {
			speed = 580
		}
		vz = 25
		s.Stats[p.Side].Passes++
	case "through":
		receiver = findPassTarget(s, p, aimX, aimY, true)
		if receiver != nil {
			leadX := receiver.X + receiver.VX*18 + s.AttackDir[p.Side]*3200
			leadY := receiver.Y + receiver.VY*14
			dx := clampInt(leadX, -PitchHalfX+2000, PitchHalfX-2000) - p.X
			dy := clampInt(leadY, -PitchHalfY+2000, PitchHalfY-2000) - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(680+dist/80, 730, 860)
		} else {
			speed = 780
		}
		vz = 20
		s.Stats[p.Side].Passes++
	case "loft":
		receiver = findPassTarget(s, p, aimX, aimY, false)
		if receiver != nil {
			dx := receiver.X + receiver.VX*14 - p.X
			dy := receiver.Y + receiver.VY*14 - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(460+dist/90, 520, 720)
			vz = clampInt(260+dist/320, 280, 355)
		} else {
			speed = 560
			vz = 300
		}
		s.Stats[p.Side].Passes++
	case "shot":
		charge := clampInt(p.Charge, 1, MaxCharge)
		goalX := s.AttackDir[p.Side] * PitchHalfX
		toGoalX := goalX - p.X
		if toGoalX*dirX > 0 && absInt(toGoalX) < 42000 {
			aimCornerY := clampInt(dirY*3200/1000, -GoalHalfY+550, GoalHalfY-550)
			gDirX, gDirY := scaledVector(toGoalX, aimCornerY-p.Y, 1000)
			dirX, dirY = scaledVector(dirX*35+gDirX*65, dirY*35+gDirY*65, 1000)
		}
		speed = 650 + charge*8
		vz = 70 + charge*4
		s.Stats[p.Side].Shots++
		if toGoalX*dirX > 0 && dirX != 0 {
			projectedY := p.Y + int(int64(toGoalX)*int64(dirY)/int64(dirX))
			if absInt(projectedY) < GoalHalfY {
				s.Stats[p.Side].ShotsOnTarget++
			}
		}
	}
	vx := dirX * speed / 1000
	vy := dirY * speed / 1000
	s.Ball.Owner = -1
	s.Ball.LastTouch = p.ID
	s.Ball.LastTouchSide = p.Side
	s.Ball.ControlLockPlayer = p.ID
	s.Ball.ControlLockUntil = s.Frame + PassLockTicks
	s.Ball.X = p.X + dirX*DribbleOffset/1000
	s.Ball.Y = p.Y + dirY*DribbleOffset/1000
	if s.Ball.Z < BallRadius {
		s.Ball.Z = BallRadius
	}
	s.Ball.VX = vx
	s.Ball.VY = vy
	s.Ball.VZ = vz
	p.FacingX = dirX
	p.FacingY = dirY
	emitEvent(s, p.Action, p.ID, p.Side, s.Ball.X, s.Ball.Y)
	if receiver != nil && receiver.Role != "keeper" && p.ID == s.Controlled[p.Side] {
		s.Controlled[p.Side] = receiver.ID
	}
}

func attemptTackleHit(s *State, tackler *Player) {
	if s.Ball.Z > 950 {
		return
	}
	reachSq := int64(1150) * int64(1150)
	if s.Ball.Owner >= 0 && s.Ball.Owner != tackler.ID {
		victim := &s.Players[s.Ball.Owner]
		if victim.Side == tackler.Side {
			return
		}
		if distSq(tackler.X, tackler.Y, victim.X, victim.Y) > reachSq && distSq(tackler.X, tackler.Y, s.Ball.X, s.Ball.Y) > reachSq {
			return
		}
		victim.Charge = 0
		if victim.ActionTick < 0 {
			victim.Action = "idle"
			victim.ActionTick = 0
		}
		s.Ball.Owner = -1
		s.Ball.LastTouch = tackler.ID
		s.Ball.LastTouchSide = tackler.Side
		s.Ball.ControlLockPlayer = victim.ID
		s.Ball.ControlLockUntil = s.Frame + ControlLockTicks
		s.Ball.VX = tackler.FacingX * 260 / 1000
		s.Ball.VY = tackler.FacingY * 260 / 1000
		s.Ball.VZ = 45
		s.Stats[tackler.Side].Tackles++
		emitEvent(s, "tackle", tackler.ID, tackler.Side, s.Ball.X, s.Ball.Y)
		return
	}
	if s.Ball.Owner == -1 && distSq(tackler.X, tackler.Y, s.Ball.X, s.Ball.Y) <= reachSq {
		if s.Ball.ControlLockPlayer == tackler.ID && s.Frame < s.Ball.ControlLockUntil {
			return
		}
		s.Ball.LastTouch = tackler.ID
		s.Ball.LastTouchSide = tackler.Side
		s.Ball.VX = tackler.FacingX * 280 / 1000
		s.Ball.VY = tackler.FacingY * 280 / 1000
		s.Ball.VZ = 35
		s.Stats[tackler.Side].Tackles++
		emitEvent(s, "tackle", tackler.ID, tackler.Side, s.Ball.X, s.Ball.Y)
	}
}

func attemptStandingPoke(s *State, defender *Player) {
	if s.Ball.Owner < 0 || s.Ball.Owner == defender.ID {
		return
	}
	victim := &s.Players[s.Ball.Owner]
	if victim.Side == defender.Side {
		return
	}
	if distSq(defender.X, defender.Y, victim.X, victim.Y) > int64(820)*int64(820) {
		return
	}
	victim.Charge = 0
	if victim.ActionTick < 0 {
		victim.Action = "idle"
		victim.ActionTick = 0
	}
	s.Ball.Owner = defender.ID
	s.Ball.LastTouch = defender.ID
	s.Ball.LastTouchSide = defender.Side
	s.Ball.ControlLockPlayer = victim.ID
	s.Ball.ControlLockUntil = s.Frame + 18
	if defender.Role != "keeper" {
		s.Controlled[defender.Side] = defender.ID
	}
	s.Stats[defender.Side].Tackles++
	emitEvent(s, "tackle", defender.ID, defender.Side, s.Ball.X, s.Ball.Y)
}

func applySeatInput(s *State, seat int, input Input, prevButtons int) {
	controlledID := s.Controlled[seat]
	if controlledID < 0 || controlledID >= len(s.Players) {
		return
	}
	p := &s.Players[controlledID]
	if s.Phase == "goal_kick" && s.SetPieceSide == seat && s.Ball.Owner >= 0 {
		p = &s.Players[s.Ball.Owner]
	}
	pressed := input.Buttons &^ prevButtons
	released := prevButtons &^ input.Buttons

	if input.Cancel {
		if p.Charge > 0 && p.ActionTick < 0 {
			p.Charge = 0
			p.Action = "idle"
			p.ActionTick = 0
		}
		return
	}

	if pressed&BtnSwitch != 0 && s.Phase == "play" && s.Ball.Owner != p.ID {
		switchPlayer(s, seat, false)
		p = &s.Players[s.Controlled[seat]]
	}

	if s.Phase == "kickoff" || s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" {
		if s.SetPieceSide != seat {
			movePlayer(s, p, input.MoveX, input.MoveY, input.Buttons&BtnSprint != 0)
			enforceSetPieceDistance(s, p)
			return
		}
		if s.Phase != "kickoff" && s.Frame < s.PhaseUntil-SetPieceAuto+15 {
			movePlayer(s, p, 0, 0, false)
			return
		}
		if pressed&(BtnPass|BtnThrough|BtnLoft|BtnShoot) != 0 || input.MoveX != 0 || input.MoveY != 0 {
			s.Phase = "play"
			s.PhaseUntil = 0
		} else {
			movePlayer(s, p, 0, 0, false)
			return
		}
	}

	if p.ActionTick > 0 {
		progressPlayerAction(s, p)
		return
	}

	if p.ActionTick < 0 && p.Action == "shot" {
		if pressed&BtnPass != 0 {
			p.Charge = 0
			p.Action = "idle"
			p.ActionTick = 0
			movePlayer(s, p, input.MoveX, input.MoveY, input.Buttons&BtnSprint != 0)
			return
		}
		if input.Buttons&BtnShoot != 0 {
			if p.Charge < MaxCharge {
				p.Charge++
			}
			movePlayer(s, p, input.MoveX, input.MoveY, false)
			return
		}
		if released&BtnShoot != 0 || input.Buttons&BtnShoot == 0 {
			startKickAction(s, p, "shot", input.MoveX, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
	}

	moveX, moveY := input.MoveX, input.MoveY
	if canKickBall(s, p) {
		if pressed&BtnShoot != 0 {
			p.Action = "shot"
			p.ActionTick = -1
			p.Charge = 1
			movePlayer(s, p, moveX, moveY, false)
			return
		}
		if pressed&BtnPass != 0 {
			startKickAction(s, p, "pass", moveX, moveY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&BtnThrough != 0 {
			startKickAction(s, p, "through", moveX, moveY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&BtnLoft != 0 {
			startKickAction(s, p, "loft", moveX, moveY)
			progressPlayerAction(s, p)
			return
		}
	} else {
		if pressed&BtnLoft != 0 && p.Role != "keeper" {
			startKickAction(s, p, "tackle", moveX, moveY)
			progressPlayerAction(s, p)
			return
		}
		if input.Buttons&BtnPass != 0 && p.Role != "keeper" {
			attemptStandingPoke(s, p)
			if s.Ball.Owner != p.ID {
				bx, by := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
				if moveX == 0 && moveY == 0 {
					moveX, moveY = bx, by
				} else {
					moveX = moveX*40/100 + bx*60/100
					moveY = moveY*40/100 + by*60/100
				}
			}
		}
	}

	movePlayer(s, p, moveX, moveY, input.Buttons&BtnSprint != 0)
}

func enforceSetPieceDistance(s *State, p *Player) {
	if s.Phase == "kickoff" {
		d2 := distSq(p.X, p.Y, 0, 0)
		minR := CenterRadius + 400
		if d2 < int64(minR)*int64(minR) {
			nx, ny := scaledVector(p.X, p.Y, 1000)
			if nx == 0 && ny == 0 {
				nx = -s.AttackDir[p.Side] * 1000
			}
			p.X = nx * minR / 1000
			p.Y = ny * minR / 1000
			p.VX = 0
			p.VY = 0
		}
	}
}

func progressPlayerAction(s *State, p *Player) {
	contactTick, recoveryTick := actionTiming(p.Action)
	if p.Action == "tackle" {
		if p.ActionTick <= 14 {
			lunge := 185 - p.ActionTick*9
			p.VX = p.FacingX * lunge / 1000
			p.VY = p.FacingY * lunge / 1000
			p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
			p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
		} else {
			p.VX = approachInt(p.VX, 0, AccelStep)
			p.VY = approachInt(p.VY, 0, AccelStep)
			p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
			p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
		}
		if p.ActionTick >= 4 && p.ActionTick <= 14 {
			attemptTackleHit(s, p)
		}
	} else {
		p.VX = approachInt(p.VX, 0, AccelStep)
		p.VY = approachInt(p.VY, 0, AccelStep)
		p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
		p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
		if p.ActionTick == contactTick {
			executeKick(s, p)
		}
	}
	p.ActionTick++
	if p.ActionTick > recoveryTick {
		p.Action = "idle"
		p.ActionTick = 0
		p.Charge = 0
		p.AimX = 0
		p.AimY = 0
	}
}

func movePlayer(s *State, p *Player, moveX, moveY int, sprint bool) {
	hasBall := s.Ball.Owner == p.ID
	maxSpeed := OffBallSpeed
	sprintSpeed := OffBallSprint
	if hasBall {
		maxSpeed = DribbleSpeed
		sprintSpeed = DribbleSprint
	}
	if p.ActionTick < 0 && p.Charge > 0 {
		maxSpeed = ChargeSpeed
		sprint = false
	}
	targetSpeed := maxSpeed
	moving := moveX != 0 || moveY != 0
	if sprint && moving && p.Stamina > 0 {
		if p.Stamina >= 120 {
			targetSpeed = sprintSpeed
		} else {
			targetSpeed = maxSpeed + (sprintSpeed-maxSpeed)*p.Stamina/120
		}
		p.Stamina = clampInt(p.Stamina-3, 0, MaxStamina)
	} else {
		recover := 2
		if !moving {
			recover = 3
		}
		p.Stamina = clampInt(p.Stamina+recover, 0, MaxStamina)
	}
	var targetVX, targetVY int
	if moving {
		mag := isqrt(int64(moveX)*int64(moveX) + int64(moveY)*int64(moveY))
		if mag > 1000 {
			moveX = int(int64(moveX) * 1000 / mag)
			moveY = int(int64(moveY) * 1000 / mag)
		}
		targetVX = moveX * targetSpeed / 1000
		targetVY = moveY * targetSpeed / 1000
		fx, fy := scaledVector(moveX, moveY, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
	}
	p.VX = approachInt(p.VX, targetVX, AccelStep)
	p.VY = approachInt(p.VY, targetVY, AccelStep)
	p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
	p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
	if p.ActionTick == 0 {
		if p.VX != 0 || p.VY != 0 {
			p.Action = "run"
		} else {
			p.Action = "idle"
		}
	}
}
