package studio

import "testing"

func TestStudioRealtimeDeadlineCapabilitySurvivesTrustedWASIBridge(t *testing.T) {
	for _, sample := range []struct {
		mode string
		want bool
	}{{"deadline-enabled", true}, {"deadline-disabled", false}, {"deadline-legacy", false}} {
		t.Run(sample.mode, func(t *testing.T) {
			program := buildAtomicInputGuest(t, sample.mode)
			spec := atomicInputSpec()
			spec.Prediction = true
			instance, err := Load(t.Context(), spec, Output{Digest: Digest(program), Program: program, Browser: []byte{0, 97, 115, 109, 1, 0, 0, 0}})
			if err != nil {
				t.Fatal(err)
			}
			defer instance.Close()
			if instance.Module.RealtimeDeadlineFrames != sample.want {
				t.Fatal("deadline capability changed", instance.Module.RealtimeDeadlineFrames, sample.want)
			}
			slot := &Slot{}
			slot.Activate(instance)
			if slot.Module().RealtimeDeadlineFrames != sample.want {
				t.Fatal("slot lost deadline capability")
			}
		})
	}
}
