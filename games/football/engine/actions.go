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
		return 5, 20
	case "through":
		return 5, 22
	case "loft":
		return 7, 26
	case "throw_in":
		return 8, 22
	case "shot":
		return 6, 28
	case "tackle":
		return 7, 28
	case "fallen":
		return 0, FallenTicks
	case "dive":
		return 0, DiveTicks
	default:
		return 0, 0
	}
}

func switchPlayer(s *State, side int, allowSame bool, aimX, aimY int) {
	current := s.Controlled[side]
	if aimX != 0 || aimY != 0 {
		dirX, dirY := scaledVector(aimX, aimY, 1000)
		if dirX != 0 || dirY != 0 {
			coneBest := -1
			coneCost := int64(1 << 62)
			halfBest := -1
			halfCost := int64(1 << 62)
			for i := range s.Players {
				p := &s.Players[i]
				if p.Side != side || p.Role == "keeper" || p.SentOff {
					continue
				}
				if !allowSame && i == current {
					continue
				}
				dx := p.X - s.Ball.X
				dy := p.Y - s.Ball.Y
				proj := int64(dx)*int64(dirX) + int64(dy)*int64(dirY)
				if proj <= 0 {
					continue
				}
				dist := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
				if dist == 0 {
					continue
				}
				perp := int64(absInt(int((int64(dx)*int64(dirY) - int64(dy)*int64(dirX)) / 1000)))
				nx, ny := scaledVector(dx, dy, 1000)
				dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
				if dot >= 780000 {
					cost := dist + perp*2
					if cost < coneCost {
						coneCost = cost
						coneBest = i
					}
				}
				costHalf := dist + perp*3
				if costHalf < halfCost {
					halfCost = costHalf
					halfBest = i
				}
			}
			if coneBest >= 0 {
				s.Controlled[side] = coneBest
				return
			}
			if halfBest >= 0 {
				s.Controlled[side] = halfBest
				return
			}
		}
	}
	bestID := -1
	bestDist := int64(1 << 62)
	secondID := -1
	secondDist := int64(1 << 62)
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side != side || p.Role == "keeper" || p.SentOff {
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

func findPassTarget(s *State, passer *Player, aimX, aimY int) *Player {
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = passer.FacingX, passer.FacingY
	}
	var best *Player
	bestScore := int64(-1 << 60)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != passer.Side || mate.ID == passer.ID || mate.SentOff || mate.Action == "fallen" {
			continue
		}
		dx := mate.X - passer.X
		dy := mate.Y - passer.Y
		dist := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
		if dist < 1500 || dist > 62000 {
			continue
		}
		nx, ny := scaledVector(dx, dy, 1000)
		dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
		if dot < 220000 {
			continue
		}
		score := dot*3 - dist*16
		if mate.Role == "keeper" {
			score -= 650000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	return best
}

func findLoftTarget(s *State, passer *Player, aimX, aimY int) *Player {
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = passer.FacingX, passer.FacingY
	}
	var best *Player
	bestScore := int64(-1 << 60)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != passer.Side || mate.ID == passer.ID || mate.SentOff || mate.Action == "fallen" {
			continue
		}
		if passer.Role == "keeper" && mate.Role == "keeper" {
			continue
		}
		dx := mate.X - passer.X
		dy := mate.Y - passer.Y
		dist := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
		if dist < 2200 || dist > 76000 {
			continue
		}
		nx, ny := scaledVector(dx, dy, 1000)
		dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
		if dot < 220000 {
			continue
		}
		score := dot*3 - dist*4
		if dist >= 12000 && dist <= 52000 {
			score += 120000
		}
		if mate.Role == "keeper" {
			score -= 800000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	return best
}

func loftBallistics(dist, baseTicks, minTicks, maxTicks, distPerTick int) (int, int) {
	flightTicks := clampInt(baseTicks+dist/distPerTick, minTicks, maxTicks)
	simDist := 0
	simV := 100000
	for range flightTicks {
		simDist += simV
		simV = simV * 997 / 1000
	}
	speed := clampInt(int(int64(dist)*100000/int64(max(simDist, 1))), 220, 1380)
	vz := (360 - BallRadius + Gravity*flightTicks*(flightTicks-1)/2) / flightTicks
	return speed, clampInt(vz, 130, 560)
}

func shotHash(seed uint64, frame int64, actor, charge, x, y, salt int) int {
	h := seed ^ uint64(frame+1)*2654435761 ^ uint64(actor+17)*2246822519 ^ uint64(charge+31)*3266489917 ^ uint64(x+100003)*668265263 ^ uint64(y+200009)*374761393 ^ uint64(salt+1)*1103515245
	h ^= h >> 30
	h *= 0xbf58476d1ce4e5b9
	h ^= h >> 27
	h *= 0x94d049bb133111eb
	h ^= h >> 31
	return int(h%2001) - 1000
}

func findThroughTarget(s *State, passer *Player, aimX, aimY int) (*Player, int, int) {
	dir := s.AttackDir[passer.Side]
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = passer.FacingX, passer.FacingY
	}
	var best *Player
	bestScore := int64(-1 << 60)
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != passer.Side || mate.ID == passer.ID || mate.Role == "keeper" || mate.SentOff || mate.Action == "fallen" {
			continue
		}
		dx := mate.X - passer.X
		dy := mate.Y - passer.Y
		dist := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
		if dist < 2000 || dist > 64000 {
			continue
		}
		nx, ny := scaledVector(dx, dy, 1000)
		dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
		if dot < -150000 {
			continue
		}
		forwardGain := int64(dx * dir)
		if forwardGain < -7000 && dot < 450000 {
			continue
		}
		score := dot*2 + forwardGain*24 - dist*8
		if mate.Role == "forward" || mate.Role == "winger" {
			score += 360000
		} else if mate.Role == "midfielder" {
			score += 180000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	if best == nil {
		return nil, clampInt(passer.X+dirX*16000/1000, -PitchHalfX+6500, PitchHalfX-6500), clampInt(passer.Y+dirY*14000/1000, -PitchHalfY+3500, PitchHalfY-3500)
	}
	dist := int(isqrt(distSq(passer.X, passer.Y, best.X, best.Y)))
	leadAhead := clampInt(7200+dist/5, 7200, 13000)
	leadX := clampInt(best.X+dir*leadAhead+best.VX*10, -PitchHalfX+6500, PitchHalfX-6500)
	inwardPull := -best.Y / 6
	leadY := clampInt(best.Y+best.VY*8+inwardPull+dirY*1800/1000, -PitchHalfY+3500, PitchHalfY-3500)
	return best, leadX, leadY
}

func canKickBall(s *State, p *Player) bool {
	if p.SentOff || p.Action == "fallen" || p.Action == "dive" {
		return false
	}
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
	if kind == "shot" {
		goalX := s.AttackDir[p.Side] * PitchHalfX
		targetY := clampInt(clampInt(aimY, -1000, 1000)*(GoalHalfY-620)/1000, -GoalHalfY+620, GoalHalfY-620)
		fx, fy := scaledVector(goalX-p.X, targetY-p.Y, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
		return
	}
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
	clearBallPass(&s.Ball)
	switch p.Action {
	case "pass":
		receiver := findPassTarget(s, p, aimX, aimY)
		if receiver != nil {
			tx := receiver.X + receiver.VX*4
			ty := receiver.Y + receiver.VY*4
			dx := tx - p.X
			dy := ty - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(470+dist/60, 540, 780)
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = tx
			s.Ball.PassTargetY = ty
			s.Ball.PassKind = "pass"
			s.Ball.PassFrom = p.ID
		} else {
			speed = 580
		}
		vz = 22
		s.Stats[p.Side].Passes++
	case "through":
		receiver, leadX, leadY := findThroughTarget(s, p, aimX, aimY)
		dx := leadX - p.X
		dy := leadY - p.Y
		dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
		if dist > 400 {
			dirX, dirY = scaledVector(dx, dy, 1000)
		}
		speed = clampInt(dist*20/1000+135, 420, 740)
		vz = 18
		if receiver != nil {
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = leadX
			s.Ball.PassTargetY = leadY
			s.Ball.PassKind = "through"
			s.Ball.PassFrom = p.ID
		}
		s.Stats[p.Side].Passes++
	case "loft":
		receiver := findLoftTarget(s, p, aimX, aimY)
		if receiver != nil {
			rawDist := int(isqrt(distSq(p.X, p.Y, receiver.X, receiver.Y)))
			estTicks := clampInt(16+rawDist/1450, 18, 52)
			if p.Role == "keeper" {
				estTicks = clampInt(20+rawDist/1400, 22, 58)
			}
			leadTicks := clampInt(estTicks/6, 2, 6)
			tx := clampInt(receiver.X+receiver.VX*leadTicks, -PitchHalfX+2200, PitchHalfX-2200)
			ty := clampInt(receiver.Y+receiver.VY*leadTicks, -PitchHalfY+2200, PitchHalfY-2200)
			dirX, dirY = scaledVector(tx-p.X, ty-p.Y, 1000)
			startX := p.X + dirX*DribbleOffset/1000
			startY := p.Y + dirY*DribbleOffset/1000
			dx := tx - startX
			dy := ty - startY
			dist := max(800, int(isqrt(int64(dx)*int64(dx)+int64(dy)*int64(dy))))
			if p.Role == "keeper" {
				speed, vz = loftBallistics(dist, 20, 22, 58, 1400)
			} else {
				speed, vz = loftBallistics(dist, 16, 18, 52, 1450)
			}
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = tx
			s.Ball.PassTargetY = ty
			s.Ball.PassKind = "loft"
			s.Ball.PassFrom = p.ID
		} else if p.Role == "keeper" {
			dirX, dirY = scaledVector(s.AttackDir[p.Side]*1000, clampInt(aimY, -600, 600), 1000)
			speed = 860
			vz = 360
		} else {
			speed = 580
			vz = 305
		}
		s.Stats[p.Side].Passes++
	case "throw_in":
		inwardY := aimY
		if s.SetPieceY > 0 && inwardY > -200 {
			inwardY = -800
		} else if s.SetPieceY < 0 && inwardY < 200 {
			inwardY = 800
		}
		receiver := findPassTarget(s, p, aimX, inwardY)
		if receiver != nil && receiver.Role != "keeper" {
			tx := receiver.X + receiver.VX*6
			ty := receiver.Y + receiver.VY*6
			dx := tx - p.X
			dy := ty - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(340+dist/65, 380, 560)
			vz = clampInt(90+dist/260, 105, 160)
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = tx
			s.Ball.PassTargetY = ty
			s.Ball.PassKind = "pass"
			s.Ball.PassFrom = p.ID
		} else {
			dirX, dirY = scaledVector(aimX, inwardY, 1000)
			if dirX == 0 && dirY == 0 {
				if s.SetPieceY > 0 {
					dirX, dirY = s.AttackDir[p.Side]*500, -866
				} else {
					dirX, dirY = s.AttackDir[p.Side]*500, 866
				}
			}
			speed = 440
			vz = 120
		}
		s.Ball.Z = 1950
		s.Stats[p.Side].Passes++
	case "shot":
		charge := clampInt(p.Charge, 1, MaxCharge)
		goalX := s.AttackDir[p.Side] * PitchHalfX
		rawAimY := clampInt(p.AimY, -1000, 1000)
		targetY := clampInt(rawAimY*(GoalHalfY-620)/1000, -GoalHalfY+620, GoalHalfY-620)
		dx := goalX - p.X
		if dx*s.AttackDir[p.Side] < 1000 {
			dx = s.AttackDir[p.Side] * 1000
		}
		baseDist := int(isqrt(int64(dx)*int64(dx) + int64(targetY-p.Y)*int64(targetY-p.Y)))
		extraZ := 0
		if baseDist > 36000 {
			excess := baseDist - 36000
			maxErrY := clampInt(excess*24/100, 0, 5800)
			if p.FacingX*s.AttackDir[p.Side] < 400 {
				maxErrY += 1200
			}
			errY := shotHash(s.Seed, s.Frame, p.ID, charge, p.X, p.Y, 1) * maxErrY / 1000
			targetY += errY
			if baseDist > 38000 {
				maxErrZ := clampInt((baseDist-38000)*11/100, 0, 1900)
				zRoll := shotHash(s.Seed, s.Frame, p.ID, charge, p.X, p.Y, 2)
				extraZ = (zRoll + 300) * maxErrZ / 1300
			}
		}
		dy := targetY - p.Y
		dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
		dirX, dirY = scaledVector(dx, dy, 1000)
		speed = clampInt(740+charge*12, 740, 1340)
		if dist > 40000 {
			speed -= clampInt((dist-40000)/160, 0, 160)
		}
		speed = clampInt(speed, 740, 1340)
		simX := p.X + dirX*DribbleOffset/1000
		simVX := dirX * speed / 1000
		tGoal := 1
		for t := 1; t <= 95; t++ {
			simX += simVX
			simVX = simVX * 997 / 1000
			tGoal = t
			if (s.AttackDir[p.Side] > 0 && simX >= goalX) || (s.AttackDir[p.Side] < 0 && simX <= goalX) {
				break
			}
		}
		targetZ := clampInt(360+charge*24+extraZ, 300, 3400)
		vzNeeded := (targetZ - BallRadius + Gravity*tGoal*(tGoal-1)/2) / max(tGoal, 1)
		maxVz := 160 + charge*8
		vz = clampInt(vzNeeded, 45, maxVz)
		s.Stats[p.Side].Shots++
		if dx*dirX > 0 && dirX != 0 {
			projectedY := p.Y + int(int64(dx)*int64(dirY)/int64(dirX))
			if absInt(projectedY) < GoalHalfY {
				s.Stats[p.Side].ShotsOnTarget++
			}
		}
	}
	vx := dirX * speed / 1000
	vy := dirY * speed / 1000
	p.KeeperHold = 0
	s.Ball.Owner = -1
	s.Ball.LastTouch = p.ID
	s.Ball.LastTouchSide = p.Side
	s.Ball.ControlLockPlayer = p.ID
	s.Ball.ControlLockUntil = s.Frame + PassLockTicks
	s.Ball.X = p.X + dirX*DribbleOffset/1000
	s.Ball.Y = p.Y + dirY*DribbleOffset/1000
	if p.Action == "throw_in" {
		s.Ball.Z = 1950
	} else if s.Ball.Z < BallRadius {
		s.Ball.Z = BallRadius
	}
	s.Ball.VX = vx
	s.Ball.VY = vy
	s.Ball.VZ = vz
	p.FacingX = dirX
	p.FacingY = dirY
	evKind := p.Action
	if evKind == "throw_in" {
		evKind = "pass"
	}
	emitEvent(s, evKind, p.ID, p.Side, s.Ball.X, s.Ball.Y)
}

func knockPlayerDown(victim *Player, dirX, dirY int) {
	victim.Action = "fallen"
	victim.ActionTick = 1
	victim.Charge = 0
	victim.AimX = 0
	victim.AimY = 0
	victim.DiveDir = 0
	victim.VX = dirX * 92 / 1000
	victim.VY = dirY * 92 / 1000
}

func triggerFoul(s *State, tackler, victim *Player, fromBehind, offBall bool) {
	knockPlayerDown(victim, tackler.FacingX, tackler.FacingY)
	s.Ball.Owner = -1
	s.Ball.VX = s.Ball.VX / 3
	s.Ball.VY = s.Ball.VY / 3
	clearBallPass(&s.Ball)
	s.Stats[tackler.Side].Fouls++

	ownGoalX := -s.AttackDir[tackler.Side] * PitchHalfX
	inBox := absInt(victim.X-ownGoalX) <= PenaltyBoxDepth && absInt(victim.Y) <= PenaltyBoxHalfY

	defendersCloser := 0
	for i := range s.Players {
		other := &s.Players[i]
		if other.Side != tackler.Side || other.ID == tackler.ID || other.Role == "keeper" || other.SentOff {
			continue
		}
		if absInt(other.X-ownGoalX) < absInt(victim.X-ownGoalX) {
			defendersCloser++
		}
	}
	dogso := fromBehind && defendersCloser == 0 && absInt(victim.X-ownGoalX) < 34000

	card := ""
	secondYellow := false
	if dogso {
		card = "red"
	} else if fromBehind || inBox || offBall || tackler.YellowCards >= 1 {
		if tackler.YellowCards >= 1 {
			card = "red"
			secondYellow = true
		} else {
			card = "yellow"
		}
	}

	if card == "yellow" {
		tackler.YellowCards++
		s.Stats[tackler.Side].YellowCards++
		emitEvent(s, "yellow_card", tackler.ID, tackler.Side, victim.X, victim.Y)
	} else if card == "red" {
		if secondYellow {
			tackler.YellowCards++
			s.Stats[tackler.Side].YellowCards++
			emitEvent(s, "yellow_card", tackler.ID, tackler.Side, victim.X, victim.Y)
		}
		if activeOutfieldCount(s, tackler.Side) > 1 {
			tackler.SentOff = true
			if s.Controlled[tackler.Side] == tackler.ID {
				switchPlayer(s, tackler.Side, false, 0, 0)
			}
		}
		s.Stats[tackler.Side].RedCards++
		emitEvent(s, "red_card", tackler.ID, tackler.Side, victim.X, victim.Y)
	}

	s.Phase = "foul"
	pauseFrames := FoulPauseFrames
	if card != "" {
		pauseFrames = FoulCardPauseFrames
	}
	s.PhaseUntil = s.Frame + scaledFrames(pauseFrames, s.Options.GameSpeed)
	s.FoulSpotX = clampInt(victim.X, -PitchHalfX+2000, PitchHalfX-2000)
	s.FoulSpotY = clampInt(victim.Y, -PitchHalfY+2000, PitchHalfY-2000)
	s.FoulSide = victim.Side
	s.FoulActor = tackler.ID
	if secondYellow {
		s.FoulCard = "second_yellow"
	} else {
		s.FoulCard = card
	}
	s.FoulIsPenalty = inBox
	if card != "" {
		if distSq(s.Referee.X, s.Referee.Y, s.FoulSpotX, s.FoulSpotY) > int64(3800)*int64(3800) {
			rx, ry := scaledVector(s.Referee.X-tackler.X, s.Referee.Y-tackler.Y, 3000)
			if rx == 0 && ry == 0 {
				rx, ry = 0, -3000
			}
			s.Referee.X = clampInt(tackler.X+rx, -PitchHalfX+3000, PitchHalfX-3000)
			s.Referee.Y = clampInt(tackler.Y+ry, -PitchHalfY+3000, PitchHalfY-3000)
			s.Referee.VX = 0
			s.Referee.VY = 0
		}
		fx, fy := scaledVector(tackler.X-s.Referee.X, tackler.Y-s.Referee.Y, 1000)
		if fx != 0 || fy != 0 {
			s.Referee.FacingX = fx
			s.Referee.FacingY = fy
		}
		s.Referee.Action = "card"
		if secondYellow {
			s.Referee.Card = "yellow"
		} else {
			s.Referee.Card = card
		}
	} else {
		s.Referee.Action = "whistle"
		s.Referee.Card = ""
	}
	emitEvent(s, "foul", tackler.ID, victim.Side, victim.X, victim.Y)
}

func attemptTackleHit(s *State, tackler *Player) {
	if s.Phase != "play" || s.Ball.Z > 1100 {
		return
	}
	reachSq := int64(1150) * int64(1150)
	bodyReachSq := int64(980) * int64(980)

	var victim *Player
	bestDist := int64(1 << 62)
	if s.Ball.Owner >= 0 && s.Ball.Owner != tackler.ID {
		cand := &s.Players[s.Ball.Owner]
		if cand.Side != tackler.Side && !cand.SentOff && cand.Action != "fallen" {
			dBody := distSq(tackler.X, tackler.Y, cand.X, cand.Y)
			dBall := distSq(tackler.X, tackler.Y, s.Ball.X, s.Ball.Y)
			if dBody <= reachSq || dBall <= reachSq {
				victim = cand
				bestDist = dBody
			}
		}
	}
	if victim == nil {
		for i := range s.Players {
			cand := &s.Players[i]
			if cand.Side == tackler.Side || cand.SentOff || cand.Action == "fallen" {
				continue
			}
			d := distSq(tackler.X, tackler.Y, cand.X, cand.Y)
			if d <= bodyReachSq && d < bestDist {
				bestDist = d
				victim = cand
			}
		}
	}

	if victim != nil {
		if victim.Role == "keeper" && s.Ball.Owner == victim.ID && victim.KeeperHold > 0 {
			triggerFoul(s, tackler, victim, false, false)
			return
		}
		behindDot := (tackler.FacingX*victim.FacingX + tackler.FacingY*victim.FacingY) / 1000
		lungeIntoBack := int64(victim.X-tackler.X)*int64(tackler.FacingX)+int64(victim.Y-tackler.Y)*int64(tackler.FacingY) > 0
		fromBehind := behindDot >= 550 && lungeIntoBack
		dVictim := int(isqrt(distSq(tackler.X, tackler.Y, victim.X, victim.Y)))
		dBall := int(isqrt(distSq(tackler.X, tackler.Y, s.Ball.X, s.Ball.Y)))
		offBall := s.Ball.Owner != victim.ID && distSq(victim.X, victim.Y, s.Ball.X, s.Ball.Y) > int64(1700)*int64(1700)
		manBeforeBall := s.Ball.Owner == victim.ID && dVictim+220 < dBall && behindDot >= 150
		if offBall || fromBehind || manBeforeBall {
			triggerFoul(s, tackler, victim, fromBehind, offBall)
			return
		}
		knockPlayerDown(victim, tackler.FacingX, tackler.FacingY)
		s.Ball.Owner = -1
		s.Ball.LastTouch = tackler.ID
		s.Ball.LastTouchSide = tackler.Side
		s.Ball.ControlLockPlayer = victim.ID
		s.Ball.ControlLockUntil = s.Frame + ControlLockTicks
		clearBallPass(&s.Ball)
		s.Ball.VX = tackler.FacingX * 270 / 1000
		s.Ball.VY = tackler.FacingY * 270 / 1000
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
		clearBallPass(&s.Ball)
		s.Ball.VX = tackler.FacingX * 280 / 1000
		s.Ball.VY = tackler.FacingY * 280 / 1000
		s.Ball.VZ = 35
		s.Stats[tackler.Side].Tackles++
		emitEvent(s, "tackle", tackler.ID, tackler.Side, s.Ball.X, s.Ball.Y)
	}
}

func attemptStandingPoke(s *State, defender *Player) {
	if s.Phase != "play" || defender.SentOff || defender.Action == "fallen" {
		return
	}
	if s.Ball.ControlLockPlayer == defender.ID && s.Frame < s.Ball.ControlLockUntil {
		return
	}
	if s.Ball.Owner < 0 || s.Ball.Owner == defender.ID {
		return
	}
	victim := &s.Players[s.Ball.Owner]
	if victim.Side == defender.Side || (victim.Role == "keeper" && victim.KeeperHold > 0) {
		return
	}
	if distSq(defender.X, defender.Y, victim.X, victim.Y) > int64(760)*int64(760) {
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
	s.Ball.ControlLockUntil = s.Frame + 32
	clearBallPass(&s.Ball)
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
	if p.SentOff {
		switchPlayer(s, seat, true, 0, 0)
		p = &s.Players[s.Controlled[seat]]
	}
	if s.Phase == "goal_kick" && s.SetPieceSide == seat && s.Ball.Owner >= 0 {
		p = &s.Players[s.Ball.Owner]
		s.Controlled[seat] = p.ID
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
		switchPlayer(s, seat, false, input.MoveX, input.MoveY)
		p = &s.Players[s.Controlled[seat]]
	}

	if s.Phase == "shootout_aim" || s.Phase == "shootout_live" {
		if s.Shootout == nil {
			return
		}
		if s.Shootout.KickerSide != seat {
			if p.ActionTick > 0 {
				progressPlayerAction(s, p)
				return
			}
			if pressed&(BtnPass|BtnLoft|BtnShoot|BtnThrough) != 0 && input.MoveY != 0 {
				p.Action = "dive"
				p.ActionTick = 1
				if input.MoveY > 0 {
					p.DiveDir = 1
				} else {
					p.DiveDir = -1
				}
				p.DiveTargetY = clampInt(p.DiveDir*(GoalHalfY-300), -GoalHalfY+200, GoalHalfY-200)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, input.MoveY, false)
			p.X = PitchHalfX - 450
			p.Y = clampInt(p.Y, -GoalHalfY+350, GoalHalfY-350)
			p.FacingX = -1000
			p.FacingY = 0
			return
		}
		if s.Phase == "shootout_live" {
			if p.ActionTick > 0 {
				progressPlayerAction(s, p)
			}
			return
		}
		autoDur := scaledFrames(SetPieceAuto, s.Options.GameSpeed)
		grace := scaledFrames(8, s.Options.GameSpeed)
		if s.Frame < s.PhaseUntil-autoDur+grace {
			movePlayer(s, p, 0, 0, false)
			return
		}
		if p.ActionTick < 0 && p.Action == "shot" {
			if input.Buttons&BtnShoot != 0 {
				if p.Charge < MaxCharge {
					p.Charge++
				}
				return
			}
			s.Phase = "shootout_live"
			s.PhaseUntil = s.Frame + scaledFrames(ShootoutLiveLimit, s.Options.GameSpeed)
			s.Shootout.ShotLaunched = true
			startKickAction(s, p, "shot", 1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&BtnShoot != 0 {
			p.Action = "shot"
			p.ActionTick = -1
			p.Charge = 12
			return
		}
		if pressed&(BtnPass|BtnThrough|BtnLoft) != 0 {
			s.Phase = "shootout_live"
			s.PhaseUntil = s.Frame + scaledFrames(ShootoutLiveLimit, s.Options.GameSpeed)
			s.Shootout.ShotLaunched = true
			p.Charge = 26
			startKickAction(s, p, "shot", 1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		return
	}

	if s.Phase == "penalty" {
		if s.SetPieceSide != seat {
			if p.ActionTick > 0 {
				progressPlayerAction(s, p)
				return
			}
			if pressed&(BtnPass|BtnLoft|BtnShoot|BtnThrough) != 0 && input.MoveY != 0 {
				p.Action = "dive"
				p.ActionTick = 1
				if input.MoveY > 0 {
					p.DiveDir = 1
				} else {
					p.DiveDir = -1
				}
				p.DiveTargetY = clampInt(p.DiveDir*(GoalHalfY-300), -GoalHalfY+200, GoalHalfY-200)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, input.MoveY, false)
			p.X = -s.AttackDir[seat] * (PitchHalfX - 450)
			p.Y = clampInt(p.Y, -GoalHalfY+350, GoalHalfY-350)
			p.FacingX = s.AttackDir[seat] * 1000
			p.FacingY = 0
			return
		}
		autoDur := scaledFrames(SetPieceAuto, s.Options.GameSpeed)
		grace := scaledFrames(15, s.Options.GameSpeed)
		if s.Frame < s.PhaseUntil-autoDur+grace {
			movePlayer(s, p, 0, 0, false)
			return
		}
		if p.ActionTick < 0 && p.Action == "shot" {
			if input.Buttons&BtnShoot != 0 {
				if p.Charge < MaxCharge {
					p.Charge++
				}
				return
			}
			s.Phase = "play"
			s.PhaseUntil = 0
			startKickAction(s, p, "shot", s.AttackDir[seat]*1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&BtnShoot != 0 {
			p.Action = "shot"
			p.ActionTick = -1
			p.Charge = 12
			return
		}
		if pressed&(BtnPass|BtnThrough|BtnLoft) != 0 {
			s.Phase = "play"
			s.PhaseUntil = 0
			p.Charge = 28
			startKickAction(s, p, "shot", s.AttackDir[seat]*1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		return
	}

	if s.Phase == "kickoff" || s.Phase == "throw_in" || s.Phase == "corner" || s.Phase == "goal_kick" || s.Phase == "free_kick" {
		if (s.Phase == "throw_in" || s.Phase == "corner") && !s.SetPieceReady {
			if s.SetPieceSide == seat {
				return
			}
			movePlayer(s, p, input.MoveX, input.MoveY, input.Buttons&BtnSprint != 0)
			enforceSetPieceDistance(s, p)
			return
		}
		if s.SetPieceSide != seat {
			movePlayer(s, p, input.MoveX, input.MoveY, input.Buttons&BtnSprint != 0)
			enforceSetPieceDistance(s, p)
			return
		}
		if s.Phase == "throw_in" {
			if input.MoveX != 0 || input.MoveY != 0 {
				inY := input.MoveY
				if s.SetPieceY > 0 && inY > -200 {
					inY = -200
				} else if s.SetPieceY < 0 && inY < 200 {
					inY = 200
				}
				fx, fy := scaledVector(input.MoveX, inY, 1000)
				if fx != 0 || fy != 0 {
					p.FacingX = fx
					p.FacingY = fy
				}
			}
			if pressed&(BtnPass|BtnThrough|BtnLoft|BtnShoot) != 0 {
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				startKickAction(s, p, "throw_in", aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
		if s.Phase == "corner" {
			if input.MoveX != 0 || input.MoveY != 0 {
				fx, fy := scaledVector(input.MoveX, input.MoveY, 1000)
				if fx != 0 || fy != 0 {
					p.FacingX = fx
					p.FacingY = fy
				}
			}
			if pressed&(BtnPass|BtnThrough|BtnLoft|BtnShoot) != 0 {
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				kind := "loft"
				if pressed&BtnPass != 0 {
					kind = "pass"
				} else if pressed&BtnThrough != 0 {
					kind = "through"
				}
				startKickAction(s, p, kind, aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
		autoDur := scaledFrames(SetPieceAuto, s.Options.GameSpeed)
		grace := scaledFrames(15, s.Options.GameSpeed)
		if s.Phase != "kickoff" && s.Frame < s.PhaseUntil-autoDur+grace {
			movePlayer(s, p, 0, 0, false)
			return
		}
		if pressed&(BtnPass|BtnThrough|BtnLoft|BtnShoot) != 0 || (s.Phase != "free_kick" && (input.MoveX != 0 || input.MoveY != 0)) {
			s.Phase = "play"
			s.PhaseUntil = 0
		} else {
			if input.MoveX != 0 || input.MoveY != 0 {
				fx, fy := scaledVector(input.MoveX, input.MoveY, 1000)
				if fx != 0 || fy != 0 {
					p.FacingX = fx
					p.FacingY = fy
				}
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
	}

	if p.ActionTick > 0 {
		progressPlayerAction(s, p)
		return
	}

	if p.Role == "keeper" && s.Ball.Owner == p.ID {
		p.KeeperHold++
		if p.KeeperHold >= KeeperHoldLimit {
			p.KeeperHold = 0
			startKickAction(s, p, "loft", s.AttackDir[p.Side]*1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		aimX, aimY := input.MoveX, input.MoveY
		if aimX == 0 && aimY == 0 {
			aimX, aimY = s.AttackDir[p.Side]*1000, 0
		}
		if pressed&BtnPass != 0 {
			startKickAction(s, p, "pass", aimX, aimY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&BtnThrough != 0 {
			startKickAction(s, p, "through", aimX, aimY)
			progressPlayerAction(s, p)
			return
		}
		if pressed&(BtnLoft|BtnShoot) != 0 {
			startKickAction(s, p, "loft", aimX, aimY)
			progressPlayerAction(s, p)
			return
		}
		movePlayer(s, p, input.MoveX, input.MoveY, false)
		clampKeeperBox(s, p)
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
		return
	}
	if s.Phase == "free_kick" && p.Side != s.SetPieceSide {
		d2 := distSq(p.X, p.Y, s.SetPieceX, s.SetPieceY)
		minR := 9150
		if d2 < int64(minR)*int64(minR) {
			nx, ny := scaledVector(p.X-s.SetPieceX, p.Y-s.SetPieceY, 1000)
			if nx == 0 && ny == 0 {
				nx = -s.AttackDir[p.Side] * 1000
			}
			p.X = clampInt(s.SetPieceX+nx*minR/1000, -PitchHalfX+1500, PitchHalfX-1500)
			p.Y = clampInt(s.SetPieceY+ny*minR/1000, -PitchHalfY+1500, PitchHalfY-1500)
			p.VX = 0
			p.VY = 0
		}
	}
}

func progressPlayerAction(s *State, p *Player) {
	contactTick, recoveryTick := actionTiming(p.Action)
	if p.Action == "tackle" {
		if p.ActionTick <= 14 {
			lunge := 192 - p.ActionTick*9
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
		if p.ActionTick >= 3 && p.ActionTick <= 14 {
			attemptTackleHit(s, p)
		}
	} else if p.Action == "fallen" {
		p.VX = approachInt(p.VX, 0, 8)
		p.VY = approachInt(p.VY, 0, 8)
		p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
		p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
	} else if p.Action == "dive" {
		if p.ActionTick <= 16 {
			diveBase := 204
			switch s.Options.Difficulty {
			case "easy":
				diveBase = 148
			case "hard":
				diveBase = 242
			}
			diveSpeed := diveBase - p.ActionTick*7
			if diveSpeed < 20 {
				diveSpeed = 20
			}
			p.VX = approachInt(p.VX, 0, AccelStep)
			remY := p.DiveTargetY - p.Y
			if p.DiveDir != 0 && remY*p.DiveDir <= 0 {
				p.VY = approachInt(p.VY, 0, 48)
			} else if p.DiveDir != 0 && absInt(remY) < diveSpeed {
				p.VY = remY
			} else {
				p.VY = p.DiveDir * diveSpeed
			}
		} else {
			p.VX = approachInt(p.VX, 0, AccelStep)
			p.VY = approachInt(p.VY, 0, 22)
		}
		p.X = clampInt(p.X+p.VX, -PitchHalfX+300, PitchHalfX-300)
		p.Y = clampInt(p.Y+p.VY, -PenaltyBoxHalfY+400, PenaltyBoxHalfY-400)
		p.FacingX = s.AttackDir[p.Side] * 1000
		p.FacingY = 0
	} else if p.Action == "throw_in" {
		p.VX = 0
		p.VY = 0
		if p.ActionTick == contactTick {
			executeKick(s, p)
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
		p.DiveDir = 0
		p.DiveTargetY = 0
		p.AimX = 0
		p.AimY = 0
	}
}

func movePlayer(s *State, p *Player, moveX, moveY int, sprint bool) {
	hasBall := s.Ball.Owner == p.ID
	maxSpeed := OffBallSpeed
	sprintSpeed := OffBallSprint
	if p.Role == "keeper" && hasBall {
		maxSpeed = KeeperHoldSpeed
		sprintSpeed = KeeperHoldSpeed
		sprint = false
	} else if hasBall {
		maxSpeed = DribbleSpeed
		sprintSpeed = DribbleSprint
	}
	if p.ActionTick < 0 && p.Charge > 0 {
		maxSpeed = ChargeSpeed
		sprint = false
	}
	if p.Exhausted {
		maxSpeed = maxSpeed * 82 / 100
	}
	targetSpeed := maxSpeed
	moving := moveX != 0 || moveY != 0
	tryingSprint := sprint && moving
	if tryingSprint && !p.Exhausted && p.Stamina > 0 {
		if p.Stamina >= 120 {
			targetSpeed = sprintSpeed
		} else {
			targetSpeed = maxSpeed + (sprintSpeed-maxSpeed)*p.Stamina/120
		}
		p.Stamina = clampInt(p.Stamina-5, 0, MaxStamina)
		if p.Stamina == 0 {
			p.Exhausted = true
		}
	} else if !tryingSprint {
		recover := 1
		if !moving {
			recover = 3
		}
		p.Stamina = clampInt(p.Stamina+recover, 0, MaxStamina)
		if p.Exhausted && p.Stamina >= StaminaRecoverClear {
			p.Exhausted = false
		}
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
