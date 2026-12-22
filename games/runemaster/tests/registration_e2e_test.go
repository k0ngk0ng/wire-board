package runemaster_test

import (
	"encoding/json"
	"testing"

	"github.com/k0ngk0ng/wire-board/games"
)

func TestRuneMasterProductionRegistration(t *testing.T) {
	count := 0
	for _, module := range games.Modules() {
		if module.ID != "runemaster" {
			continue
		}
		count++
		if module.Name != "符文大师" || module.MinPlayers != 1 || module.MaxPlayers != 1 || module.Realtime || module.BotAction == nil || module.Reclaim == nil {
			t.Fatal("incomplete original RuneMaster single-player registration")
		}
		if err := module.Validate(); err != nil {
			t.Fatal(err)
		}
		if _, err := module.Configure(1, json.RawMessage(`{}`)); err != nil {
			t.Fatal(err)
		}
		for _, count := range []int{0, 2, 4} {
			if _, err := module.Configure(count, json.RawMessage(`{}`)); err == nil {
				t.Fatal("accepted unsupported player count", count)
			}
		}
	}
	if count != 1 {
		t.Fatal("expected exactly one original RuneMaster module", count)
	}
}
