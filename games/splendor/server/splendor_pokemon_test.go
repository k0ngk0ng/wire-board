package splendor

import (
	"testing"
)

func TestSplendorPokemonNormalizeOptions(t *testing.T) {
	opts, err := NormalizeSplendorOptions(SplendorOptions{
		Pokemon:      true,
		Cities:       true,
		Orient:       true,
		TradingPosts: true,
		Strongholds:  true,
		ExtraNobles:  true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !opts.Pokemon || opts.Rules != SplendorExpansionRules {
		t.Fatalf("expected pokemon rules active, got %+v", opts)
	}
	if opts.Cities || opts.Orient || opts.TradingPosts || opts.Strongholds || opts.ExtraNobles {
		t.Fatalf("expected classic expansion flags cleared in pokemon mode, got %+v", opts)
	}
}

func TestSplendorPokemonOfficialCatalogIntegrity(t *testing.T) {
	decks := splendorPokemonAllPools()
	wantCounts := []int{35, 30, 15, 10, 10}
	if len(decks) != 5 {
		t.Fatalf("expected 5 pools, got %d", len(decks))
	}
	namesByTier := make([]map[string]bool, 5)
	seenCode := map[string]bool{}
	for tier, pool := range decks {
		if len(pool) != wantCounts[tier] {
			t.Fatalf("tier %d pool count got %d want %d", tier, len(pool), wantCounts[tier])
		}
		namesByTier[tier] = map[string]bool{}
		colorCounts := [5]int{}
		for _, c := range pool {
			if c.PokemonID == "" || c.PokemonName == "" {
				t.Fatalf("missing pokemon id or name: %+v", c)
			}
			if seenCode[c.PokemonID] {
				t.Fatalf("duplicate pokemon card code %q", c.PokemonID)
			}
			seenCode[c.PokemonID] = true
			if c.Color < 0 || c.Color >= 5 || len(c.Cost) != 5 {
				t.Fatalf("invalid color/cost on %s: %+v", c.PokemonID, c)
			}
			colorCounts[c.Color]++
			namesByTier[tier][c.PokemonName] = true
			if tier == 3 {
				if c.Rarity != GemPokemonRare || c.Points != 0 || c.gemBonus() != 2 || !c.gemPokemonNeedsMaster() {
					t.Fatalf("rare card %s must be 0 VP, +2 bonus, require master ball: %+v", c.PokemonID, c)
				}
			}
			if tier == 4 {
				if c.Rarity != GemPokemonLegendary || c.Points != 2 || c.gemBonus() != 2 || !c.gemPokemonNeedsMaster() {
					t.Fatalf("legendary card %s must be 2 VP, +2 bonus, require master ball: %+v", c.PokemonID, c)
				}
			}
		}
		if tier >= 3 {
			for color, cnt := range colorCounts {
				if cnt != 2 {
					t.Fatalf("tier %d color %d expected 2 cards in full pool, got %d", tier, color, cnt)
				}
			}
		}
	}
	for tier := 0; tier < 2; tier++ {
		for _, c := range decks[tier] {
			if c.EvolvesTo == "" {
				t.Fatalf("tier %d card %s (%s) missing evolvesTo", tier+1, c.PokemonID, c.PokemonName)
			}
			if !namesByTier[tier+1][c.EvolvesTo] {
				t.Fatalf("tier %d card %s evolvesTo %q not found in tier %d", tier+1, c.PokemonID, c.EvolvesTo, tier+2)
			}
			if len(c.EvolveCost) != 5 || sum(c.EvolveCost) <= 0 {
				t.Fatalf("tier %d card %s invalid evolveCost %v", tier+1, c.PokemonID, c.EvolveCost)
			}
		}
	}
}

func TestSplendorPokemonSetup(t *testing.T) {
	for players := 2; players <= 4; players++ {
		s, err := NewSplendor(players, SplendorOptions{Pokemon: true})
		if err != nil {
			t.Fatalf("players=%d: %v", players, err)
		}
		g := s.Splendor
		if !g.Options.Pokemon || g.Catalog != SplendorPokemonCatalogue {
			t.Fatalf("players=%d: unexpected options/catalog %+v %q", players, g.Options, g.Catalog)
		}
		if len(g.Nobles) != 0 || len(g.Cities) != 0 {
			t.Fatalf("players=%d: expected no nobles or cities, got %d %d", players, len(g.Nobles), len(g.Cities))
		}
		if len(g.Market) != 5 || len(g.Decks) != 5 {
			t.Fatalf("players=%d: expected 5 rows (3 tiers + rare + legendary), got %d/%d", players, len(g.Market), len(g.Decks))
		}
		wantDecks := []int{31, 26, 11, 4, 4}
		wantMarket := []int{4, 4, 4, 1, 1}
		for i := range wantDecks {
			if len(g.Decks[i]) != wantDecks[i] || len(g.Market[i]) != wantMarket[i] {
				t.Fatalf("players=%d row=%d: got deck=%d market=%d want %d/%d", players, i, len(g.Decks[i]), len(g.Market[i]), wantDecks[i], wantMarket[i])
			}
		}
		for row := 3; row <= 4; row++ {
			seenColors := [5]int{}
			for _, c := range append(append([]Card{}, g.Market[row]...), g.Decks[row]...) {
				seenColors[c.Color]++
			}
			for color, cnt := range seenColors {
				if cnt != 1 {
					t.Fatalf("players=%d row=%d color=%d expected 1 balanced card per color, got %d", players, row, color, cnt)
				}
			}
		}
		wantBalls := 7
		if players < 4 {
			wantBalls = players + 2
		}
		for c := 0; c < 5; c++ {
			if g.Bank[c] != wantBalls {
				t.Fatalf("players=%d color=%d: got %d want %d", players, c, g.Bank[c], wantBalls)
			}
		}
		if g.Bank[5] != 5 {
			t.Fatalf("players=%d: expected 5 master balls, got %d", players, g.Bank[5])
		}
		if g.Market[3][0].Rarity != GemPokemonRare || g.Market[3][0].Points != 0 || g.Market[3][0].gemBonus() != 2 {
			t.Fatalf("expected rare card with 0 points and double bonus, got %+v", g.Market[3][0])
		}
		if g.Market[4][0].Rarity != GemPokemonLegendary || g.Market[4][0].Points != 2 || g.Market[4][0].gemBonus() != 2 {
			t.Fatalf("expected legendary card with 2 points and double bonus, got %+v", g.Market[4][0])
		}
		view := s.View(s.Turn)
		sv := view["splendor"].(map[string]any)
		rem := sv["remaining"].([]int)
		if len(rem) != 5 {
			t.Fatalf("expected 5 remaining counts in view, got %d", len(rem))
		}
	}
}

func TestSplendorPokemonRareAndLegendaryRules(t *testing.T) {
	s, err := NewSplendor(2, SplendorOptions{Pokemon: true})
	if err != nil {
		t.Fatal(err)
	}
	g := s.Splendor
	turn := s.Turn
	rareCard := g.Market[3][0]
	legendaryCard := g.Market[4][0]

	if err := s.Apply(turn, Action{Type: "reserve", Card: rareCard.ID}); err == nil {
		t.Fatal("expected reserving rare pokemon to fail")
	}
	if err := s.Apply(turn, Action{Type: "reserve", Card: legendaryCard.ID}); err == nil {
		t.Fatal("expected reserving legendary pokemon to fail")
	}
	if err := s.Apply(turn, Action{Type: "reserve", Tier: 4}); err == nil {
		t.Fatal("expected blind reserving rare deck to fail")
	}
	if err := s.Apply(turn, Action{Type: "reserve", Tier: 5}); err == nil {
		t.Fatal("expected blind reserving legendary deck to fail")
	}

	p := &g.Players[turn]
	p.Bonus = []int{6, 6, 6, 6, 6}
	p.Tokens = []int{2, 2, 2, 2, 2, 0}
	if err := s.Apply(turn, Action{Type: "buy", Card: rareCard.ID}); err == nil {
		t.Fatal("expected buying rare without master ball to fail even with full bonuses")
	}
	if err := s.Apply(turn, Action{Type: "buy", Card: legendaryCard.ID}); err == nil {
		t.Fatal("expected buying legendary without master ball to fail even with full bonuses")
	}

	rareTrial := clone(*s)
	rareTrial.Splendor.Players[turn].Tokens[5] = 1
	rareTrial.Splendor.Bank[5] = 4
	if err := rareTrial.Apply(turn, Action{Type: "buy", Card: rareCard.ID}); err != nil {
		t.Fatalf("expected buying rare with 1 master ball to succeed: %v", err)
	}
	rp := &rareTrial.Splendor.Players[turn]
	if rp.Tokens[5] != 0 || rareTrial.Splendor.Bank[5] != 5 || rp.Score != 0 || rp.Bonus[rareCard.Color] != 8 {
		t.Fatalf("expected rare to spend 1 master ball, grant 0 VP and +2 bonus, got score=%d tokens=%v bonus=%v", rp.Score, rp.Tokens, rp.Bonus)
	}

	p.Tokens[5] = 1
	g.Bank[5] = 4
	if err := s.Apply(turn, Action{Type: "buy", Card: legendaryCard.ID}); err != nil {
		t.Fatalf("expected buying legendary with 1 master ball to succeed: %v", err)
	}
	g = s.Splendor
	p = &g.Players[turn]
	if p.Tokens[5] != 0 || g.Bank[5] != 5 {
		t.Fatalf("expected 1 master ball spent back to bank, got player=%d bank=%d", p.Tokens[5], g.Bank[5])
	}
	if p.Score != 2 || len(g.Market[4]) != 1 || g.Market[4][0].ID == legendaryCard.ID || len(g.Decks[4]) != 3 {
		t.Fatalf("expected legendary refilled and 2 points awarded, got score=%d slot=%+v deck=%d", p.Score, g.Market[4], len(g.Decks[4]))
	}
	if p.Bonus[legendaryCard.Color] != 8 {
		t.Fatalf("expected legendary double bonus +2 (6 -> 8), got %d", p.Bonus[legendaryCard.Color])
	}
}

func TestSplendorPokemonEvolutionAndSkip(t *testing.T) {
	s, err := NewSplendor(2, SplendorOptions{Pokemon: true})
	if err != nil {
		t.Fatal(err)
	}
	g := s.Splendor
	turn := s.Turn
	baseCard := Card{
		ID:          901,
		Tier:        1,
		Points:      1,
		Color:       2,
		Cost:        []int{0, 2, 0, 3, 0},
		PokemonID:   "s1_01",
		PokemonName: "小火龙",
		EvolvesTo:   "火恐龙",
		EvolveCost:  []int{3, 0, 0, 0, 0},
	}
	stageTwo := Card{
		ID:          902,
		Tier:        2,
		Points:      3,
		Color:       2,
		Cost:        []int{4, 0, 0, 4, 1},
		PokemonID:   "s2_12",
		PokemonName: "火恐龙",
		EvolvesTo:   "喷火龙",
		EvolveCost:  []int{0, 0, 0, 0, 4},
	}
	g.Market[1] = []Card{stageTwo}

	p := &g.Players[turn]
	p.Cards = []Card{baseCard}
	p.Bonus = []int{1, 0, 1, 0, 0}
	p.Score = 1
	p.Tokens = []int{3, 0, 0, 0, 0, 0}

	if err := s.Apply(turn, Action{Type: "take", Tokens: []int{0, 1, 1, 1, 0, 0}}); err != nil {
		t.Fatal(err)
	}
	if s.Phase != "turn" {
		t.Fatalf("ball tokens alone must not satisfy evolution bonus requirement, got phase=%s", s.Phase)
	}

	s.Turn = turn
	s.Phase = "turn"
	g = s.Splendor
	p = &g.Players[turn]
	p.Bonus = []int{3, 0, 1, 0, 0}
	p.Tokens = []int{0, 0, 0, 0, 0, 0}

	skipTrial := clone(*s)
	if err := skipTrial.Apply(turn, Action{Type: "take", Tokens: []int{1, 1, 1, 0, 0, 0}}); err != nil {
		t.Fatal(err)
	}
	if skipTrial.Phase != "gem_evolve" {
		t.Fatalf("expected gem_evolve phase when bonus matches, got %s", skipTrial.Phase)
	}
	if err := skipTrial.Apply(turn, Action{Type: "gem_evolve_skip"}); err != nil {
		t.Fatalf("expected gem_evolve_skip to succeed: %v", err)
	}
	if skipTrial.Phase != "turn" || skipTrial.Turn == turn || skipTrial.Splendor.Players[turn].Evolutions != 0 {
		t.Fatalf("skip should advance turn without evolving, got phase=%s turn=%d evos=%d", skipTrial.Phase, skipTrial.Turn, skipTrial.Splendor.Players[turn].Evolutions)
	}

	if err := s.Apply(turn, Action{Type: "take", Tokens: []int{1, 1, 1, 0, 0, 0}}); err != nil {
		t.Fatal(err)
	}
	if s.Phase != "gem_evolve" {
		t.Fatalf("expected gem_evolve phase, got %s", s.Phase)
	}
	view := s.View(turn)["splendor"].(map[string]any)
	evolveChoices, ok := view["evolveChoices"].([]GemEvolveChoice)
	if !ok || len(evolveChoices) != 1 {
		t.Fatalf("expected 1 evolveChoice in view, got %+v", view["evolveChoices"])
	}
	tokensBefore := append([]int{}, s.Splendor.Players[turn].Tokens...)
	if err := s.Apply(turn, Action{Type: "gem_evolve", Card: stageTwo.ID, Target: baseCard.ID}); err != nil {
		t.Fatalf("expected gem_evolve to succeed: %v", err)
	}
	g = s.Splendor
	p = &g.Players[turn]
	if s.Phase != "turn" || s.Turn == turn {
		t.Fatalf("expected turn to advance after single evolution, got phase=%s turn=%d", s.Phase, s.Turn)
	}
	if p.Evolutions != 1 || len(p.Evolved) != 1 || p.Evolved[0].ID != baseCard.ID {
		t.Fatalf("expected base card tucked under trainer, got evolutions=%d evolved=%+v", p.Evolutions, p.Evolved)
	}
	if p.Score != 3 || p.Bonus[2] != 1 {
		t.Fatalf("expected evolved card points/bonus replacing tucked card (score 1->3, blue bonus 1->1), got score=%d bonus=%v", p.Score, p.Bonus)
	}
	for c := range tokensBefore {
		if p.Tokens[c] != tokensBefore[c] {
			t.Fatalf("evolution must be free without spending balls, color=%d before=%d after=%d", c, tokensBefore[c], p.Tokens[c])
		}
	}
	if g.Market[1][0].ID == stageTwo.ID {
		t.Fatal("expected evolved market slot to refill")
	}
}

func TestSplendorPokemonVictoryThresholdAndTiebreaker(t *testing.T) {
	s, err := NewSplendor(2, SplendorOptions{Pokemon: true})
	if err != nil {
		t.Fatal(err)
	}
	g := s.Splendor
	first := g.StartPlayer
	second := 1 - first
	s.Turn = first

	g.Players[first].Score = 17
	s.gemNext()
	if g.LastRound || s.Finished {
		t.Fatal("17 points must not trigger last round in pokemon mode (requires 18)")
	}

	s.Turn = first
	g.Players[first].Score = 18
	g.Players[first].Evolutions = 1
	g.Players[first].Cards = make([]Card, 4)

	g.Players[second].Score = 18
	g.Players[second].Evolutions = 2
	g.Players[second].Cards = make([]Card, 6)

	s.gemNext()
	if !g.LastRound || s.Finished {
		t.Fatal("18 points should trigger last round without ending before second player acts")
	}
	s.gemNext()
	if !s.Finished {
		t.Fatal("expected game to finish after equal turns")
	}
	if len(s.Winners) != 1 || s.Winners[0] != second {
		t.Fatalf("expected player with more evolutions (%d) to win tiebreaker, got winners=%v", second, s.Winners)
	}
}

func TestSplendorPokemonBotFullGames(t *testing.T) {
	for players := 2; players <= 4; players++ {
		s, err := NewSplendor(players, SplendorOptions{Pokemon: true})
		if err != nil {
			t.Fatal(err)
		}
		initialBank := append([]int{}, s.Splendor.Bank...)
		for step := 0; step < 900 && !s.Finished; step++ {
			a, err := s.BotAction(s.Turn)
			if err != nil {
				t.Fatalf("players=%d step=%d phase=%s: bot action failed: %v", players, step, s.Phase, err)
			}
			if err := s.Apply(s.Turn, a); err != nil {
				t.Fatalf("players=%d step=%d phase=%s action=%+v: apply failed: %v", players, step, s.Phase, a, err)
			}
		}
		if !s.Finished {
			t.Fatalf("players=%d: pokemon bot game did not finish in 900 steps (round=%d scores=%d/%d)", players, s.Round, s.Splendor.Players[0].Score, s.Splendor.Players[1].Score)
		}
		if len(s.Winners) == 0 {
			t.Fatalf("players=%d: expected at least one winner", players)
		}
		winner := s.Splendor.Players[s.Winners[0]]
		if winner.Score < 18 {
			t.Fatalf("players=%d: expected winning score >= 18, got %d", players, winner.Score)
		}
		totals := append([]int{}, s.Splendor.Bank...)
		for _, p := range s.Splendor.Players {
			for c, n := range p.Tokens {
				totals[c] += n
			}
		}
		for c, want := range initialBank {
			if totals[c] != want {
				t.Fatalf("players=%d color=%d: token conservation violated got=%d want=%d", players, c, totals[c], want)
			}
		}
	}
}
