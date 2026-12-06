package engine

import "testing"

func TestRoundEndWeaponActionsOpenWithoutAlteringOutcomeE2E(t *testing.T) {
	s := freezeScenario()
	floor := Hull{Root: 0, Nodes: []Node{{Plane: 1, Front: ContentsEmpty, Back: ContentsSolid}}}
	s.World.Planes = []Plane{{Z: NormalUnit}, {Z: NormalUnit, Dist: 36 * Unit}}
	s.World.Nodes = []Node{{Plane: 0, Front: ContentsEmpty, Back: ContentsSolid}}
	s.World.Hulls = []Hull{floor, floor}
	s.World.Root = 0
	if err := Buy(s, 0, "ak47"); err != nil {
		t.Fatal(err)
	}
	if err := Buy(s, 0, "hegrenade"); err != nil {
		t.Fatal(err)
	}
	s.Phase = "round_end"
	s.PhaseEndsAt = s.Frame + 2000
	s.LastWinner = "t"
	s.TeamScores = [2]int{1, 0}
	p := &s.Players[0]
	p.X, p.Y, p.Z = 0, 0, 36*Unit
	p.Yaw, p.Pitch = 0, 0
	s.Players[1].X, s.Players[1].Y, s.Players[1].Z = 180*Unit, 0, 36*Unit
	s.Players[1].Alive = true
	s.Players[1].Health = 100
	s.Players[1].Armor = 0

	freezeCommand(t, s, Input{Select: "knife"})
	if p.Weapon != "knife" {
		t.Fatalf("round_end select knife failed: %s", p.Weapon)
	}
	freezeCommand(t, s, Input{Select: "ak47"})
	if p.Weapon != "ak47" {
		t.Fatalf("round_end select ak47 failed: %s", p.Weapon)
	}
	akIdx := weaponIndex(p, "ak47")
	p.Inventory[akIdx].Ammo = 24
	p.Inventory[akIdx].Reserve = 30
	SyncWeapon(p)
	Advance(s, p.NextAttack)
	freezeCommand(t, s, Input{Reload: true})
	deadline := p.Inventory[akIdx].ReloadUntil
	if deadline <= s.Frame {
		t.Fatal("round_end reload did not start")
	}
	Advance(s, deadline)
	if p.Ammo != 30 || p.Reserve != 24 {
		t.Fatalf("round_end reload result ammo=%d reserve=%d", p.Ammo, p.Reserve)
	}

	freezeCommand(t, s, Input{Select: "glock18"})
	Advance(s, p.NextAttack)
	freezeCommand(t, s, Input{Secondary: true})
	if !p.Inventory[weaponIndex(p, "glock18")].Burst {
		t.Fatal("round_end secondary mode failed")
	}

	freezeCommand(t, s, Input{Select: "ak47"})
	Advance(s, p.NextAttack)
	freezeCommand(t, s, Input{Drop: true})
	if p.Weapon != "glock18" || len(s.Drops) != 1 {
		t.Fatalf("round_end drop failed weapon=%s drops=%d", p.Weapon, len(s.Drops))
	}
	drop := s.Drops[0]
	s.Drops = []Drop{{ID: drop.ID, X: p.X, Y: p.Y, Z: p.Z, Weapon: drop.Weapon, Frame: drop.Frame}}
	freezeCommand(t, s, Input{})
	freezeCommand(t, s, Input{Use: true})
	if p.Weapon != "ak47" || len(s.Drops) != 0 {
		t.Fatalf("round_end pickup failed weapon=%s drops=%d", p.Weapon, len(s.Drops))
	}

	if !CanBuy(s, 0) {
		t.Fatalf("round_end buy inside buyzone and buytime should remain allowed: phase=%s frame=%d buyEndsAt=%d alive=%t pos=%v inBuy=%t", s.Phase, s.Frame, s.BuyEndsAt, p.Alive, Position(*p), InBuyZone(s, 0))
	}

	Advance(s, p.NextAttack)
	ammoBefore := p.Ammo
	freezeCommand(t, s, Input{Fire: true})
	if p.Ammo >= ammoBefore {
		t.Fatalf("round_end fire did not shoot: ammo=%d", p.Ammo)
	}

	freezeCommand(t, s, Input{Select: "hegrenade"})
	Advance(s, p.NextAttack)
	freezeCommand(t, s, Input{Fire: true})
	if p.Action != "grenade:hegrenade" {
		t.Fatalf("round_end grenade pin failed: action=%q", p.Action)
	}
	Advance(s, s.Frame+25)
	freezeCommand(t, s, Input{Fire: true})
	Advance(s, s.Frame+30)
	freezeCommand(t, s, Input{})
	if len(s.Grenades) != 1 {
		t.Fatalf("round_end grenade throw failed: grenades=%d", len(s.Grenades))
	}

	if s.Phase != "round_end" || s.LastWinner != "t" || s.TeamScores != [2]int{1, 0} {
		t.Fatalf("round_end actions altered outcome: phase=%s winner=%s scores=%v", s.Phase, s.LastWinner, s.TeamScores)
	}

	freezeCommand(t, s, Input{Select: "ak47"})
	Advance(s, p.NextAttack)
	akIdx = weaponIndex(p, "ak47")
	p.Inventory[akIdx].Ammo = 15
	p.Inventory[akIdx].Reserve = 30
	SyncWeapon(p)
	freezeCommand(t, s, Input{Reload: true})
	if p.Inventory[akIdx].ReloadUntil <= s.Frame {
		t.Fatal("failed to start late round_end reload")
	}
	s.PhaseEndsAt = s.Frame + 1
	Advance(s, s.Frame+1)
	if s.Phase != "freeze" || s.Round != 2 {
		t.Fatalf("did not advance to round 2 freeze: phase=%s round=%d", s.Phase, s.Round)
	}
	akIdx = weaponIndex(&s.Players[0], "ak47")
	if akIdx < 0 || s.Players[0].Inventory[akIdx].ReloadUntil != 0 || s.Players[0].Inventory[akIdx].BurstLeft != 0 {
		t.Fatalf("round_end reload/burst leaked into next freeze: %+v", s.Players[0].Inventory)
	}
}

func TestCrouchAccuracyExceedsStandingAcrossWeaponClassesE2E(t *testing.T) {
	pistols := []string{"glock18", "usp", "p228", "deagle", "elite", "fiveseven"}
	for _, id := range pistols {
		w, ok := WeaponByID(id)
		if !ok {
			t.Fatalf("missing pistol %s", id)
		}
		standing := Player{Alive: true, Grounded: true, Crouch: false}
		crouched := Player{Alive: true, Grounded: true, Crouch: true}
		itemStand := WeaponState{ID: id}
		itemCrouch := WeaponState{ID: id}
		standSpread := spreadFor(&standing, &itemStand, w, 100)
		crouchSpread := spreadFor(&crouched, &itemCrouch, w, 100)
		if crouchSpread >= standSpread {
			t.Fatalf("pistol %s crouch spread %d not smaller than standing %d", id, crouchSpread, standSpread)
		}
	}

	snipers := []string{"awp", "scout", "g3sg1", "sg550"}
	for _, id := range snipers {
		w, ok := WeaponByID(id)
		if !ok {
			t.Fatalf("missing sniper %s", id)
		}
		standing := Player{Alive: true, Grounded: true, Crouch: false}
		crouched := Player{Alive: true, Grounded: true, Crouch: true}
		itemStand := WeaponState{ID: id, Zoom: 40}
		itemCrouch := WeaponState{ID: id, Zoom: 40}
		standSpread := spreadFor(&standing, &itemStand, w, 100)
		crouchSpread := spreadFor(&crouched, &itemCrouch, w, 100)
		if crouchSpread >= standSpread {
			t.Fatalf("sniper %s crouch spread %d not smaller than standing %d", id, crouchSpread, standSpread)
		}
	}

	automatics := []string{"ak47", "m4a1", "galil", "famas", "aug", "sg552", "m249", "mp5navy", "tmp", "p90", "mac10", "ump45"}
	for _, id := range automatics {
		w, ok := WeaponByID(id)
		if !ok {
			t.Fatalf("missing automatic %s", id)
		}
		standS := combatArena("t")
		crouchS := combatArena("t")
		standP := &standS.Players[0]
		crouchP := &crouchS.Players[0]
		standP.Inventory = []WeaponState{{ID: id, Ammo: w.Ammo, Reserve: w.Reserve}}
		crouchP.Inventory = []WeaponState{{ID: id, Ammo: w.Ammo, Reserve: w.Reserve}}
		standP.Weapon, crouchP.Weapon = id, id
		standP.Crouch, crouchP.Crouch = false, true
		standP.Grounded, crouchP.Grounded = true, true
		for shot := 0; shot < 8; shot++ {
			standS.Frame = int64(100 + shot*12)
			crouchS.Frame = int64(100 + shot*12)
			standP.Input = Input{Life: standP.Life, Fire: true}
			crouchP.Input = Input{Life: crouchP.Life, Fire: true, Crouch: true}
			StepCombat(standS)
			StepCombat(crouchS)
		}
		if -crouchP.RecoilPitch >= -standP.RecoilPitch {
			t.Fatalf("automatic %s crouch recoil pitch %d not tighter than standing %d", id, crouchP.RecoilPitch, standP.RecoilPitch)
		}
	}

	movingPenalty := []string{"ak47", "m4a1", "galil", "famas", "aug", "sg552", "m249", "p90"}
	for _, id := range movingPenalty {
		w, ok := WeaponByID(id)
		if !ok {
			t.Fatalf("missing weapon %s", id)
		}
		running := Player{Alive: true, Grounded: true, Crouch: false, VX: 200 * Unit}
		crouchWalk := Player{Alive: true, Grounded: true, Crouch: true, VX: 75 * Unit}
		runItem := WeaponState{ID: id, Shots: 2, Accuracy: 6000, AccuracyInitialized: true}
		walkItem := WeaponState{ID: id, Shots: 2, Accuracy: 6000, AccuracyInitialized: true}
		runSpread := spreadFor(&running, &runItem, w, 100)
		walkSpread := spreadFor(&crouchWalk, &walkItem, w, 100)
		if walkSpread >= runSpread {
			t.Fatalf("weapon %s crouch-walk spread %d not tighter than standing run %d", id, walkSpread, runSpread)
		}
	}
}
