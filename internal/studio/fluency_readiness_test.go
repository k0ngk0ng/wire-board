package studio

import "testing"

func markFluencyReady(report *FluencyReport) {
	for index := range report.Cases {
		report.Cases[index].Recoveries = []int64{}
		report.Cases[index].InitialRecoveries = []int64{}
		for frame := range report.Cases[index].Frames {
			ready := true
			report.Cases[index].Frames[frame].Enabled = &ready
		}
	}
	report.Samples = report.SampleDigest()
}

func TestFluencyContinuousReadiness(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*FluencyReport)
		reject bool
	}{
		{name: "stable", change: func(*FluencyReport) {}},
		{name: "missing-frame-readiness", change: func(r *FluencyReport) { r.Cases[0].Frames[123].Enabled = nil }, reject: true},
		{name: "disabled-frame", change: func(r *FluencyReport) { ready := false; r.Cases[0].Frames[123].Enabled = &ready }, reject: true},
		{name: "recovery-during-gameplay", change: func(r *FluencyReport) { r.Cases[0].Recoveries = []int64{3000000} }, reject: true},
		{name: "initial-recovery-before-measurement", change: func(r *FluencyReport) {
			r.Cases[0].StartUS = 200000
			r.Cases[0].EndUS += 200000
			for i := range r.Cases[0].Frames {
				r.Cases[0].Frames[i].AtUS += 200000
			}
			for i := range r.Cases[0].World {
				r.Cases[0].World[i].AtUS += 200000
			}
			for i := range r.Cases[0].Network {
				r.Cases[0].Network[i].AtUS += 200000
			}
			r.Cases[0].InitialRecoveries = []int64{100000}
		}},
		{name: "initial-recovery-hidden-in-measurement", change: func(r *FluencyReport) { r.Cases[0].InitialRecoveries = []int64{1000000} }, reject: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			p, out, report := fluencyFixture()
			markFluencyReady(report)
			test.change(report)
			report.Samples = report.SampleDigest()
			err := ValidateFluency(p, out, report)
			if (err != nil) != test.reject {
				t.Fatal(err)
			}
		})
	}
}
