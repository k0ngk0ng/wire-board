package engine

import (
	"encoding/json"
	"testing"
)

func TestExpandedMapSpawnsAndLoadoutE2E(t *testing.T) {
	modes := map[string]string{"de_dust": "bomb", "cs_italy": "hostage", "de_nuke": "bomb", "fy_pool_day": "bomb", "awp_india": "elimination", "cs_mansion": "hostage"}
	for id, mode := range modes {
		t.Run(id, func(t *testing.T) {
			s, err := New(Options{Map: id, RoundSeconds: 60, MaxRounds: 2}, 10, 42)
			if err != nil {
				t.Fatal(err)
			}
			if s.World.ID != id || s.World.Mode != mode || len(s.World.SpawnsT) < 5 || len(s.World.SpawnsCT) < 5 || len(s.World.Nav) < 10 {
				t.Fatalf("incomplete %s", id)
			}
			if mode == "bomb" && len(s.World.Bombsites) == 0 || mode == "hostage" && len(s.World.Hostages) == 0 {
				t.Fatal("missing original objective")
			}
			if id != "awp_india" {
				return
			}
			for seat := range s.Players {
				if CanBuy(s, seat) || objectiveHasWeapon(&s.Players[seat], "glock18") || objectiveHasWeapon(&s.Players[seat], "usp") || objectiveHasWeapon(&s.Players[seat], "awp") {
					t.Fatal("spawn stripping or delayed equipment differs", seat)
				}
			}
			Advance(s, 99)
			if objectiveHasWeapon(&s.Players[0], "awp") {
				t.Fatal("equipment granted before original one second delay")
			}
			raw, _ := json.Marshal(s)
			var restored State
			if json.Unmarshal(raw, &restored) != nil {
				t.Fatal("restore failed")
			}
			restored.World = s.World
			Advance(s, 100)
			Advance(&restored, 100)
			for seat := range s.Players {
				p := &s.Players[seat]
				if p.Weapon != "awp" || !objectiveHasWeapon(p, "knife") || p.Ammo != 10 || p.Reserve != 30 || p.Armor != 100 || !p.Helmet || CanBuy(s, seat) {
					t.Fatalf("invalid India loadout %+v", p)
				}
			}
			a, _ := json.Marshal(s)
			b, _ := json.Marshal(&restored)
			if string(a) != string(b) {
				t.Fatal("delayed equipment changed after restore")
			}
			InitRound(s)
			Advance(s, s.Frame+100)
			if s.Players[0].Weapon != "awp" || s.Players[0].Reserve != 30 {
				t.Fatal("next round loadout not reset")
			}
		})
	}
}
