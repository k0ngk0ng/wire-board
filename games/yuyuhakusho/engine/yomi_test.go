package engine

import "testing"

func TestYomiTechniqueBoundaries(t *testing.T) {
	for _, move := range []struct {
		request, action uint8
		cost            int16
	}{
		{1, 0x2e, 16}, {3, 0x2d, 8}, {4, 0x2f, 12}, {6, 0x31, 200},
	} {
		for _, health := range []int16{110, 111, 112} {
			for _, energy := range []int16{move.cost - 1, move.cost, move.cost + 1} {
				start := Fighter5AttackState{}
				start.Body.Request = move.request
				start.Body.Health = health
				start.Energy = energy
				start.Controls.Changed = ButtonA
				next, err := selectYomiAttack(start, ChuGroundSpecial)
				ok := energy >= move.cost && (move.request != 6 || health <= 111)
				if err != nil || ok && (next.Energy != energy-move.cost || next.Body.ActionKind != move.action || next.Body.Request != 0) || !ok && (next.Body.ActionKind != 0 || next.Energy != energy) {
					t.Fatal(move, health, energy, next.Energy, next.Body.ActionKind, err)
				}
				if move.request == 4 || move.request == 6 {
					start.ChildSize = 256
					if next, err := selectYomiAttack(start, ChuGroundSpecial); err != nil || next.Body.ActionKind != 0 || next.Energy != energy {
						t.Fatal("stacked projectiles", move, err)
					}
				}
			}
		}
	}
}

func TestYomiBarrierContacts(t *testing.T) {
	for _, tc := range []struct {
		name                          string
		demon, guard, ally, otherLane bool
		x                             int16
		hp, energy                    int16
	}{
		{"absorb", true, true, false, false, 19, 120, 223},
		{"edge", true, true, false, false, 20, 120, 223},
		{"miss", true, true, false, false, 21, 120, 210},
		{"no guard", true, false, false, false, 15, 100, 210},
		{"spirit", false, true, false, false, 15, 114, 210},
		{"ally", true, true, true, false, 15, 120, 210},
		{"other lane", true, true, false, true, 15, 120, 210},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := AttackContactActor{AttackFlags: 0x14, AttackValue: 20, Team: 1, TargetMask: 255, DemonShot: tc.demon}
			b := AttackContactActor{Health: 120, Team: 2, Yomi: true, AuxiliaryB8: 210 << 16, StunValue: 100}
			if tc.guard {
				b.GuardMask = 4
			}
			if tc.ally {
				b.Team = 1
			}
			if tc.otherLane {
				b.Ground = 1 << 16
			}
			start := AttackContactState{Actors: map[uint16]AttackContactActor{0x8500: a, 0x9000: b}, ArenaRight: 320}
			start.Attack.Offset, start.Hurt.Offset = 16, 16
			start.Attack.Records[0] = AnimationShapeRecord{Owner: 0x8500, Width: 10, X: tc.x}
			start.Hurt.Records[0] = AnimationShapeRecord{Owner: 0x9000, Width: 10}
			end, err := ResolveAttackContacts(start)
			got := end.Actors[0x9000]
			if err != nil || got.Health != tc.hp || int16(got.AuxiliaryB8>>16) != tc.energy || got.Absorbed != (tc.energy > 210) {
				t.Fatal(got, err)
			}
		})
	}
}
