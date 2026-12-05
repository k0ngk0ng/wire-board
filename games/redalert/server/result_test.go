package redalert

import (
	"reflect"
	"testing"
)

func TestTeamResultBoundaries(t *testing.T) {
	cases := []struct {
		name      string
		teams     []int
		alive     int
		ranks     []int
		winners   []int
		wantRanks []int
		draw      bool
		pending   bool
	}{
		{name: "two teams alive", teams: []int{0, 0, 1, 1}, alive: 15, ranks: []int{0, 0, 0, 0}, pending: true},
		{name: "free for all", teams: []int{0, 1, 2}, alive: 4, ranks: []int{3, 2, 0}, winners: []int{2}, wantRanks: []int{3, 2, 1}},
		{name: "allied survivors", teams: []int{0, 0, 1, 1}, alive: 3, ranks: []int{0, 0, 4, 3}, winners: []int{0, 1}, wantRanks: []int{1, 1, 3, 3}},
		{name: "defeated ally wins with team", teams: []int{0, 0, 1, 1}, alive: 1, ranks: []int{0, 4, 3, 2}, winners: []int{0, 1}, wantRanks: []int{1, 1, 3, 3}},
		{name: "unequal teams", teams: []int{0, 0, 0, 1, 2}, alive: 1, ranks: []int{0, 5, 4, 2, 3}, winners: []int{0, 1, 2}, wantRanks: []int{1, 1, 1, 4, 5}},
		{name: "mutual destruction", teams: []int{0, 0, 1, 1}, alive: 0, ranks: []int{4, 3, 2, 1}, winners: []int{}, wantRanks: []int{1, 1, 1, 1}, draw: true},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			result := finishResult(state{Players: len(test.teams), Teams: test.teams, Alive: test.alive, Ranks: test.ranks})
			if test.pending {
				if result != nil {
					t.Fatal("unfinished team game ended")
				}
				return
			}
			if result == nil || result.Draw != test.draw || !reflect.DeepEqual(result.Winners, test.winners) || !reflect.DeepEqual(result.Ranks, test.wantRanks) {
				t.Fatalf("wrong team outcome: %+v", result)
			}
		})
	}
}
