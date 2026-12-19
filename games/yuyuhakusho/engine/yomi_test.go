package engine

import "testing"

func TestYomiTechniqueBoundaries(t *testing.T) {
	for _, move := range []struct {
		request, action uint8
		cost            int16
	}{
		{1, 0x50, 16}, {3, 0x51, 14}, {4, 0x52, 12}, {6, 0x53, 200},
	} {
		for _, health := range []int16{110, 111, 112} {
			for _, energy := range []int16{move.cost - 1, move.cost, move.cost + 1} {
				start := ChuAttackState{}
				start.Body.Request = move.request
				start.Body.Health = health
				start.Energy = energy
				start.Controls.Changed, start.Controls.Pressed = ButtonA, ButtonA
				next, err := selectYomiAttack(start, ChuGroundSpecial, &yomiContext{})
				ok := energy >= move.cost && (move.request != 6 || health <= 111)
				if err != nil || ok && (next.Energy != energy-move.cost || next.Body.ActionKind != move.action || next.Body.Request != 0) || !ok && (next.Body.ActionKind != 0 || next.Energy != energy) {
					t.Fatal(move, health, energy, next.Energy, next.Body.ActionKind, err)
				}
				if move.request == 4 || move.request == 6 {
					start.ChildSize = 256
					if next, err := selectYomiAttack(start, ChuGroundSpecial, &yomiContext{}); err != nil || next.Body.ActionKind != 0 || next.Energy != energy {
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

func TestYomiTechniqueTiming(t *testing.T) {
	for _, sample := range []struct {
		kind, variant uint8
		active        []uint8
		damage        int
	}{{0x50, 0, nil, 0}, {0x51, 0, []uint8{15, 16, 17}, 22}, {0x51, 1, []uint8{8, 9, 10}, 14}, {0x52, 0, []uint8{28}, 24}, {0x52, 1, []uint8{18}, 15}, {0x52, 2, []uint8{20}, 19}, {0x53, 0, []uint8{16, 27, 38, 51}, 66}, {0x55, 0, []uint8{9}, 17}} {
		n, total := 0, 0
		for tick := uint8(0); tick < 70; tick++ {
			cast := YomiCast{Tick: tick, Variant: sample.variant, X: 180, Y: 270}
			state := ChuTailState{ObjectID: 0x8400}
			state.Body.ActionKind = sample.kind
			state.Body.X, state.Body.Y = 120<<16, 320<<16
			submitYomiAttack(&state, cast)
			if state.Buffers[0].Offset == 0 {
				continue
			}
			if n >= len(sample.active) || sample.active[n] != tick || state.Buffers[0].Offset != 16 {
				t.Fatalf("move %x unexpected active frame %d", sample.kind, tick)
			}
			n++
			if sample.kind != 0x51 || n == 1 {
				total += int(state.AttackValue)
			}
			if sample.kind == 0x52 && state.Buffers[0].Records[0].X != 180 {
				t.Fatal("trap followed a moving target")
			}
		}
		if n != len(sample.active) || total != sample.damage {
			t.Fatal(sample.kind, n, total)
		}
	}
}

func TestYomiReversalRequiresContact(t *testing.T) {
	for _, distance := range []int16{19, 20, 21} {
		for _, melee := range []bool{true, false} {
			start := AttackContactState{Actors: map[uint16]AttackContactActor{}, ArenaRight: 320}
			id := uint16(0x8400)
			if !melee {
				id += 0x100
			}
			start.Actors[id] = AttackContactActor{AttackFlags: 0x14, AttackValue: 20, Team: 1, TargetMask: 255}
			start.Actors[0x9000] = AttackContactActor{Health: 120, Team: 2, Yomi: true, Listening: true, StunValue: 100}
			start.Attack.Offset, start.Hurt.Offset = 16, 16
			start.Attack.Records[0] = AnimationShapeRecord{Owner: id, Width: 10, X: distance}
			start.Hurt.Records[0] = AnimationShapeRecord{Owner: 0x9000, Width: 10}
			end, err := ResolveAttackContacts(start)
			b := end.Actors[0x9000]
			if err != nil || b.Countered != (distance <= 20 && melee) || b.Health != 120 && melee || !melee && distance <= 20 && b.Health != 100 {
				t.Fatal(distance, melee, b, err)
			}
		}
	}
}
