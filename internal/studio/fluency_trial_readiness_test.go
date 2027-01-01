package studio

import (
	"encoding/json"
	"testing"
)

func trialAuditReport(t *testing.T, report *FluencyReport, edit func(map[string]any)) *FluencyReport {
	t.Helper()
	raw, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	var data map[string]any
	if err = json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	for _, c := range data["cases"].([]any) {
		for _, kind := range []string{"events", "negative"} {
			for _, event := range c.(map[string]any)[kind].([]any) {
				trial := event.(map[string]any)["trial"].(map[string]any)
				for _, field := range []string{"initialRecoveries", "recoveries", "controlInitialRecoveries", "controlRecoveries"} {
					trial[field] = []any{}
				}
				for _, side := range []string{"frames", "control"} {
					for _, frame := range trial[side].([]any) {
						frame.(map[string]any)["enabled"] = true
					}
				}
			}
		}
	}
	edit(data)
	raw, err = json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	var result FluencyReport
	if err = json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	result.Samples = result.SampleDigest()
	return &result
}

func TestFluencyTrialReadinessAfterVisibleResponse(t *testing.T) {
	for _, test := range []struct {
		name   string
		kind   string
		side   string
		field  string
		value  any
		reject bool
	}{
		{name: "stable", kind: "events"},
		{name: "response-then-disabled", kind: "events", side: "frames", field: "enabled", value: false, reject: true},
		{name: "control-disabled", kind: "events", side: "control", field: "enabled", value: false, reject: true},
		{name: "response-then-missing-enabled", kind: "events", side: "frames", field: "enabled", reject: true},
		{name: "negative-disabled", kind: "negative", side: "frames", field: "enabled", value: false, reject: true},
		{name: "negative-control-disabled", kind: "negative", side: "control", field: "enabled", value: false, reject: true},
		{name: "response-then-recovery", kind: "events", field: "recoveries", value: []any{float64(300000)}, reject: true},
		{name: "control-recovery", kind: "events", field: "controlRecoveries", value: []any{float64(300000)}, reject: true},
		{name: "negative-recovery", kind: "negative", field: "recoveries", value: []any{float64(100000)}, reject: true},
		{name: "missing-recovery-audit", kind: "events", field: "recoveries", reject: true},
		{name: "missing-control-recovery-audit", kind: "events", field: "controlRecoveries", reject: true},
		{name: "missing-initial-recovery-audit", kind: "events", field: "initialRecoveries", reject: true},
		{name: "missing-control-initial-audit", kind: "events", field: "controlInitialRecoveries", reject: true},
		{name: "initial-hides-response-recovery", kind: "events", field: "initialRecoveries", value: []any{float64(300000)}, reject: true},
		{name: "initial-boundary", kind: "events", field: "initialRecoveries", value: []any{float64(200000)}, reject: true},
		{name: "initial-before-boundary", kind: "events", field: "initialRecoveries", value: []any{float64(199999)}},
		{name: "initial-negative", kind: "events", field: "initialRecoveries", value: []any{float64(-1)}, reject: true},
		{name: "initial-unordered", kind: "events", field: "initialRecoveries", value: []any{float64(199999), float64(199998)}, reject: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			p, out, report := fluencyFixture()
			r := trialAuditReport(t, report, func(data map[string]any) {
				trial := data["cases"].([]any)[0].(map[string]any)[test.kind].([]any)[0].(map[string]any)["trial"].(map[string]any)
				if test.field == "" {
					return
				}
				if test.side != "" {
					trial = trial[test.side].([]any)[8].(map[string]any)
				}
				if test.value == nil {
					delete(trial, test.field)
				} else {
					trial[test.field] = test.value
				}
			})
			err := ValidateFluency(p, out, r)
			if (err != nil) != test.reject {
				t.Fatalf("trial readiness reject=%v, got %v", test.reject, err)
			}
		})
	}
}
