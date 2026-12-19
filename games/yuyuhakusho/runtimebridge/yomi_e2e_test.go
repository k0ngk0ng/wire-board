package runtimebridge

import (
	"testing"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
)

func TestRemasterYomiTechniques(t *testing.T) {
	assets := networkAssets(t, 0)
	s, err := NewSession(networkOptions(0, []uint8{11, 11}, false, false), assets)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Ready(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 390; i++ {
		if _, err = s.AdvanceControlled([4]engine.Buttons{}, 0); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range s.View().Players {
		if !p.Active || p.CharacterID != 11 {
			t.Fatal(p)
		}
	}
	data, err := s.Checkpoint("0123456789abcdef01234567")
	if err != nil {
		t.Fatal(err)
	}
	const down, right, a, b = engine.ButtonDown, engine.ButtonRight, engine.ButtonA, engine.ButtonB
	for _, tc := range []struct {
		name    string
		buttons []engine.Buttons
		action  uint8
	}{
		{"strike", []engine.Buttons{a | b}, 0x2e},
		{"echo", []engine.Buttons{down, 0, down, a}, 0x2d},
		{"shot", []engine.Buttons{down, down | right, right, right | b}, 0x2f},
	} {
		t.Run(tc.name, func(t *testing.T) {
			player, err := RestoreCheckpoint(data, assets)
			if err != nil {
				t.Fatal(err)
			}
			var seen, blocked, shot bool
			var twin *Session
			for tick := 0; tick < 100; tick++ {
				var held [4]engine.Buttons
				if tick/3 < len(tc.buttons) {
					held[0] = tc.buttons[tick/3]
				}
				held[1] = engine.ButtonC
				frame, err := player.StepControlled(held, 0)
				if err != nil {
					t.Fatal(tick, err)
				}
				if len(frame.RemasterPlane()) != RemasterBytes {
					t.Fatal("missing remaster metadata")
				}
				seen = seen || frame.View.Players[0].Action == tc.action
				shot = shot || player.saved.World.Objects[0x8500].Header.Behavior != 0
				blocked = blocked || player.saved.World.Yomi.Charged&8 != 0
				if tick == 15 {
					checkpoint, err := player.Checkpoint("0123456789abcdef01234567")
					if err != nil {
						t.Fatal(err)
					}
					twin, err = RestoreCheckpoint(checkpoint, assets)
					if err != nil {
						t.Fatal(err)
					}
				} else if twin != nil {
					if _, err = twin.AdvanceControlled(held, 0); err != nil {
						t.Fatal(err)
					}
				}
			}
			r1, v1, err := player.Digests()
			if err != nil {
				t.Fatal(err)
			}
			r2, v2, err := twin.Digests()
			if err != nil || r1 != r2 || v1 != v2 || !seen || tc.name == "shot" && (!shot || !blocked) {
				t.Fatal(tc.name, seen, shot, blocked, player.View(), err)
			}
			t.Log(tc.name, "shot", shot, "absorbed", blocked, "digest", r1)
		})
	}
}
