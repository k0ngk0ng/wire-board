package nineball

import (
	"math"
)

type ballState struct {
	Num   int  `json:"num"`
	X     int  `json:"x"`
	Y     int  `json:"y"`
	Alive bool `json:"alive"`
}

type simBall struct {
	ballState
	vx int
	vy int
}

type simResult struct {
	balls        []ballState
	firstContact int
	pocketed     []int
	scratch      bool
}

const (
	maxSteps          = 2400
	frictionNum       = 995
	frictionDen       = 1000
	stopSpeed         = 2
	cushionRestNum    = 75
	cushionRestDen    = 100
	ballRestNum       = 100
	ballRestDen       = 100
	maxSpeedPerPower  = 1100
	initialSpeedSteps = 100
)

const frameMillis = 16

type motionFrame [10][2]int

func frame(sim []simBall) motionFrame {
	var positions motionFrame
	for _, b := range sim {
		if b.Alive {
			positions[b.Num] = [2]int{b.X, b.Y}
		}
	}
	return positions
}

func simulate(balls []ballState, angleTenths int, power int) simResult {
	return runShot(balls, angleTenths, power, nil)
}

func runShot(balls []ballState, angleTenths int, power int, frames *[]motionFrame) simResult {
	sim := make([]simBall, len(balls))
	for i, b := range balls {
		sim[i] = simBall{ballState: b}
	}

	cueIndex := -1
	for i := range sim {
		if sim[i].Num == 0 {
			cueIndex = i
			break
		}
	}

	if cueIndex >= 0 {
		rad := float64(angleTenths) * math.Pi / 1800
		speed := float64(power) * maxSpeedPerPower / initialSpeedSteps
		sim[cueIndex].vx = int(math.Round(speed * math.Cos(rad)))
		sim[cueIndex].vy = int(math.Round(speed * math.Sin(rad)))
	}

	res := simResult{firstContact: 0}
	var contactedCue bool
	if frames != nil {
		*frames = append(*frames, frame(sim))
	}

	for step := 0; step < maxSteps; step++ {
		anyMoving := false
		for i := range sim {
			if !sim[i].Alive {
				continue
			}
			sim[i].X += sim[i].vx
			sim[i].Y += sim[i].vy

			if sim[i].X < tableL+ballR {
				sim[i].X = tableL + ballR
				sim[i].vx = -sim[i].vx * cushionRestNum / cushionRestDen
			} else if sim[i].X > tableR-ballR {
				sim[i].X = tableR - ballR
				sim[i].vx = -sim[i].vx * cushionRestNum / cushionRestDen
			}
			if sim[i].Y < tableT+ballR {
				sim[i].Y = tableT + ballR
				sim[i].vy = -sim[i].vy * cushionRestNum / cushionRestDen
			} else if sim[i].Y > tableB-ballR {
				sim[i].Y = tableB - ballR
				sim[i].vy = -sim[i].vy * cushionRestNum / cushionRestDen
			}

			if pocketed := pocketIndex(sim[i].X, sim[i].Y); pocketed >= 0 {
				sim[i].Alive = false
				if sim[i].Num == 0 {
					res.scratch = true
				} else {
					res.pocketed = append(res.pocketed, sim[i].Num)
				}
				continue
			}
		}

		for i := 0; i < len(sim); i++ {
			if !sim[i].Alive {
				continue
			}
			for j := i + 1; j < len(sim); j++ {
				if !sim[j].Alive {
					continue
				}
				resolveCollision(&sim[i], &sim[j], &contactedCue, &res)
			}
		}

		for i := range sim {
			if !sim[i].Alive {
				continue
			}
			sim[i].vx = sim[i].vx * frictionNum / frictionDen
			sim[i].vy = sim[i].vy * frictionNum / frictionDen
			if absInt(sim[i].vx) < stopSpeed {
				sim[i].vx = 0
			}
			if absInt(sim[i].vy) < stopSpeed {
				sim[i].vy = 0
			}
			if sim[i].vx != 0 || sim[i].vy != 0 {
				anyMoving = true
			}
		}
		if frames != nil && (step%4 == 3 || !anyMoving) {
			*frames = append(*frames, frame(sim))
		}
		if !anyMoving {
			break
		}
	}

	res.balls = make([]ballState, len(sim))
	for i, b := range sim {
		res.balls[i] = b.ballState
	}
	return res
}

func pocketIndex(x, y int) int {
	for i, p := range pockets {
		dx := x - p.x
		dy := y - p.y
		capture := p.radius
		if dx*dx+dy*dy <= capture*capture {
			return i
		}
	}
	return -1
}

func resolveCollision(a, b *simBall, contactedCue *bool, res *simResult) {
	dx := b.X - a.X
	dy := b.Y - a.Y
	minDist := 2 * ballR
	dist2 := dx*dx + dy*dy
	if dist2 >= minDist*minDist || dist2 == 0 {
		return
	}
	dist := math.Sqrt(float64(dist2))
	nx := float64(dx) / dist
	ny := float64(dy) / dist

	p1 := float64(a.vx)*nx + float64(a.vy)*ny
	p2 := float64(b.vx)*nx + float64(b.vy)*ny
	if (a.vx-b.vx)*dx+(a.vy-b.vy)*dy <= 0 {
		return
	}

	overlap := minDist - int(dist)
	a.X -= int(math.Round(nx * float64(overlap) / 2))
	a.Y -= int(math.Round(ny * float64(overlap) / 2))
	b.X += int(math.Round(nx * float64(overlap) / 2))
	b.Y += int(math.Round(ny * float64(overlap) / 2))

	e := float64(ballRestNum) / float64(ballRestDen)
	p1n := p1 - (1+e)/2*(p1-p2)
	p2n := p2 + (1+e)/2*(p1-p2)

	a.vx = int(math.Round(float64(a.vx) + (p1n-p1)*nx))
	a.vy = int(math.Round(float64(a.vy) + (p1n-p1)*ny))
	b.vx = int(math.Round(float64(b.vx) + (p2n-p2)*nx))
	b.vy = int(math.Round(float64(b.vy) + (p2n-p2)*ny))

	if !*contactedCue && (a.Num == 0 || b.Num == 0) {
		*contactedCue = true
		if a.Num == 0 {
			res.firstContact = b.Num
		} else {
			res.firstContact = a.Num
		}
	}
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
