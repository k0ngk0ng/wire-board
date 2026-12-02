package cs16

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestVelocityModifierAndDamageDirPrivacyAndDeltaRoundTrip(t *testing.T) {
	module := Module()
	now := time.UnixMilli(1700000000000)
	match, err := module.Start(gameapi.Context{Players: 3, Now: now}, json.RawMessage(`{"map":"de_dust2","teams":["t","ct","ct"],"characters":["terror","urban","gsg9"]}`))
	if err != nil {
		t.Fatal(err)
	}
	state, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	state.World.Phase = "live"
	state.World.PhaseEndsAt = state.World.Frame + 120*engine.FPS
	state.World.Players[0].X, state.World.Players[0].Y, state.World.Players[0].Z = 300*engine.Unit, 0, 36*engine.Unit
	state.World.Players[1].X, state.World.Players[1].Y, state.World.Players[1].Z = 0, 0, 36*engine.Unit
	state.World.Players[2].X, state.World.Players[2].Y, state.World.Players[2].Z = 0, 100*engine.Unit, 36*engine.Unit

	engine.DamagePlayer(&state.World, 0, 1, 26, 500, 2, "mp5navy")
	updated, err := envelope(state, false, now.UnixMilli())
	if err != nil {
		t.Fatal(err)
	}

	victimView := projection(state, 1)
	if victimView.Players[1].VelocityModifier != 50 {
		t.Fatalf("victim self projection must include VelocityModifier=50, got %d", victimView.Players[1].VelocityModifier)
	}
	foundVictimDir := false
	for _, ev := range victimView.Events {
		if ev.Kind == "hit" && ev.Target == 1 && ev.Dir == 1 {
			foundVictimDir = true
		}
	}
	if !foundVictimDir {
		t.Fatalf("victim projection must receive hit event with dir=1, events=%+v", victimView.Events)
	}

	for _, observer := range []int{0, 2, -1} {
		otherView := projection(state, observer)
		if otherView.Players[1].VelocityModifier != 0 {
			t.Fatalf("observer %d must not receive victim VelocityModifier, got %d", observer, otherView.Players[1].VelocityModifier)
		}
		for _, ev := range otherView.Events {
			if ev.Kind == "hit" && ev.Dir != 0 {
				t.Fatalf("observer %d must not receive hit event dir, got %d", observer, ev.Dir)
			}
		}
	}

	decoded, err := decodeViewState(updated)
	if err != nil {
		t.Fatal(err)
	}
	if decoded.World.Players[1].VelocityModifier != 50 {
		t.Fatalf("decodeViewState lost VelocityModifier, got %d", decoded.World.Players[1].VelocityModifier)
	}

	first, err := streamView(updated, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	state.World.Frame++
	state.World.Players[1].VelocityModifier = 51
	updated2, err := envelope(state, false, now.UnixMilli()+10)
	if err != nil {
		t.Fatal(err)
	}
	second, err := streamView(updated2, 1, first.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(second.Data)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Schema      int `json:"schema"`
		Collections map[string]struct {
			Upsert []struct {
				ID    int `json:"id"`
				Patch *struct {
					Values map[string]json.RawMessage `json:"values"`
				} `json:"patch"`
			} `json:"upsert"`
		} `json:"collections"`
	}
	if err := json.Unmarshal(raw, &packet); err != nil {
		t.Fatal(err)
	}
	if packet.Schema != 2 {
		t.Fatalf("expected delta schema 2, got %d", packet.Schema)
	}
	patchedVelMod := false
	for _, entry := range packet.Collections["players"].Upsert {
		if entry.ID == 1 && entry.Patch != nil && string(entry.Patch.Values["velocityModifier"]) == "51" {
			patchedVelMod = true
		}
	}
	if !patchedVelMod {
		t.Fatalf("expected delta patch to include velocityModifier=51, got %s", string(raw))
	}
}
