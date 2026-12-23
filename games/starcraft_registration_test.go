package games

import (
	"encoding/json"
	"testing"
)

func TestStarcraftRegistrationSupportsEightSeats(t *testing.T) {
	for _, module := range Modules() {
		if module.ID != "starcraft" {
			continue
		}
		if module.MinPlayers != 2 || module.MaxPlayers != 8 || !module.Realtime || module.BotAction == nil || module.Configure == nil || module.Prepare == nil || module.ReconcileSeats == nil {
			t.Fatal("starcraft registration lacks its complete two-through-eight-seat contract")
		}
		for _, row := range []struct {
			players int
			mapID   string
			valid   bool
		}{{8, "big-game-hunters", true}, {8, "hunters", true}, {4, "lost-temple", true}, {8, "lost-temple", false}, {9, "big-game-hunters", false}} {
			input, err := json.Marshal(map[string]string{"map": row.mapID})
			if err != nil {
				t.Fatal(err)
			}
			output, err := module.Configure(row.players, input)
			if (err == nil) != row.valid {
				t.Fatalf("starcraft map %s at %d seats: %v", row.mapID, row.players, err)
			}
			if !row.valid {
				continue
			}
			var normalized struct {
				Map   string
				Races []string
				Teams []int
			}
			if json.Unmarshal(output, &normalized) != nil || normalized.Map != row.mapID || len(normalized.Races) != row.players || len(normalized.Teams) != row.players {
				t.Fatal("starcraft formal registration lost map, race or team capacity")
			}
		}
		return
	}
	t.Fatal("starcraft is absent from the production composition root")
}
