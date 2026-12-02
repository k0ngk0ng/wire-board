package engine

import "testing"

func TestTaggingMP5StickingAndRecoveryE2E(t *testing.T) {
	s := objectiveFixture("bomb")
	s.BuyEndsAt = 9000
	s.World.BuyZones = []Bounds{{Min: Vec3{-1000 * Unit, -1000 * Unit, -1000 * Unit}, Max: Vec3{1000 * Unit, 1000 * Unit, 1000 * Unit}}}
	InitInventory(&s.Players[0])
	InitInventory(&s.Players[1])
	s.Players[0].Money = 16000
	if err := Buy(s, 0, "mp5navy"); err != nil {
		t.Fatal(err)
	}
	s.Players[1].X, s.Players[1].Y, s.Players[1].Z = 300*Unit, 0, 36*Unit
	s.Players[1].VX = 250 * Unit
	s.Players[1].Grounded = true
	s.Players[1].Health = 100
	s.Players[1].Armor = 100

	DamagePlayer(s, 0, 1, 26, 500, 2, "mp5navy")
	if s.Players[1].VelocityModifier != 50 {
		t.Fatalf("mp5 hit must set VelocityModifier=50, got %d", s.Players[1].VelocityModifier)
	}
	if s.Players[1].VX != 250*Unit {
		t.Fatalf("mp5 small flinch must not knock back target, got vx=%d", s.Players[1].VX)
	}

	input := Input{Life: s.Players[1].Life, MoveY: 1000, Yaw: 0}
	predicted := PredictMotion(s.World, s.Players[1], input, 5)
	for frame := 0; frame < 5; frame++ {
		s.Players[1].Previous = s.Players[1].Input
		s.Players[1].Input = input
		movePlayer(s, &s.Players[1])
	}
	if s.Players[1].VX >= 100*Unit {
		t.Fatalf("mp5 tagging must collapse grounded run speed below 100 u/s within 5 frames, got %d", s.Players[1].VX/Unit)
	}
	if predicted.X != s.Players[1].X || predicted.VX != s.Players[1].VX || predicted.VelocityModifier != s.Players[1].VelocityModifier {
		t.Fatalf("PredictMotion diverged from server movePlayer during tagging: pred=(%d,%d,%d) srv=(%d,%d,%d)", predicted.X, predicted.VX, predicted.VelocityModifier, s.Players[1].X, s.Players[1].VX, s.Players[1].VelocityModifier)
	}

	for frame := 0; frame < 45; frame++ {
		s.Players[1].Previous = s.Players[1].Input
		s.Players[1].Input = input
		movePlayer(s, &s.Players[1])
	}
	if s.Players[1].VelocityModifier != 0 {
		t.Fatalf("VelocityModifier must recover to 0 (100%%) after 50 grounded frames, got %d", s.Players[1].VelocityModifier)
	}

	s.Players[1].Grounded = false
	s.Players[1].Z = 180 * Unit
	s.Players[1].VX = 200 * Unit
	s.Players[1].VZ = 100 * Unit
	s.Players[1].VelocityModifier = 50
	s.Players[1].Input = Input{Life: s.Players[1].Life, Yaw: 0}
	movePlayer(s, &s.Players[1])
	if s.Players[1].VelocityModifier != 50 {
		t.Fatalf("airborne player must not tick grounded VelocityModifier recovery, got %d", s.Players[1].VelocityModifier)
	}

	s.Players[1].Grounded = true
	s.Players[1].Z = 36 * Unit
	s.Players[1].VelocityModifier = 0
	s.Players[1].Team = "t"
	s.Options.FriendlyFire = false
	DamagePlayer(s, 0, 1, 26, 500, 2, "mp5navy")
	if s.Players[1].VelocityModifier != 0 {
		t.Fatalf("disabled friendly fire must not tag teammate, got %d", s.Players[1].VelocityModifier)
	}

	DamagePlayer(s, -1, 1, 20, 1000, 0, "fall")
	if s.Players[1].VelocityModifier != 0 {
		t.Fatalf("fall damage must not apply player tagging, got %d", s.Players[1].VelocityModifier)
	}

	s.Players[1].VelocityModifier = 50
	InitRound(s)
	if s.Players[1].VelocityModifier != 0 {
		t.Fatalf("InitRound must clear VelocityModifier, got %d", s.Players[1].VelocityModifier)
	}
}

func TestLargeFlinchKnockbackAndAimpunchBoundariesE2E(t *testing.T) {
	s := combatArena("t")
	s.Players[0].X, s.Players[0].Y, s.Players[0].Z = 0, 0, 36*Unit
	s.Players[1].X, s.Players[1].Y, s.Players[1].Z = 200*Unit, 0, 36*Unit
	s.Players[1].Health = 1000
	s.Players[1].Armor = 0
	s.Players[1].VX = 299 * Unit

	DamagePlayer(s, 0, 1, 36, 775, 2, "ak47")
	if s.Players[1].VelocityModifier != 65 {
		t.Fatalf("ak47 standing chest hit at speed 299 must set VelocityModifier=65, got %d", s.Players[1].VelocityModifier)
	}
	if s.Players[1].VX <= 450*Unit {
		t.Fatalf("ak47 large flinch must add ~170 u/s knockback away from attacker, got vx=%d", s.Players[1].VX/Unit)
	}
	if s.Players[1].RecoilPitch >= 0 {
		t.Fatalf("unarmored chest hit must apply negative RecoilPitch aimpunch, got %d", s.Players[1].RecoilPitch)
	}

	s.Players[1].VX = 300 * Unit
	s.Players[1].VY = 0
	s.Players[1].VZ = 0
	s.Players[1].VelocityModifier = 0
	DamagePlayer(s, 0, 1, 36, 775, 2, "ak47")
	if s.Players[1].VelocityModifier != 0 || s.Players[1].VX != 300*Unit {
		t.Fatalf("large flinch at speed >= 300 u/s must not apply knockback or VelocityModifier, got velMod=%d vx=%d", s.Players[1].VelocityModifier, s.Players[1].VX/Unit)
	}

	s.Players[1].VX = 100 * Unit
	s.Players[1].VelocityModifier = 0
	s.Players[1].Crouch = true
	DamagePlayer(s, 0, 1, 36, 775, 2, "ak47")
	if s.Players[1].VelocityModifier != 50 || s.Players[1].VX != 100*Unit {
		t.Fatalf("crouching target hit by ak47 must use small flinch (50, no knockback), got velMod=%d vx=%d", s.Players[1].VelocityModifier, s.Players[1].VX/Unit)
	}

	s.Players[1].Crouch = false
	s.Players[1].VX = 100 * Unit
	s.Players[1].VelocityModifier = 0
	DamagePlayer(s, 0, 1, 36, 775, 6, "ak47")
	if s.Players[1].VelocityModifier != 50 || s.Players[1].VX != 100*Unit {
		t.Fatalf("leg hit by ak47 must use small flinch (50, no knockback), got velMod=%d vx=%d", s.Players[1].VelocityModifier, s.Players[1].VX/Unit)
	}

	s.Players[1].Armor = 100
	s.Players[1].Helmet = true
	s.Players[1].RecoilPitch = 0
	DamagePlayer(s, 0, 1, 36, 775, 2, "ak47")
	if s.Players[1].RecoilPitch != 0 {
		t.Fatalf("armored chest hit must not apply unarmored aimpunch, got %d", s.Players[1].RecoilPitch)
	}
	DamagePlayer(s, 0, 1, 36, 775, 1, "ak47")
	if s.Players[1].RecoilPitch != 0 {
		t.Fatalf("helmeted head hit must not apply unarmored head aimpunch, got %d", s.Players[1].RecoilPitch)
	}
	s.Players[1].Helmet = false
	s.Players[1].RecoilPitch = 0
	DamagePlayer(s, 0, 1, 36, 775, 1, "ak47")
	if s.Players[1].RecoilPitch != -12*65536/360 {
		t.Fatalf("unarmored head hit must clamp aimpunch to -12 degrees (%d), got %d", -12*65536/360, s.Players[1].RecoilPitch)
	}
}

func TestAccuracyResetAfterSprayAndTapDecayE2E(t *testing.T) {
	s := combatArena("t")
	InitInventory(&s.Players[0])
	s.Players[0].Money = 16000
	if err := Buy(s, 0, "ak47"); err != nil {
		t.Fatal(err)
	}
	s.Players[0].Weapon = "ak47"
	s.Players[0].NextAttack = 0
	s.Players[0].Grounded = true
	s.Frame = 100

	for step := 0; step < 80; step++ {
		s.Frame++
		s.Players[0].Previous = s.Players[0].Input
		s.Players[0].Input = Input{Life: s.Players[0].Life, Fire: true}
		StepCombat(s)
	}
	idx := weaponIndex(&s.Players[0], "ak47")
	if s.Players[0].Inventory[idx].Accuracy < 12500 {
		t.Fatalf("expected AK47 accuracy to climb to 12500 during spray, got %d", s.Players[0].Inventory[idx].Accuracy)
	}

	for step := 0; step < 90; step++ {
		s.Frame++
		s.Players[0].Previous = s.Players[0].Input
		s.Players[0].Input = Input{Life: s.Players[0].Life, Fire: false}
		StepCombat(s)
	}
	item := s.Players[0].Inventory[idx]
	if item.Shots != 0 || item.Accuracy != 2000 {
		t.Fatalf("AK47 must decay Shots to 0 and reset Accuracy to 2000 after releasing fire, got shots=%d accuracy=%d", item.Shots, item.Accuracy)
	}
	ak, _ := WeaponByID("ak47")
	if got := spreadFor(&s.Players[0], &item, ak, s.Frame); got != 55 {
		t.Fatalf("AK47 standing tap after recovery must have first-shot spread 55, got %d", got)
	}

	s2 := combatArena("t")
	InitInventory(&s2.Players[0])
	s2.Players[0].Money = 16000
	if err := Buy(s2, 0, "mp5navy"); err != nil {
		t.Fatal(err)
	}
	s2.Players[0].Weapon = "mp5navy"
	s2.Players[0].NextAttack = 0
	s2.Players[0].Grounded = true
	s2.Frame = 100
	for step := 0; step < 30; step++ {
		s2.Frame++
		s2.Players[0].Previous = s2.Players[0].Input
		s2.Players[0].Input = Input{Life: s2.Players[0].Life, Fire: true}
		StepCombat(s2)
	}
	for step := 0; step < 90; step++ {
		s2.Frame++
		s2.Players[0].Previous = s2.Players[0].Input
		s2.Players[0].Input = Input{Life: s2.Players[0].Life, Fire: false}
		StepCombat(s2)
	}
	mp5Idx := weaponIndex(&s2.Players[0], "mp5navy")
	if s2.Players[0].Inventory[mp5Idx].Shots != 0 || s2.Players[0].Inventory[mp5Idx].Accuracy != 0 {
		t.Fatalf("MP5 must reset Shots to 0 and Accuracy to 0 after recovery, got shots=%d accuracy=%d", s2.Players[0].Inventory[mp5Idx].Shots, s2.Players[0].Inventory[mp5Idx].Accuracy)
	}
}

func TestDamageDirectionSectorEncodingAndBoundariesE2E(t *testing.T) {
	s := combatArena("t")
	s.Players[1].X, s.Players[1].Y, s.Players[1].Z = 0, 0, 36*Unit
	s.Players[1].Health = 1000

	cases := []struct {
		name string
		x, y int
		want int
	}{
		{"east", 200 * Unit, 0, 1},
		{"north", 0, 200 * Unit, 5},
		{"west", -200 * Unit, 0, 9},
		{"south", 0, -200 * Unit, 13},
		{"close_boundary", 50 * Unit, 0, 17},
		{"outside_close_boundary", 50*Unit + 1, 0, 1},
	}
	for _, tc := range cases {
		s.Players[0].X, s.Players[0].Y, s.Players[0].Z = tc.x, tc.y, 36*Unit
		before := len(s.Events)
		DamagePlayer(s, 0, 1, 10, 1000, 2, "ak47")
		if len(s.Events) <= before {
			t.Fatalf("%s: missing hit event", tc.name)
		}
		got := s.Events[len(s.Events)-1].Dir
		if got != tc.want {
			t.Fatalf("%s: got dir=%d want %d", tc.name, got, tc.want)
		}
	}

	before := len(s.Events)
	DamagePlayer(s, -1, 1, 10, 1000, 0, "fall")
	if len(s.Events) <= before || s.Events[len(s.Events)-1].Dir != 0 {
		t.Fatalf("fall damage must have dir=0, got %d", s.Events[len(s.Events)-1].Dir)
	}
}

func TestBotCombatDodgingStrafeAndDamageReactionE2E(t *testing.T) {
	s, err := New(Options{Map: "de_dust2", RoundSeconds: 120, MaxRounds: 2, Teams: []string{"t", "ct"}, Characters: []string{"terror", "urban"}}, 2, 42)
	if err != nil {
		t.Fatal(err)
	}
	s.Phase = "live"
	s.PhaseEndsAt = s.Frame + 120*FPS
	s.Players[0].Money = 16000
	s.Players[1].Money = 16000
	Buy(s, 0, "ak47")
	Buy(s, 1, "mp5navy")
	s.Players[0].Weapon = "ak47"
	s.Players[1].Weapon = "mp5navy"
	SyncWeapon(&s.Players[0])
	SyncWeapon(&s.Players[1])

	p0 := Vec3{s.Players[0].X, s.Players[0].Y, s.Players[0].Z}
	enemyPos := Vec3{}
	found := false
	for _, yaw := range []int{0, 16384, 32768, 49152, 8192, 24576, 40960, 57344} {
		candidate := combatAddRay(p0, Direction(yaw, 0), 320*Unit)
		trace := TraceWorld(s, p0, candidate, 0)
		if !trace.StartSolid && trace.Fraction == NormalUnit {
			floor := TraceWorld(s, candidate, Add(candidate, Vec3{Z: -64 * Unit}), 0)
			if !floor.StartSolid && floor.Fraction < NormalUnit && floor.Normal.Z >= NormalUnit*7/10 {
				enemyPos = floor.End
				found = true
				break
			}
		}
	}
	if !found {
		t.Fatal("failed to find clear sightline near T spawn on de_dust2")
	}
	s.Players[1].X, s.Players[1].Y, s.Players[1].Z = enemyPos.X, enemyPos.Y, enemyPos.Z
	s.Players[0].Yaw = AngleTo(enemyPos.X-p0.X, enemyPos.Y-p0.Y)
	s.Players[1].Yaw = AngleTo(p0.X-enemyPos.X, p0.Y-enemyPos.Y)
	s.Players[0].Health, s.Players[1].Health = 5000, 5000

	sawLeft, sawRight := false, false
	firedBeforeReaction := false
	for tick := 0; tick < 260; tick++ {
		Advance(s, s.Frame+1)
		in0 := BotInput(s, 0)
		in1 := BotInput(s, 1)
		if s.Players[0].BotSeenAt > 0 && s.Frame-s.Players[0].BotSeenAt < 30 && in0.Fire {
			firedBeforeReaction = true
		}
		if in0.MoveX < 0 || in1.MoveX < 0 {
			sawLeft = true
		}
		if in0.MoveX > 0 || in1.MoveX > 0 {
			sawRight = true
		}
		if err := QueueInput(s, 0, in0); err != nil {
			t.Fatal(err)
		}
		if err := QueueInput(s, 1, in1); err != nil {
			t.Fatal(err)
		}
	}
	if firedBeforeReaction {
		t.Fatal("bot fired before 30-frame visual reaction window elapsed")
	}
	if !sawLeft || !sawRight {
		t.Fatalf("bots must actively strafe both left and right during gunfights, got left=%t right=%t", sawLeft, sawRight)
	}

	s2 := combatArena("t")
	s2.Phase = "live"
	s2.Players[0].X, s2.Players[0].Y, s2.Players[0].Z = 300*Unit, 0, 36*Unit
	s2.Players[1].X, s2.Players[1].Y, s2.Players[1].Z = 0, 0, 36*Unit
	s2.Players[1].Yaw = 32768
	s2.Players[1].Health = 100
	s2.Frame = 100
	DamagePlayer(s2, 0, 1, 20, 1000, 2, "usp")
	s2.Frame = 110
	StepBotNavigation(s2)
	turned := false
	for step := 0; step < 25; step++ {
		in := BotInput(s2, 1)
		s2.Players[1].Yaw = in.Yaw
		if objectiveAbs(botAngleDifference(s2.Players[1].Yaw, 0)) < 4096 {
			turned = true
			break
		}
		s2.Frame += 10
		StepBotNavigation(s2)
	}
	if !turned {
		t.Fatalf("bot shot from behind must turn toward incoming damage direction, final yaw=%d", s2.Players[1].Yaw)
	}
}
