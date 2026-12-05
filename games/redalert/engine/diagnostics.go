package engine

import "context"

type UnitDiagnostic struct {
	ID       int    `json:"id"`
	Owner    int    `json:"owner"`
	Name     string `json:"name"`
	Active   bool   `json:"active"`
	Limbo    bool   `json:"limbo"`
	Strength int    `json:"strength"`
	Mission  int    `json:"mission"`
	Queued   int    `json:"queued"`
	X        int    `json:"x"`
	Y        int    `json:"y"`
	Nav      uint32 `json:"nav"`
	Target   uint32 `json:"target"`
	Tethered bool   `json:"tethered"`
	Ammo     int    `json:"ammo"`
}

func (w *World) DebugUnits(ctx context.Context) ([]UnitDiagnostic, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result []UnitDiagnostic
	err := w.readJSON(ctx, "raWorldDebugUnits", &result, 2097152)
	return result, err
}
