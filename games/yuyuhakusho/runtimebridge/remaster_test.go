package runtimebridge

import (
	"bytes"
	"encoding/binary"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
)

func TestRemasterLayers(t *testing.T) {
	s := performanceSession(t, 0, false)
	clone, err := s.Fork()
	if err != nil {
		t.Fatal(err)
	}
	seen := map[uint32]bool{}
	for tick := 0; tick < 152; tick++ {
		buttons := [4]engine.Buttons{engine.ButtonRight, engine.ButtonLeft}
		if tick >= 89 {
			buttons[0] = engine.ButtonA
		}
		a, e := s.StepControlledWithSounds(buttons, 0)
		if e != nil {
			t.Fatal(e)
		}
		z, e := clone.StepControlledWithSounds(buttons, 0)
		if e != nil {
			t.Fatal(e)
		}
		before := z.BackgroundPlane()
		buf := z.RemasterPlane()
		if len(buf) != 320*224*5+4096 || !bytes.Equal(before, z.BackgroundPlane()) || !bytes.Equal(a.Pixels, z.Pixels) {
			t.Fatal("changed original layers")
		}
		m := buf[320*224*5:]
		count := int(binary.LittleEndian.Uint16(m[1920:]))
		if count > 80 {
			t.Fatal("draw count", count)
		}
		for i := 0; i < count; i++ {
			seen[binary.LittleEndian.Uint32(m[1924+i*20:])] = true
		}
		for i := 0; i < 320*224; i++ {
			id := buf[320*224*4+i]
			if int(id) > count && id != 255 {
				t.Fatal("unknown owner")
			}
			if (before[4*i+3] == 0) != (id == 0) {
				t.Fatal("occlusion mismatch")
			}
			if src := buf[4*i+3]; src&127 > 4 || src&128 != 0 && (id != 0 || src&127 == 0 || src&127 == 4) {
				t.Fatal("invalid layer")
			}
		}
	}
	if len(seen) < 2 || !bytes.Equal(performanceSave(t, s), performanceSave(t, clone)) {
		t.Fatal("remaster changed state or lost actor", seen)
	}
}

func TestRemasterForestMatch(t *testing.T) {
	s := performanceSession(t, 10, false)
	covered := 0
	trees := map[int]bool{}
	for tick := 0; tick < 90; tick++ {
		frame, err := s.StepControlledWithSounds([4]engine.Buttons{engine.ButtonRight, engine.ButtonLeft}, 0)
		if err != nil {
			t.Fatal(err)
		}
		layer := frame.RemasterPlane()
		meta := layer[320*224*5:]
		for i, owner := range frame.plane.owners {
			if layer[i*4+3]&128 != 0 {
				if owner != 0 || !frame.plane.rows[i/320].Visible {
					t.Fatal("visible actor marked as occluded")
				}
				covered++
			}
			if owner != 0x9e00 {
				continue
			}
			index := int(layer[320*224*4+i])
			if index < 1 || index > int(binary.LittleEndian.Uint16(meta[1920:])) {
				t.Fatal("missing forest tile")
			}
			command := meta[1924+(index-1)*20:]
			x := int(int16(binary.LittleEndian.Uint16(command[8:])))
			y := int(int16(binary.LittleEndian.Uint16(command[10:])))
			if i%320 < x || i%320 >= x+32 || i/320 < y || i/320 >= y+32 {
				t.Fatalf("tile %d at %d,%d does not cover %d,%d", index, x, y, i%320, i/320)
			}
			trees[index] = true
		}
	}
	if len(trees) < 2 || covered == 0 {
		t.Fatal("missing forest layers", len(trees), covered)
	}
	t.Log("forest commands", len(trees), "covered pixels", covered)
}
