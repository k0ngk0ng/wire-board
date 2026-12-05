package redalert

import (
	"sort"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type resultTeam struct {
	id      int
	best    int
	members []int
}

func finishResult(s state) *gameapi.Result {
	aliveTeams := map[int]bool{}
	for seat, team := range s.Teams {
		if s.Alive&(1<<uint(seat)) != 0 {
			aliveTeams[team] = true
		}
	}
	if len(aliveTeams) > 1 {
		return nil
	}
	ranks := make([]int, s.Players)
	if len(aliveTeams) == 0 {
		for seat := range ranks {
			ranks[seat] = 1
		}
		return &gameapi.Result{Draw: true, Ranks: ranks, Winners: []int{}}
	}
	groups := map[int]*resultTeam{}
	winner := -1
	for team := range aliveTeams {
		winner = team
	}
	for seat, team := range s.Teams {
		group := groups[team]
		if group == nil {
			group = &resultTeam{id: team, best: s.Players + 1}
			groups[team] = group
		}
		group.members = append(group.members, seat)
		rank := s.Ranks[seat]
		if team == winner {
			rank = 0
		}
		if rank < group.best {
			group.best = rank
		}
	}
	ordered := make([]*resultTeam, 0, len(groups))
	teamGame := false
	for _, group := range groups {
		ordered = append(ordered, group)
		teamGame = teamGame || len(group.members) > 1
	}
	sort.Slice(ordered, func(left, right int) bool {
		if ordered[left].best == ordered[right].best {
			return ordered[left].id < ordered[right].id
		}
		return ordered[left].best < ordered[right].best
	})
	place := 1
	for _, group := range ordered {
		for _, seat := range group.members {
			ranks[seat] = place
		}
		place += len(group.members)
	}
	return &gameapi.Result{Ranks: ranks, Winners: append([]int(nil), groups[winner].members...), Team: teamGame}
}
