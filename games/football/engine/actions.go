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
	case "header":
		return 4, HeaderTicks
	default:
		return 0, 0
	}
}

func switchPlayer(s *State, side int, allowSame bool, aimX, aimY int) {
	_ = aimX
	_ = aimY
	type cand struct {
		id int
		d2 int64
	}
	all := make([]cand, 0, 10)
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side != side || p.Role == "keeper" || p.SentOff {
			continue
		}
		all = append(all, cand{id: i, d2: distSq(p.X, p.Y, s.Ball.X, s.Ball.Y)})
	}
	if len(all) == 0 {
		return
	}
	for i := 0; i < len(all); i++ {
		for j := i + 1; j < len(all); j++ {
			if all[j].d2 < all[i].d2 || (all[j].d2 == all[i].d2 && all[j].id < all[i].id) {
				all[i], all[j] = all[j], all[i]
			}
		}
	}
	if allowSame {
		s.Controlled[side] = all[0].id
		return
	}
	radiusSq := int64(SwitchBallRadius) * int64(SwitchBallRadius)
	inRadius := make([]cand, 0, 5)
	for _, c := range all {
		if c.d2 <= radiusSq && len(inRadius) < 5 {
			inRadius = append(inRadius, c)
		}
	}
	if len(inRadius) < 2 {
		limit := min(2, len(all))
		inRadius = all[:limit]
	}
	current := s.Controlled[side]
	curIdx := -1
	for idx, c := range inRadius {
		if c.id == current {
			curIdx = idx
			break
		}
	}
	withinCycle := s.Frame <= s.SwitchCycleUntil[side]
	nextID := inRadius[0].id
	if !withinCycle {
		if curIdx == 0 && len(inRadius) > 1 {
			nextID = inRadius[1].id
		} else {
			nextID = inRadius[0].id
		}
	} else {
		if curIdx >= 0 {
			nextID = inRadius[(curIdx+1)%len(inRadius)].id
		} else {
			nextID = inRadius[0].id
		}
	}
	s.Controlled[side] = nextID
	s.SwitchCycleUntil[side] = s.Frame + scaledFrames(SwitchCycleFrames, s.Options.GameSpeed)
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
		if isPlayerOffsidePos(s, mate, passer.Side) {
			score -= 650000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	return best
}

func findLoftTarget(s *State, passer *Player, aimX, aimY, charge int) *Player {
	dirX, dirY := scaledVector(aimX, aimY, 1000)
	if dirX == 0 && dirY == 0 {
		dirX, dirY = passer.FacingX, passer.FacingY
	}
	c := clampInt(charge, 1, MaxCharge)
	desiredDist := int64(10000 + c*900)
	if passer.Role == "keeper" && c >= 26 {
		desiredDist = int64(28000 + c*700)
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
		if dist < 2400 || dist > 78000 {
			continue
		}
		nx, ny := scaledVector(dx, dy, 1000)
		dot := int64(nx)*int64(dirX) + int64(ny)*int64(dirY)
		if dot < 220000 {
			continue
		}
		distErr := dist - desiredDist
		if distErr < 0 {
			distErr = -distErr
		}
		score := dot*3 - distErr*12
		if passer.Role == "keeper" && c >= 30 && dist >= 32000 && dist <= 66000 {
			score += 260000
			if mate.Role == "forward" || mate.Role == "winger" || mate.Role == "midfielder" {
				score += 180000
			}
		} else if dist >= 10000 && dist <= 56000 {
			score += 90000
		}
		if mate.Role == "keeper" {
			score -= 800000
		}
		if isPlayerOffsidePos(s, mate, passer.Side) {
			score -= 900000
		}
		if score > bestScore {
			bestScore = score
			best = mate
		}
	}
	return best
}

func loftBallistics(dist, charge int, isKeeper bool) (int, int) {
	c := clampInt(charge, 1, MaxCharge)
	baseTicks := 28 + c/2
	flightTicks := clampInt(baseTicks+dist/1750, 32, 68)
	if isKeeper && (dist >= 34000 || c >= 30) {
		flightTicks = clampInt(38+dist/1800, 44, 68)
	}
	low, high := 220, 1380
	for low < high {
		mid := (low + high) / 2
		simDist := 0
		simV := mid
		for range flightTicks {
			simDist += simV
			simV = simV * 997 / 1000
		}
		if simDist < dist {
			low = mid + 1
		} else {
			high = mid
		}
	}
	speed := clampInt(low, 220, 1380)
	vz := (420 - BallRadius + Gravity*flightTicks*(flightTicks-1)/2) / flightTicks
	return speed, clampInt(vz, 250, 640)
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
		if isPlayerOffsidePos(s, mate, passer.Side) {
			score -= 900000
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
	if s.Ball.Z > 1250 {
		return false
	}
	return distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(1100)*int64(1100)
}

func canHeaderBall(s *State, p *Player) bool {
	if s.Phase != "play" || s.Ball.Owner != -1 || p.SentOff || p.Role == "keeper" || p.Action == "fallen" || p.Action == "dive" {
		return false
	}
	if s.Ball.ControlLockPlayer == p.ID && s.Frame < s.Ball.ControlLockUntil {
		return false
	}
	if s.Ball.Z < 1150 || s.Ball.Z > 2750 {
		return false
	}
	if distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(1500)*int64(1500) {
		return true
	}
	fx := s.Ball.X + s.Ball.VX*3
	fy := s.Ball.Y + s.Ball.VY*3
	return distSq(p.X, p.Y, fx, fy) <= int64(1300)*int64(1300)
}

func startHeaderAction(s *State, p *Player, intent, aimX, aimY int) {
	p.Action = "header"
	p.ActionTick = 1
	p.Charge = intent
	p.AimX = aimX
	p.AimY = aimY
	if aimX != 0 || aimY != 0 {
		fx, fy := scaledVector(aimX, aimY, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
	} else {
		fx, fy := scaledVector(s.Ball.X-p.X, s.Ball.Y-p.Y, 1000)
		if fx != 0 || fy != 0 {
			p.FacingX = fx
			p.FacingY = fy
		}
	}
}

func recordOffsideSnapshot(s *State, passer *Player, allowOffside bool) {
	s.OffsideMask = 0
	s.OffsideSide = passer.Side
	if !allowOffside {
		return
	}
	thresh := offsideThresholdForSide(s, passer.Side)
	dir := s.AttackDir[passer.Side]
	var mask uint32
	for i := range s.Players {
		mate := &s.Players[i]
		if mate.Side != passer.Side || mate.ID == passer.ID || mate.Role == "keeper" || mate.SentOff {
			continue
		}
		if mate.X*dir > thresh+250 {
			mask |= 1 << uint(mate.ID)
		}
	}
	s.OffsideMask = mask
}

func executeHeader(s *State, p *Player, intent int) {
	if s.Ball.Owner != -1 {
		return
	}
	if s.OffsideMask != 0 && p.Side == s.OffsideSide && (s.OffsideMask&(1<<uint(p.ID))) != 0 {
		triggerOffside(s, p)
		return
	}
	dir := s.AttackDir[p.Side]
	goalX := dir * PitchHalfX
	ownGoalX := -dir * PitchHalfX
	xToOppGoal := (goalX - p.X) * dir
	xToOwnGoal := (p.X - ownGoalX) * dir
	aimX, aimY := p.AimX, p.AimY
	if aimX == 0 && aimY == 0 {
		aimX, aimY = p.FacingX, p.FacingY
	}
	clearBallPass(&s.Ball)
	var vx, vy, vz int
	if intent == 3 || (intent == 0 && xToOppGoal <= 18500 && absInt(p.Y) <= 16000) {
		rawAimY := clampInt(aimY, -1000, 1000)
		if rawAimY == 0 {
			rawAimY = 760
			if p.Y > 0 {
				rawAimY = -760
			}
		}
		targetY := clampInt(rawAimY*(GoalHalfY-420)/1000, -GoalHalfY+420, GoalHalfY-420)
		dx := goalX - p.X
		if dx*dir < 1000 {
			dx = dir * 1000
		}
		dy := targetY - p.Y
		dirX, dirY := scaledVector(dx, dy, 1000)
		speed := clampInt(780+p.Stamina/6, 780, 960)
		vx = dirX * speed / 1000
		vy = dirY * speed / 1000
		vz = 25
		if xToOppGoal > 12000 {
			vz = 85
		}
		p.FacingX = dirX
		p.FacingY = dirY
		s.Stats[p.Side].Shots++
		if dx*dirX > 0 && dirX != 0 {
			projY := p.Y + int(int64(dx)*int64(dirY)/int64(dirX))
			if absInt(projY) < GoalHalfY {
				s.Stats[p.Side].ShotsOnTarget++
			}
		}
		s.LastShotFrame = s.Frame
	} else if intent == 2 || (intent == 0 && xToOwnGoal <= 20000) {
		clearY := 450
		if p.Y < 0 {
			clearY = -450
		}
		if aimX != 0 || aimY != 0 {
			clearY = clampInt(aimY, -700, 700)
		}
		dirX, dirY := scaledVector(dir*1000, clearY, 1000)
		vx = dirX * 660 / 1000
		vy = dirY * 660 / 1000
		vz = 265
		p.FacingX = dirX
		p.FacingY = dirY
	} else {
		receiver := findPassTarget(s, p, aimX, aimY)
		if receiver != nil {
			tx := receiver.X + receiver.VX*4
			ty := receiver.Y + receiver.VY*4
			dx := tx - p.X
			dy := ty - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY := scaledVector(dx, dy, 1000)
			speed := clampInt(360+dist/65, 390, 620)
			vx = dirX * speed / 1000
			vy = dirY * speed / 1000
			vz = clampInt(75+dist/260, 80, 165)
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = tx
			s.Ball.PassTargetY = ty
			s.Ball.PassKind = "pass"
			s.Ball.PassFrom = p.ID
			p.FacingX = dirX
			p.FacingY = dirY
		} else {
			dirX, dirY := scaledVector(aimX, aimY, 1000)
			if dirX == 0 && dirY == 0 {
				dirX, dirY = dir*1000, 0
			}
			vx = dirX * 520 / 1000
			vy = dirY * 520 / 1000
			vz = 150
			p.FacingX = dirX
			p.FacingY = dirY
		}
		s.Stats[p.Side].Passes++
	}
	s.Ball.Owner = -1
	s.Ball.LastTouch = p.ID
	s.Ball.LastTouchSide = p.Side
	s.LastTouchKind = "header"
	s.Ball.ControlLockPlayer = p.ID
	s.Ball.ControlLockUntil = s.Frame + 14
	s.Ball.VX = vx
	s.Ball.VY = vy
	s.Ball.VZ = vz
	if s.Ball.Z < 1700 {
		s.Ball.Z = 1750
	}
	recordOffsideSnapshot(s, p, true)
	if s.Ball.PassTarget < 0 {
		s.Controlled[p.Side] = p.ID
	}
	emitEvent(s, "header", p.ID, p.Side, s.Ball.X, s.Ball.Y)
}

func startKickAction(s *State, p *Player, kind string, aimX, aimY int) {
	p.Action = kind
	p.ActionTick = 1
	p.AimX = aimX
	p.AimY = aimY
	if kind == "shot" {
		goalX := s.AttackDir[p.Side] * PitchHalfX
		targetY := clampInt(clampInt(aimY, -1000, 1000)*(GoalHalfY-340)/1000, -GoalHalfY+340, GoalHalfY-340)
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
	wasNoOffside := s.NoOffsideKick
	wasKickoff := s.KickoffLaunch
	wasFreeKickShot := s.FreeKickShot
	s.NoOffsideKick = false
	s.KickoffLaunch = false
	s.FreeKickShot = false
	clearBallPass(&s.Ball)
	switch p.Action {
	case "pass":
		var receiver *Player
		if wasKickoff {
			receiver = findPassTarget(s, p, aimX, aimY)
			if receiver != nil && receiver.X*s.AttackDir[p.Side] > 0 {
				receiver = nil
			}
			if receiver == nil && s.KickoffPartner >= 0 && s.KickoffPartner < len(s.Players) && s.KickoffPartner != p.ID && !s.Players[s.KickoffPartner].SentOff {
				receiver = &s.Players[s.KickoffPartner]
			}
		} else {
			receiver = findPassTarget(s, p, aimX, aimY)
		}
		if receiver != nil {
			tx := receiver.X + receiver.VX*4
			ty := receiver.Y + receiver.VY*4
			dx := tx - p.X
			dy := ty - p.Y
			dist := int(isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy)))
			dirX, dirY = scaledVector(dx, dy, 1000)
			speed = clampInt(470+dist/60, 540, 780)
			if wasKickoff {
				speed = clampInt(380+dist/30, 420, 560)
			}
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
		charge := clampInt(p.Charge, 1, MaxCharge)
		receiver := findLoftTarget(s, p, aimX, aimY, charge)
		if receiver != nil {
			rawDist := int(isqrt(distSq(p.X, p.Y, receiver.X, receiver.Y)))
			estTicks := clampInt(28+charge/2+rawDist/1750, 32, 68)
			if p.Role == "keeper" && (rawDist >= 34000 || charge >= 30) {
				estTicks = clampInt(38+rawDist/1800, 44, 68)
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
			speed, vz = loftBallistics(dist, charge, p.Role == "keeper")
			s.Ball.PassTarget = receiver.ID
			s.Ball.PassTargetX = tx
			s.Ball.PassTargetY = ty
			s.Ball.PassKind = "loft"
			s.Ball.PassFrom = p.ID
		} else if p.Role == "keeper" {
			dirX, dirY = scaledVector(s.AttackDir[p.Side]*1000, clampInt(aimY, -600, 600), 1000)
			speed = clampInt(620+charge*10, 660, 1140)
			vz = clampInt(320+charge*6, 340, 620)
		} else {
			speed = clampInt(380+charge*13, 420, 1080)
			vz = clampInt(245+charge*7, 260, 620)
		}
		s.Stats[p.Side].Passes++
	case "throw_in":
		wasNoOffside = true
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
		targetY := clampInt(rawAimY*(GoalHalfY-340)/1000, -GoalHalfY+340, GoalHalfY-340)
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
		if dist <= 18000 {
			speed = clampInt(840+charge*13, 840, 1420)
		} else if dist <= 34000 {
			speed = clampInt(800+charge*13, 800, 1400)
		} else {
			speed = clampInt(740+charge*12, 740, 1340)
			if dist > 40000 {
				speed -= clampInt((dist-40000)/160, 0, 160)
			}
			speed = clampInt(speed, 740, 1340)
		}
		if wasFreeKickShot && dist <= 34000 {
			speed = clampInt(speed-90, 740, 1180)
		}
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
		targetZ := clampInt(360+charge*26+extraZ, 300, 3400)
		if dist <= 34000 && charge <= 46 {
			targetZ = clampInt(targetZ, 320, 2180)
		}
		if wasFreeKickShot && charge >= 22 && dist <= 34000 {
			targetZ = clampInt(1450+charge*16, 1500, 2180)
		}
		vzNeeded := (targetZ - BallRadius + Gravity*tGoal*(tGoal-1)/2) / max(tGoal, 1)
		maxVz := 180 + charge*9
		vz = clampInt(vzNeeded, 45, maxVz)
		s.LastShotFrame = s.Frame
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
	s.LastTouchKind = p.Action
	s.Ball.ControlLockPlayer = p.ID
	lockTicks := int64(PassLockTicks)
	if wasKickoff {
		lockTicks = 24
	}
	s.Ball.ControlLockUntil = s.Frame + lockTicks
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
	recordOffsideSnapshot(s, p, !wasNoOffside)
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
		if sentOffCount(s, tackler.Side) >= FiveRedCardsLimit {
			s.ForfeitSide = tackler.Side + 1
		}
		emitEvent(s, "red_card", tackler.ID, tackler.Side, victim.X, victim.Y)
	}

	s.OffsideMask = 0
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

func triggerOffside(s *State, offender *Player) {
	s.OffsideMask = 0
	clearBallPass(&s.Ball)
	s.Ball.Owner = -1
	s.Ball.VX = s.Ball.VX / 3
	s.Ball.VY = s.Ball.VY / 3
	s.Phase = "offside"
	s.PhaseUntil = s.Frame + scaledFrames(FoulPauseFrames, s.Options.GameSpeed)
	s.FoulSpotX = clampInt(offender.X, -PitchHalfX+2500, PitchHalfX-2500)
	s.FoulSpotY = clampInt(offender.Y, -PitchHalfY+2500, PitchHalfY-2500)
	s.FoulSide = 1 - offender.Side
	s.FoulActor = offender.ID
	s.FoulCard = ""
	s.FoulIsPenalty = false
	s.Referee.Action = "whistle"
	s.Referee.Card = ""
	emitEvent(s, "offside", offender.ID, 1-offender.Side, offender.X, offender.Y)
}

func triggerBackpassViolation(s *State, keeper *Player) {
	s.OffsideMask = 0
	clearBallPass(&s.Ball)
	s.Ball.Owner = -1
	s.Ball.VX = 0
	s.Ball.VY = 0
	s.Ball.VZ = 0
	keeper.KeeperHold = 0
	keeper.DiveDir = 0
	keeper.Action = "idle"
	keeper.ActionTick = 0
	dir := s.AttackDir[keeper.Side]
	ownGoalX := -dir * PitchHalfX
	distFromGoal := clampInt((keeper.X-ownGoalX)*dir, 6000, PenaltyBoxDepth)
	spotX := ownGoalX + dir*distFromGoal
	spotY := clampInt(keeper.Y, -PenaltyBoxHalfY+1500, PenaltyBoxHalfY-1500)
	s.Phase = "backpass"
	s.PhaseUntil = s.Frame + scaledFrames(FoulPauseFrames, s.Options.GameSpeed)
	s.FoulSpotX = clampInt(spotX, -PitchHalfX+2500, PitchHalfX-2500)
	s.FoulSpotY = clampInt(spotY, -PitchHalfY+2500, PitchHalfY-2500)
	s.FoulSide = 1 - keeper.Side
	s.FoulActor = keeper.ID
	s.FoulCard = ""
	s.FoulIsPenalty = false
	s.Referee.Action = "whistle"
	s.Referee.Card = ""
	emitEvent(s, "backpass", keeper.ID, 1-keeper.Side, s.FoulSpotX, s.FoulSpotY)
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
		tdx, tdy := scaledVector(tackler.X-victim.X, tackler.Y-victim.Y, 1000)
		inFrontDot := (tdx*victim.FacingX + tdy*victim.FacingY) / 1000
		fromBehind := (behindDot >= 550 && lungeIntoBack) || (inFrontDot < -120 && lungeIntoBack)
		dVictim := int(isqrt(distSq(tackler.X, tackler.Y, victim.X, victim.Y)))
		dBall := int(isqrt(distSq(tackler.X, tackler.Y, s.Ball.X, s.Ball.Y)))
		offBall := s.Ball.Owner != victim.ID && distSq(victim.X, victim.Y, s.Ball.X, s.Ball.Y) > int64(1700)*int64(1700)
		manBeforeBall := s.Ball.Owner == victim.ID && dVictim+180 < dBall && (behindDot >= 150 || inFrontDot < 150)
		if offBall || fromBehind || manBeforeBall {
			triggerFoul(s, tackler, victim, fromBehind, offBall)
			return
		}
		knockPlayerDown(victim, tackler.FacingX, tackler.FacingY)
		s.Ball.Owner = -1
		s.Ball.LastTouch = tackler.ID
		s.Ball.LastTouchSide = tackler.Side
		s.LastTouchKind = "tackle"
		s.OffsideMask = 0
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
		s.LastTouchKind = "tackle"
		s.OffsideMask = 0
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
	tdx, tdy := scaledVector(defender.X-victim.X, defender.Y-victim.Y, 1000)
	inFrontDot := (tdx*victim.FacingX + tdy*victim.FacingY) / 1000
	if inFrontDot < 50 {
		return
	}
	dBallSq := distSq(defender.X, defender.Y, s.Ball.X, s.Ball.Y)
	if dBallSq > int64(700)*int64(700) {
		return
	}
	dVictim := isqrt(distSq(defender.X, defender.Y, victim.X, victim.Y))
	dBall := isqrt(dBallSq)
	if dBall > dVictim+120 {
		return
	}
	bdx, bdy := scaledVector(s.Ball.X-defender.X, s.Ball.Y-defender.Y, 1000)
	if bdx != 0 || bdy != 0 {
		faceBallDot := (bdx*defender.FacingX + bdy*defender.FacingY) / 1000
		if faceBallDot < 150 {
			return
		}
	}
	victim.Charge = 0
	if victim.ActionTick < 0 {
		victim.Action = "idle"
		victim.ActionTick = 0
	}
	s.Ball.Owner = defender.ID
	s.Ball.LastTouch = defender.ID
	s.Ball.LastTouchSide = defender.Side
	s.LastTouchKind = "tackle"
	s.OffsideMask = 0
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
				s.NoOffsideKick = true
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
			if p.ActionTick < 0 && p.Action == "loft" {
				if pressed&BtnPass != 0 {
					p.Charge = 0
					p.Action = "idle"
					p.ActionTick = 0
					return
				}
				if input.Buttons&BtnLoft != 0 {
					if p.Charge < MaxCharge {
						p.Charge++
					}
					return
				}
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				s.NoOffsideKick = true
				startKickAction(s, p, "loft", aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			if pressed&BtnLoft != 0 {
				p.Action = "loft"
				p.ActionTick = -1
				p.Charge = 1
				return
			}
			if pressed&(BtnPass|BtnThrough|BtnShoot) != 0 {
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				s.NoOffsideKick = true
				kind := "loft"
				if pressed&BtnPass != 0 {
					kind = "pass"
				} else if pressed&BtnThrough != 0 {
					kind = "through"
				} else {
					p.Charge = 28
				}
				startKickAction(s, p, kind, aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
		if s.Phase == "kickoff" {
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
				s.NoOffsideKick = true
				s.KickoffLaunch = true
				startKickAction(s, p, "pass", aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
		autoDur := scaledFrames(SetPieceAuto, s.Options.GameSpeed)
		grace := scaledFrames(15, s.Options.GameSpeed)
		if s.Frame < s.PhaseUntil-autoDur+grace {
			movePlayer(s, p, 0, 0, false)
			return
		}
		if input.MoveX != 0 || input.MoveY != 0 {
			fx, fy := scaledVector(input.MoveX, input.MoveY, 1000)
			if fx != 0 || fy != 0 {
				p.FacingX = fx
				p.FacingY = fy
			}
		}
		if s.Phase == "goal_kick" {
			if p.ActionTick < 0 && p.Action == "loft" {
				if pressed&BtnPass != 0 {
					p.Charge = 0
					p.Action = "idle"
					p.ActionTick = 0
					return
				}
				if input.Buttons&(BtnLoft|BtnShoot) != 0 {
					if p.Charge < MaxCharge {
						p.Charge++
					}
					return
				}
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				s.NoOffsideKick = true
				startKickAction(s, p, "loft", aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			if pressed&(BtnLoft|BtnShoot) != 0 {
				p.Action = "loft"
				p.ActionTick = -1
				p.Charge = 1
				return
			}
			if pressed&(BtnPass|BtnThrough) != 0 {
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				s.NoOffsideKick = true
				kind := "pass"
				if pressed&BtnThrough != 0 {
					kind = "through"
				}
				startKickAction(s, p, kind, aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
		if s.Phase == "free_kick" {
			if p.ActionTick < 0 && (p.Action == "shot" || p.Action == "loft") {
				if pressed&BtnPass != 0 {
					p.Charge = 0
					p.Action = "idle"
					p.ActionTick = 0
					return
				}
				holdBtn := BtnShoot
				if p.Action == "loft" {
					holdBtn = BtnLoft
				}
				if input.Buttons&holdBtn != 0 {
					if p.Charge < MaxCharge {
						p.Charge++
					}
					return
				}
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				kind := p.Action
				s.Phase = "play"
				s.PhaseUntil = 0
				s.WallPlayers = nil
				if kind == "shot" {
					s.FreeKickShot = true
					aimX = s.AttackDir[seat] * 1000
					aimY = input.MoveY
				}
				startKickAction(s, p, kind, aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			if pressed&BtnShoot != 0 {
				p.Action = "shot"
				p.ActionTick = -1
				p.Charge = 1
				return
			}
			if pressed&BtnLoft != 0 {
				p.Action = "loft"
				p.ActionTick = -1
				p.Charge = 1
				return
			}
			if pressed&(BtnPass|BtnThrough) != 0 {
				aimX, aimY := input.MoveX, input.MoveY
				if aimX == 0 && aimY == 0 {
					aimX, aimY = p.FacingX, p.FacingY
				}
				s.Phase = "play"
				s.PhaseUntil = 0
				s.WallPlayers = nil
				kind := "pass"
				if pressed&BtnThrough != 0 {
					kind = "through"
				}
				startKickAction(s, p, kind, aimX, aimY)
				progressPlayerAction(s, p)
				return
			}
			movePlayer(s, p, 0, 0, false)
			return
		}
	}

	if p.ActionTick > 0 {
		progressPlayerAction(s, p)
		return
	}

	if p.Role == "keeper" && s.Ball.Owner == p.ID && p.KeeperHold > 0 {
		p.KeeperHold++
		if p.KeeperHold >= KeeperHoldLimit {
			p.KeeperHold = 0
			p.Charge = 44
			startKickAction(s, p, "loft", s.AttackDir[p.Side]*1000, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
		if p.ActionTick < 0 && p.Action == "loft" {
			if pressed&BtnPass != 0 {
				p.Charge = 0
				p.Action = "idle"
				p.ActionTick = 0
				movePlayer(s, p, input.MoveX, input.MoveY, false)
				clampKeeperBox(s, p)
				return
			}
			if input.Buttons&(BtnLoft|BtnShoot) != 0 {
				if p.Charge < MaxCharge {
					p.Charge++
				}
				movePlayer(s, p, input.MoveX, input.MoveY, false)
				clampKeeperBox(s, p)
				return
			}
			aimX, aimY := input.MoveX, input.MoveY
			if aimX == 0 && aimY == 0 {
				aimX, aimY = s.AttackDir[p.Side]*1000, 0
			}
			startKickAction(s, p, "loft", aimX, aimY)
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
			p.Action = "loft"
			p.ActionTick = -1
			p.Charge = 1
			movePlayer(s, p, input.MoveX, input.MoveY, false)
			clampKeeperBox(s, p)
			return
		}
		movePlayer(s, p, input.MoveX, input.MoveY, false)
		clampKeeperBox(s, p)
		return
	}

	if p.ActionTick < 0 && (p.Action == "shot" || p.Action == "loft") {
		if pressed&BtnPass != 0 {
			p.Charge = 0
			p.Action = "idle"
			p.ActionTick = 0
			movePlayer(s, p, input.MoveX, input.MoveY, input.Buttons&BtnSprint != 0)
			return
		}
		holdBtn := BtnShoot
		if p.Action == "loft" {
			holdBtn = BtnLoft
		}
		if input.Buttons&holdBtn != 0 {
			if p.Charge < MaxCharge {
				p.Charge++
			}
			movePlayer(s, p, input.MoveX, input.MoveY, false)
			return
		}
		if released&holdBtn != 0 || input.Buttons&holdBtn == 0 {
			startKickAction(s, p, p.Action, input.MoveX, input.MoveY)
			progressPlayerAction(s, p)
			return
		}
	}

	moveX, moveY := input.MoveX, input.MoveY
	if canHeaderBall(s, p) && pressed&(BtnShoot|BtnPass|BtnThrough|BtnLoft) != 0 {
		intent := 1
		if pressed&BtnShoot != 0 {
			intent = 3
		} else if pressed&BtnLoft != 0 {
			intent = 2
		}
		startHeaderAction(s, p, intent, moveX, moveY)
		progressPlayerAction(s, p)
		return
	}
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
			p.Action = "loft"
			p.ActionTick = -1
			p.Charge = 1
			movePlayer(s, p, moveX, moveY, false)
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
		if isWallPlayer(s, p.ID) {
			return
		}
		goalX := s.AttackDir[s.SetPieceSide] * PitchHalfX
		distToGoal := int(isqrt(distSq(s.SetPieceX, s.SetPieceY, goalX, 0)))
		minR := 9150
		if distToGoal < 10500 {
			minR = max(2200, distToGoal-1100)
		}
		d2 := distSq(p.X, p.Y, s.SetPieceX, s.SetPieceY)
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
	} else if p.Action == "header" {
		p.VX = approachInt(p.VX, 0, 10)
		p.VY = approachInt(p.VY, 0, 10)
		p.X = clampInt(p.X+p.VX, -PitchHalfX, PitchHalfX)
		p.Y = clampInt(p.Y+p.VY, -PitchHalfY, PitchHalfY)
		if p.Charge > 0 && p.ActionTick >= 2 && p.ActionTick <= 10 && s.Phase == "play" && s.Ball.Owner == -1 {
			if s.Ball.Z >= 1100 && s.Ball.Z <= 2650 && distSq(p.X, p.Y, s.Ball.X, s.Ball.Y) <= int64(1200)*int64(1200) {
				intent := p.Charge
				p.Charge = 0
				executeHeader(s, p, intent)
			}
		}
	} else if p.Action == "dive" {
		if p.ActionTick <= 16 {
			diveBase := 178
			switch s.Options.Difficulty {
			case "easy":
				diveBase = 132
			case "hard":
				diveBase = 205
			}
			diveSpeed := diveBase - p.ActionTick*6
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
	if p.Role == "keeper" && hasBall && p.KeeperHold > 0 {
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
		p.Stamina = clampInt(p.Stamina-StaminaDrainSprint, 0, MaxStamina)
		if p.Stamina == 0 {
			p.Exhausted = true
		}
	} else if !tryingSprint {
		recover := StaminaRecoverJog
		if !moving {
			recover = StaminaRecoverIdle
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
