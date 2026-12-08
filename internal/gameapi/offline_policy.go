package gameapi

import "errors"

func (m Module) validateOfflinePolicy() error {
	if m.PauseWhenOffline && (!m.Realtime || !m.SupportsSave || m.Restore == nil || m.MinPlayers != 1 || m.MaxPlayers != 1 || m.RatingPolicy != "") {
		return errors.New("offline suspension requires single-player noncompetitive realtime save and restore support")
	}
	if m.OnAutomationChange != nil && !m.Realtime {
		return errors.New("automation scheduling requires a realtime module")
	}
	return nil
}
