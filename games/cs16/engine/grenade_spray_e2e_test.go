package engine

import "testing"

func TestGrenadeHoldDuringDeployPullsPinImmediatelyE2E(t *testing.T) {
	for _, kind := range []string{"hegrenade", "flashbang", "smokegrenade"} {
		s := combatArena("t")
		p := &s.Players[0]
		p.Inventory = []WeaponState{{ID: "glock18", Ammo: 20, Reserve: 40}, {ID: "knife", Ammo: 0}, {ID: kind, Ammo: 1}}
		p.Weapon = "glock18"
		s.Frame = 100
		p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Select: kind}
		StepCombat(s)
		if p.Weapon != kind || p.NextAttack != 175 {
			t.Fatalf("%s deploy failed: weapon=%s nextAttack=%d", kind, p.Weapon, p.NextAttack)
		}
		p.Previous = p.Input
		p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Fire: true}
		for s.Frame < 174 {
			s.Frame++
			StepCombat(s)
			p.Previous = p.Input
		}
		if p.Action != "" {
			t.Fatalf("%s pulled pin before deploy completed at frame %d", kind, s.Frame)
		}
		s.Frame = 175
		StepCombat(s)
		if p.Action != "grenade:"+kind || p.ActionSince != 175 {
			t.Fatalf("%s failed to pull pin when fire was already held through deploy: action=%q since=%d", kind, p.Action, p.ActionSince)
		}
		p.Previous = p.Input
		p.Input.Fire = false
		for s.Frame < 225 {
			s.Frame++
			StepCombat(s)
			p.Previous = p.Input
		}
		if len(s.Grenades) != 1 || s.Grenades[0].Kind != kind {
			t.Fatalf("%s did not throw after releasing held pin: grenades=%v", kind, s.Grenades)
		}
	}
}

func TestGrenadeWeaponSwitchCancelsPinAndPreventsAccidentalThrowE2E(t *testing.T) {
	s := combatArena("t")
	p := &s.Players[0]
	p.Inventory = []WeaponState{{ID: "ak47", Ammo: 30, Reserve: 90}, {ID: "knife", Ammo: 0}, {ID: "hegrenade", Ammo: 1}, {ID: "flashbang", Ammo: 1}}
	p.Weapon = "hegrenade"
	s.Frame = 100
	p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Fire: true}
	StepCombat(s)
	if p.Action != "grenade:hegrenade" {
		t.Fatalf("expected primed hegrenade, got %q", p.Action)
	}
	switches := []string{"ak47", "hegrenade", "knife", "flashbang", "hegrenade", "ak47", "hegrenade"}
	for _, next := range switches {
		p.Previous = p.Input
		p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Select: next}
		s.Frame += 80
		StepCombat(s)
		if p.Action != "" {
			t.Fatalf("switching to %s left stale grenade action %q", next, p.Action)
		}
		if len(s.Grenades) != 0 {
			t.Fatalf("switching to %s accidentally threw grenade", next)
		}
	}
	if weaponIndex(p, "hegrenade") < 0 || weaponIndex(p, "flashbang") < 0 {
		t.Fatalf("switching consumed unthrown grenades: %v", p.Inventory)
	}
}

func TestGrenadeDropBuyAndPickupCancelPrimedPinE2E(t *testing.T) {
	s := combatArena("t")
	p := &s.Players[0]
	p.Money = 16000
	p.Inventory = []WeaponState{{ID: "knife", Ammo: 0}, {ID: "hegrenade", Ammo: 1}}
	p.Weapon = "hegrenade"
	s.Frame = 100
	p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Fire: true}
	StepCombat(s)
	if p.Action != "grenade:hegrenade" {
		t.Fatal("failed to prime before drop")
	}
	p.Previous = p.Input
	p.Input = Input{Life: p.Life, Yaw: p.Yaw, Pitch: p.Pitch, Drop: true}
	s.Frame = 180
	StepCombat(s)
	if p.Action != "" || len(s.Grenades) != 0 {
		t.Fatalf("drop did not cancel primed grenade: action=%q thrown=%d", p.Action, len(s.Grenades))
	}

	s2 := combatArena("t")
	p2 := &s2.Players[0]
	p2.Inventory = []WeaponState{{ID: "knife", Ammo: 0}, {ID: "hegrenade", Ammo: 1}}
	p2.Weapon = "hegrenade"
	s2.Frame = 100
	p2.Input = Input{Life: p2.Life, Yaw: p2.Yaw, Pitch: p2.Pitch, Fire: true}
	StepCombat(s2)
	s2.Drops = append(s2.Drops, Drop{ID: 99, X: p2.X, Y: p2.Y, Z: p2.Z, Weapon: WeaponState{ID: "ak47", Ammo: 30, Reserve: 90}})
	PickupDrop(s2, 0)
	if p2.Weapon != "ak47" || p2.Action != "" {
		t.Fatalf("pickup auto-equip did not cancel primed grenade: weapon=%s action=%q", p2.Weapon, p2.Action)
	}
	p2.Previous = p2.Input
	p2.Input = Input{Life: p2.Life, Yaw: p2.Yaw, Pitch: p2.Pitch, Select: "hegrenade"}
	s2.Frame = 200
	StepCombat(s2)
	if len(s2.Grenades) != 0 {
		t.Fatal("returning to hegrenade after pickup threw it accidentally")
	}
}

func TestContinuousFireSpreadProgressesPerShotLikeOriginalE2E(t *testing.T) {
	for _, weaponID := range []string{"ak47", "m4a1", "ump45", "p90"} {
		weapon, ok := WeaponByID(weaponID)
		if !ok {
			t.Fatalf("missing weapon %s", weaponID)
		}
		p := Player{Seat: 0, Team: "t", Alive: true, Grounded: true}
		item := WeaponState{ID: weaponID, Ammo: weapon.Ammo}
		resetWeaponAccuracy(&item, false)
		spreads := make([]int, 0, 7)
		accuracies := make([]int, 0, 7)
		for shot := range 7 {
			item.Shots = shot
			spread := spreadFor(&p, &item, weapon, int64(100+shot*10))
			spreads = append(spreads, spread)
			accuracies = append(accuracies, item.Accuracy)
		}
		if !(accuracies[0] < accuracies[1] && accuracies[1] < accuracies[2] && accuracies[2] < accuracies[3]) {
			t.Fatalf("%s accuracy failed to progress smoothly per shot: %v", weaponID, accuracies)
		}
		if !(spreads[0] < spreads[2] && spreads[2] < spreads[4] && spreads[4] < spreads[6]) {
			t.Fatalf("%s spread failed to grow progressively during spray: %v", weaponID, spreads)
		}
	}
}
