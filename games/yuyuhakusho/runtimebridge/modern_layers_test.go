package runtimebridge

import (
	"bytes"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
)

func TestModernLayerOutput(t *testing.T) {
	s := performanceSession(t, 0, false)
	twin, err := s.Fork()
	if err != nil {
		t.Fatal(err)
	}
	visible := map[byte]int{}
	for tick := 0; tick < 100; tick++ {
		buttons := [4]engine.Buttons{engine.ButtonRight, engine.ButtonLeft}
		if tick > 60 {
			buttons[0] = engine.ButtonA
		}
		original, err := s.StepControlledWithSounds(buttons, 0)
		if err != nil {
			t.Fatal(err)
		}
		frame, err := twin.StepControlledWithSounds(buttons, 0)
		if err != nil {
			t.Fatal(err)
		}
		pixels := append([]byte(nil), frame.Pixels...)
		plane := frame.BackgroundPlane()
		if len(plane) != 320*224*4 || !bytes.Equal(frame.Pixels, pixels) || !bytes.Equal(original.Pixels, pixels) {
			t.Fatal("classic image changed")
		}
		for i := 0; i < len(plane); i += 4 {
			id := plane[i+3]
			visible[id]++
			if id == 0 && !bytes.Equal(plane[i:i+3], pixels[i:i+3]) {
				t.Fatal("occlusion leak", tick, i)
			}
		}
	}
	if visible[1] == 0 || visible[4] == 0 || visible[0] == 0 {
		t.Fatal("missing actor", visible)
	}
	if !bytes.Equal(performanceSave(t, s), performanceSave(t, twin)) {
		t.Fatal("graphics changed checkpoint")
	}
	t.Log(visible)
}
