package gameapi

import (
	"reflect"
	"testing"
)

func TestPauseWhenOfflineRegistrationContract(t *testing.T) {
	m := pausedClockModule()
	m.OnPausedTimer = nil
	m.SupportsSave = true
	m.ResumeSaved = func(_ Context, g Match) (Match, error) { return g, nil }
	m.Restore = m.ResumeSaved
	field := reflect.ValueOf(&m).Elem().FieldByName("PauseWhenOffline")
	if !field.IsValid() || field.Kind() != reflect.Bool {
		t.Fatal("single-player offline suspension capability is missing")
	}
	field.SetBool(true)
	m.MinPlayers, m.MaxPlayers = 1, 1
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*Module){
		func(m *Module) { m.MaxPlayers = 2 },
		func(m *Module) { m.SupportsSave = false; m.ResumeSaved = nil },
		func(m *Module) { m.Restore = nil },
		func(m *Module) { m.Realtime = false },
		func(m *Module) { m.RatingPolicy = RatingCoopCampaignV1 },
	} {
		bad := m
		mutate(&bad)
		if bad.Validate() == nil {
			t.Fatal("unsupported module admitted offline suspension")
		}
	}
}

func TestAutomationChangeHookRequiresRealtime(t *testing.T) {
	m := pausedClockModule()
	field := reflect.ValueOf(&m).Elem().FieldByName("OnAutomationChange")
	if !field.IsValid() {
		t.Fatal("automation scheduling callback is missing")
	}
	hook := func(_ Context, g Match) (Match, error) { return g, nil }
	if field.Type() != reflect.TypeOf(hook) {
		t.Fatal("unexpected automation callback contract")
	}
	field.Set(reflect.ValueOf(hook))
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	m.Realtime, m.OnPausedTimer = false, nil
	if m.Validate() == nil {
		t.Fatal("non-realtime module admitted realtime automation scheduling")
	}
}
