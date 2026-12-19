package runtimebridge

import "github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"

const (
	yomiName uint16 = 0x100 + iota
	yomiVictory
	yomiStrike
	yomiHurt
	yomiDefeat
	yomiListen
	yomiCounter
	yomiRing
	yomiSeal
	yomiDetonate
	yomiEclipse
	yomiFall
	yomiWall
	yomiAbsorb
	yomiSweep
	yomiLight
)

func appendMatchSound(codes []uint16, world *engine.ChuWorldState, op engine.WorldSoundOperation) []uint16 {
	code := uint16(op.Request.Code)
	if world.Yomi.Slots != 0 {
		if op.Producer == "overlay" && code == 0x71 && world.YomiWon() {
			return append(codes, yomiName)
		}
		if op.ObjectID >= 0x8400 && op.ObjectID < 0x9400 && world.Yomi.Slots&(1<<((op.ObjectID-0x8400)/0x400)) != 0 {
			if code == 0x3a {
				return append(codes, yomiVictory)
			}
			if code < 0x73 {
				return codes
			}
		}
	}
	return append(codes, code)
}

func appendYomiSounds(codes []uint16, prior, current *engine.ChuWorldState) []uint16 {
	if current.Yomi.Slots == 0 || current.MatchComplete {
		return codes
	}
	for slot := 0; slot < 4; slot++ {
		bit := uint8(1 << slot)
		if current.Yomi.Slots&bit == 0 {
			continue
		}
		id := uint16(0x8400 + slot*0x400)
		before, after := prior.Objects[id], current.Objects[id]
		if after.Header.Behavior != 0x12668 || after.Header.Stage != 2 {
			continue
		}
		if after.Body.Health < 0 && before.Body.Health >= 0 {
			for i, code := range codes {
				if code == 0x39 {
					codes[i] = yomiDefeat
					break
				}
			}
			continue
		}
		if after.Body.Health >= 0 && after.Body.Health < before.Body.Health {
			codes = append(codes, yomiHurt)
		}
		if before.GuardMask == 0 && after.GuardMask != 0 && after.Body.ActionKind == 0 {
			codes = append(codes, yomiWall)
		}
		if current.Yomi.Charged&bit != 0 && prior.Yomi.Charged&bit == 0 {
			codes = append(codes, yomiAbsorb)
		}
		cast := current.Yomi.Casts[slot]
		action := after.Body.ActionKind
		if before.Body.ActionKind != action || before.Body.Pose != after.Body.Pose {
			switch action {
			case engine.YomiListen:
				codes = append(codes, yomiListen)
			case engine.YomiRing:
				cue := yomiRing
				if cast.Variant == 1 {
					cue = yomiLight
				}
				codes = append(codes, cue)
			case engine.YomiSeal:
				codes = append(codes, yomiSeal)
			case engine.YomiEclipse:
				codes = append(codes, yomiEclipse)
			case engine.YomiFall:
				if cast.Tick == 0 {
					codes = append(codes, yomiFall)
				}
			case engine.YomiSweep:
				codes = append(codes, yomiSweep)
			case 2, 3:
				if after.Body.Pose >= 0x80 && after.Body.Pose <= 0x95 {
					codes = append(codes, yomiStrike)
				}
			}
		}
		if action == engine.YomiListen && cast.Countered && !prior.Yomi.Casts[slot].Countered {
			codes = append(codes, yomiCounter)
		}
		if engine.IsYomiTechnique(action) && after.AttackValue != 0 && before.AttackValue == 0 {
			codes = append(codes, yomiDetonate)
		}
	}
	return codes
}
