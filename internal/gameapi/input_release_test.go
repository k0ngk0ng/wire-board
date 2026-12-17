package gameapi

// Failure inventory: implicit opt-in changes ordinary modules, or a turn-based
// module gains the realtime-only release exception through registration.
import (
	"encoding/json"
	"strings"
	"testing"
)

func TestInputReleaseCapabilityValidation(t *testing.T) {
	m := pausedClockModule()
	m.OnPausedTimer = nil
	if m.IsInputRelease != nil {
		t.Fatal("release capability must be opt-in")
	}
	m.IsInputRelease = func(Context, Match, json.RawMessage) bool { return true }
	if e := m.Validate(); e != nil {
		t.Fatal(e)
	}
	m.Realtime = false
	if e := m.Validate(); e == nil {
		t.Fatal("non-realtime input release capability registered")
	}
	m.IsInputRelease = nil
	if e := m.Validate(); e != nil {
		t.Fatal("ordinary module changed", e)
	}
}

func TestHostControlCapabilityValidation(t *testing.T) {
	m := pausedClockModule()
	m.OnPausedTimer = nil
	m.IsHostControl = func(Context, Match, json.RawMessage) bool { return true }
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	m.Realtime = false
	if m.Validate() == nil {
		t.Fatal("non-realtime host control")
	}
}

func TestPlayerInputCapabilityValidation(t *testing.T) {
	m := pausedClockModule()
	m.OnPausedTimer = nil
	if m.IsPlayerInput != nil {
		t.Fatal("player input classification must be opt-in")
	}
	m.IsPlayerInput = func(Context, Match, json.RawMessage) bool { return true }
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(m)
	if err != nil || strings.Contains(string(encoded), "IsPlayerInput") {
		t.Fatal("private callback exposed in public module", err)
	}
	m.Realtime = false
	if m.Validate() == nil {
		t.Fatal("non-realtime input classifier registered")
	}
	m.IsPlayerInput = nil
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
}
