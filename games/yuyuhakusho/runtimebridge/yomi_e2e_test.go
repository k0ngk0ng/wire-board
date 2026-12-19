package runtimebridge

import (
	"encoding/binary"
	"slices"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
)

func yomiDuel(t *testing.T, assets Assets, ids []uint8) *Session {
	t.Helper()
	s, err := NewSession(networkOptions(0, ids, false, false), assets)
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
	for i, p := range s.View().Players {
		if !p.Active || p.CharacterID != ids[i] {
			t.Fatal(p)
		}
	}
	return s
}

func TestRemasterYomiTechniques(t *testing.T) {
	assets := networkAssets(t, 0)
	s := yomiDuel(t, assets, []uint8{11, 11})
	data, err := s.Checkpoint("0123456789abcdef01234567")
	if err != nil {
		t.Fatal(err)
	}
	const down, right, a, b, c, up = engine.ButtonDown, engine.ButtonRight, engine.ButtonA, engine.ButtonB, engine.ButtonC, engine.ButtonUp
	for _, tc := range []struct {
		name    string
		buttons []engine.Buttons
		action  uint8
		cue     uint16
		guard   bool
	}{
		{"listen", []engine.Buttons{a | b}, 0x50, 0x105, false},
		{"ring", []engine.Buttons{down, 0, down, a}, 0x51, 0x107, false},
		{"light", []engine.Buttons{down, 0, down, b}, 0x51, 0x10f, false},
		{"seal", []engine.Buttons{down, down | right, right, right | b}, 0x52, 0x108, true},
		{"eclipse", []engine.Buttons{down, 0, down, right, right | a}, 0x53, 0x10a, false},
		{"plunge", []engine.Buttons{up, 0, down, down | right, right, right | b}, 0x54, 0x10b, false},
		{"sweep", []engine.Buttons{down | a | b}, 0x55, 0x10e, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			player, err := RestoreCheckpoint(data, assets)
			if err != nil {
				t.Fatal(err)
			}
			if tc.name == "eclipse" {
				f := player.saved.World.Objects[0x8400]
				f.Body.Health = 111
				player.saved.World.Objects[0x8400] = f
			}
			var seen, blocked bool
			var twin *Session
			var heard []uint16
			hits := 0
			for tick := 0; tick < 118; tick++ {
				var held [4]engine.Buttons
				if tick/3 < len(tc.buttons) {
					held[0] = tc.buttons[tick/3]
				}
				if tc.guard {
					held[1] = c
				}
				before := player.View().Players[1].Health
				frame, err := player.StepControlledWithSounds(held, 0)
				if err != nil {
					t.Fatal(tick, err)
				}
				if len(frame.RemasterPlane()) != RemasterBytes {
					t.Fatal("missing metadata")
				}
				if frame.View.Players[1].Health < before {
					hits++
				}
				action := frame.View.Players[0].Action
				if action >= 0x2d && action <= 0x32 || player.saved.World.Objects[0x8500].Header.Behavior != 0 {
					t.Fatal("Sensui special or child executed", tick, action)
				}
				seen = seen || action == tc.action
				blocked = blocked || player.saved.World.Yomi.Charged&8 != 0
				heard = append(heard, frame.SoundRequests...)
				if tick == 16 {
					checkpoint, err := player.Checkpoint("0123456789abcdef01234567")
					if err != nil {
						t.Fatal(err)
					}
					twin, err = RestoreCheckpoint(checkpoint, assets)
					if err != nil {
						t.Fatal(err)
					}
				} else if twin != nil {
					frame2, err := twin.AdvanceControlledWithSounds(held, 0)
					if err != nil || !slices.Equal(frame.SoundRequests, frame2.SoundRequests) {
						t.Fatal("recovery sound divergence", err)
					}
				}
			}
			r1, v1, err := player.Digests()
			if err != nil {
				t.Fatal(err)
			}
			r2, v2, err := twin.Digests()
			if err != nil || r1 != r2 || v1 != v2 || !seen || blocked != tc.guard || !slices.Contains(heard, tc.cue) || tc.guard && hits != 0 || tc.name == "eclipse" && hits < 3 {
				t.Fatal(tc.name, seen, blocked, hits, heard, player.View(), err)
			}
			t.Logf("move=%s hits=%d absorbed=%t cues=%x digest=%s", tc.name, hits, blocked, heard, r1)
		})
	}
}

func TestRemasterYomiWinner(t *testing.T) {
	assets := networkAssets(t, 0)
	for _, ids := range [][]uint8{{11, 5}, {5, 11}, {11, 11}} {
		for _, winner := range []int{0, 1} {
			player := yomiDuel(t, assets, ids)
			loser := uint16(0x8400 + (1-winner)*0xc00)
			f := player.saved.World.Objects[loser]
			f.Body.Health = 1
			player.saved.World.Objects[loser] = f
			var calls []uint16
			var title, full bool
			for k := 0; k < 2400; k++ {
				held := [4]engine.Buttons{}
				mask := uint8(1 << winner)
				if ids[winner] == 11 {
					mask = 0
					forward := engine.ButtonRight
					if winner == 1 {
						forward = engine.ButtonLeft
					}
					if i := (k % 64) / 3; i < 4 {
						held[winner] = []engine.Buttons{2, 2 | forward, forward, forward | engine.ButtonB}[i]
					}
				}
				var frame Frame
				var err error
				if player.saved.World.Match.WinnerCode > 0 {
					frame, err = player.StepControlledWithSounds(held, mask)
				} else {
					frame, err = player.AdvanceControlledWithSounds(held, mask)
				}
				if err != nil {
					t.Fatal(ids, winner, k, err)
				}
				calls = append(calls, frame.SoundRequests...)
				if plane := frame.RemasterPlane(); plane != nil {
					meta := plane[320*224*5:]
					for j := 0; j < int(binary.LittleEndian.Uint16(meta[1920:])); j++ {
						rec := meta[1924+20*j:]
						if binary.LittleEndian.Uint16(rec[14:]) != 0x8340 || binary.LittleEndian.Uint16(rec[4:]) != 12 {
							continue
						}
						title = true
						if (binary.LittleEndian.Uint16(rec[18:]) == 1) != (ids[winner] == 11) {
							t.Fatal("wrong winner title", ids, winner, k)
						}
						if binary.LittleEndian.Uint16(rec[12:]) == 256 {
							full = true
						}
					}
				}
				if player.View().Completed {
					break
				}
			}
			if !title || !full || player.View().Winner != int16(1+winner*3) || slices.Contains(calls, 0x100) != (ids[winner] == 11) || slices.Contains(calls, 0x71) != (ids[winner] == 5) {
				t.Fatal("name or voice", ids, winner, title, full, player.View(), calls)
			}
			t.Logf("ids=%v winning seat=%d voice=%x", ids, winner, calls)
		}
	}
}
