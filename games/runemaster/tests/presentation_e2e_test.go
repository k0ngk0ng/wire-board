package runemaster_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestRuneMasterOriginalAnimationFixture(t *testing.T) {
	for seed := int64(1700040000); seed < 1700040020; seed++ {
		module, match, context := start(t, seed)
		for step := 0; step < 15 && match.Result == nil; step++ {
			before := view(t, module, match, 0)
			request, err := module.BotAction(context, match)
			if err != nil {
				t.Fatal(err)
			}
			match, err = module.Apply(context, match, request)
			if err != nil {
				t.Fatal(err)
			}
			after := view(t, module, match, 0)
			if len(after.Event.Frames) != 1 || after.Event.Frames[0].Groups != 1 || after.Phase != "playing" {
				continue
			}
			if os.Getenv("RUNEMASTER_COMPARE") != "1" {
				return
			}
			out := filepath.Join("..", "..", "..", ".local", "runemaster", "original-comparison")
			if err = os.MkdirAll(out, 0755); err != nil {
				t.Fatal(err)
			}
			data, err := json.MarshalIndent(map[string]any{"before": before, "after": after, "action": request, "seed": seed}, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(filepath.Join(out, "fixture.json"), data, 0600); err != nil {
				t.Fatal(err)
			}
			return
		}
	}
	t.Fatal("could not record a natural single-wave match")
}
