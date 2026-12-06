package cs16

import (
	"testing"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
)

func TestProjectionHealthVisibilityMatchesTargetIdPrivacyE2E(t *testing.T) {
	state := observerFixture()
	state.World.Players[0].Alive = true
	state.World.Players[0].Health = 91
	state.World.Players[1].Health = 63
	state.World.Players[1].X = 10 * engine.Unit
	state.World.Players[2].Health = 74
	state.World.Players[3].Alive = true
	state.World.Players[3].Team = "ct"
	state.World.Players[3].Health = 48
	state.World.Players[3].X = 150 * engine.Unit

	ownView := projection(state, 0)
	if ownView.Players[0].Health == nil || *ownView.Players[0].Health != 91 {
		t.Fatalf("self health missing: %v", ownView.Players[0].Health)
	}
	if ownView.Players[2].Health == nil || *ownView.Players[2].Health != 74 {
		t.Fatalf("teammate health missing for target ID: %v", ownView.Players[2].Health)
	}
	if !ownView.Players[1].Visible {
		t.Fatal("fixture expected seat 1 to be visible to seat 0")
	}
	if ownView.Players[1].Health != nil {
		t.Fatalf("visible enemy leaked health: %d", *ownView.Players[1].Health)
	}
	if ownView.Players[3].Visible || ownView.Players[3].Health != nil {
		t.Fatalf("occluded enemy leaked visibility or health: visible=%v health=%v", ownView.Players[3].Visible, ownView.Players[3].Health)
	}

	spectatorView := projection(state, -1)
	if spectatorView.Players[1].Health == nil || *spectatorView.Players[1].Health != 63 {
		t.Fatalf("independent spectator missing player health: %v", spectatorView.Players[1].Health)
	}
	if spectatorView.Players[2].Health == nil || *spectatorView.Players[2].Health != 74 {
		t.Fatalf("independent spectator missing player health: %v", spectatorView.Players[2].Health)
	}
}
