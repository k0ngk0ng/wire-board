package splendor

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

const SplendorPokemonCatalogue = "splendor-pokemon-official-v2"

const (
	GemPokemonRare      = "rare"
	GemPokemonLegendary = "legendary"
	gemPokemonWinScore  = 18
)

type GemEvolveChoice struct {
	FromID   int    `json:"fromId"`
	ToID     int    `json:"toId"`
	FromName string `json:"fromName"`
	ToName   string `json:"toName"`
	Source   string `json:"source"`
}

type splendorPokemonCatalogEntry struct {
	Code       string `json:"code"`
	Tier       int    `json:"tier"`
	Points     int    `json:"points"`
	Color      int    `json:"color"`
	BonusCount int    `json:"bonusCount,omitempty"`
	Cost       []int  `json:"cost"`
	Name       string `json:"name"`
	Rarity     string `json:"rarity,omitempty"`
	EvolvesTo  string `json:"evolvesTo,omitempty"`
	EvolveCost []int  `json:"evolveCost,omitempty"`
}

var splendorPokemonBallNames = [...]string{"先机球（黄）", "治愈球（粉）", "超级球（蓝）", "高级球（黑）", "精灵球（红）", "大师球"}

func (c Card) gemPokemonUnreservable() bool {
	return c.Rarity == GemPokemonRare || c.Rarity == GemPokemonLegendary
}

func (c Card) gemPokemonNeedsMaster() bool {
	return c.Rarity == GemPokemonRare || c.Rarity == GemPokemonLegendary
}

func splendorTokenSummary(pokemon bool, tokens []int) string {
	names := splendorGemNames
	if pokemon {
		names = splendorPokemonBallNames
	}
	parts := []string{}
	for i, n := range tokens {
		if n > 0 {
			parts = append(parts, fmt.Sprintf("%s×%d", names[i], n))
		}
	}
	return strings.Join(parts, "、")
}

func splendorCardSummaryFor(pokemon bool, c Card) string {
	if !pokemon || c.PokemonName == "" {
		return splendorCardSummary(c)
	}
	prefix := ""
	if c.Rarity == GemPokemonRare {
		prefix = "稀有·"
	} else if c.Rarity == GemPokemonLegendary {
		prefix = "传说·"
	}
	return fmt.Sprintf("%s%s（%d 分，#%d）", prefix, c.PokemonName, c.Points, c.ID)
}

func splendorPokemonAllPools() [][]Card {
	pools := make([][]Card, 5)
	for i, entry := range splendorPokemonCatalog {
		tierIdx := entry.Tier - 1
		if tierIdx < 0 || tierIdx >= 5 {
			continue
		}
		card := Card{
			ID:          i + 1,
			Tier:        entry.Tier,
			Points:      entry.Points,
			Color:       entry.Color,
			BonusCount:  entry.BonusCount,
			Cost:        append([]int{}, entry.Cost...),
			PokemonID:   entry.Code,
			PokemonName: entry.Name,
			Rarity:      entry.Rarity,
			EvolvesTo:   entry.EvolvesTo,
		}
		if len(entry.EvolveCost) == 5 {
			card.EvolveCost = append([]int{}, entry.EvolveCost...)
		}
		pools[tierIdx] = append(pools[tierIdx], card)
	}
	return pools
}

func selectBalancedPokemonPool(pool []Card) []Card {
	byColor := make([][]Card, 5)
	for _, c := range pool {
		if c.Color >= 0 && c.Color < 5 {
			byColor[c.Color] = append(byColor[c.Color], c)
		}
	}
	picked := make([]Card, 0, 5)
	for color := 0; color < 5; color++ {
		if len(byColor[color]) == 0 {
			continue
		}
		shuffle(byColor[color])
		picked = append(picked, byColor[color][0])
	}
	return picked
}

func splendorPokemonDecks() [][]Card {
	pools := splendorPokemonAllPools()
	pools[3] = selectBalancedPokemonPool(pools[3])
	pools[4] = selectBalancedPokemonPool(pools[4])
	return pools
}

func (g *Splendor) installPokemon() {
	decks := splendorPokemonDecks()
	g.Decks = make([][]Card, 5)
	g.Market = make([][]Card, 5)
	for i := 0; i < 5; i++ {
		shuffle(decks[i])
		reveal := 4
		if i >= 3 {
			reveal = 1
		}
		g.Market[i] = append([]Card{}, decks[i][:reveal]...)
		g.Decks[i] = decks[i][reveal:]
	}
	g.Nobles = []Noble{}
	g.Cities = nil
	g.Catalog = SplendorPokemonCatalogue
}

func pokemonBonusMatches(bonus []int, cost []int) bool {
	if len(cost) != 5 {
		return false
	}
	for i, need := range cost {
		if bonus[i] < need {
			return false
		}
	}
	return true
}

func (s *State) gemEvolveChoices() []GemEvolveChoice {
	g := s.Splendor
	if !g.Options.Pokemon {
		return nil
	}
	p := g.Players[s.Turn]
	choices := []GemEvolveChoice{}
	seen := map[[2]int]bool{}
	matchTargets := func(source string, pool []Card) {
		for _, owned := range p.Cards {
			if owned.EvolvesTo == "" || !pokemonBonusMatches(p.Bonus, owned.EvolveCost) {
				continue
			}
			for _, target := range pool {
				if target.ID > 0 && (target.PokemonName == owned.EvolvesTo || target.PokemonID == owned.EvolvesTo) {
					key := [2]int{owned.ID, target.ID}
					if seen[key] {
						continue
					}
					seen[key] = true
					choices = append(choices, GemEvolveChoice{
						FromID:   owned.ID,
						ToID:     target.ID,
						FromName: owned.PokemonName,
						ToName:   target.PokemonName,
						Source:   source,
					})
				}
			}
		}
	}
	for tier := 0; tier < 3 && tier < len(g.Market); tier++ {
		matchTargets("market", g.Market[tier])
	}
	matchTargets("reserved", p.Reserved)
	return choices
}

func (s *State) gemPokemonEvolveAction(a Action) error {
	g := s.Splendor
	p := &g.Players[s.Turn]
	if a.Type == "gem_evolve_skip" {
		s.Log = append(s.Log, fmt.Sprintf("玩家 %d 跳过本回合进化", s.Turn+1))
		s.gemNext()
		return nil
	}
	if a.Type != "gem_evolve" {
		return errors.New("请先选择一只宝可梦进化，或跳过进化")
	}
	choices := s.gemEvolveChoices()
	matchedIdx := -1
	for i, ch := range choices {
		if ch.ToID == a.Card && (a.Target == 0 || ch.FromID == a.Target) {
			matchedIdx = i
			break
		}
	}
	if matchedIdx < 0 {
		return errors.New("该宝可梦尚未满足进化条件")
	}
	choice := choices[matchedIdx]
	ownedIdx := slices.IndexFunc(p.Cards, func(c Card) bool { return c.ID == choice.FromID })
	if ownedIdx < 0 {
		return errors.New("未找到进化前的宝可梦")
	}
	var target Card
	src := "market"
	rowIdx, slotIdx := -1, -1
	if choice.Source == "reserved" {
		src = "reserved"
		slotIdx = slices.IndexFunc(p.Reserved, func(c Card) bool { return c.ID == choice.ToID })
		if slotIdx < 0 {
			return errors.New("预留区中未找到该进化宝可梦")
		}
		target = p.Reserved[slotIdx]
		p.Reserved = append(p.Reserved[:slotIdx], p.Reserved[slotIdx+1:]...)
	} else {
		for r := 0; r < 3 && r < len(g.Market); r++ {
			for slot, c := range g.Market[r] {
				if c.ID == choice.ToID {
					target = c
					rowIdx = r
					slotIdx = slot
					break
				}
			}
			if rowIdx >= 0 {
				break
			}
		}
		if rowIdx < 0 {
			return errors.New("市场中未找到该进化宝可梦")
		}
		if len(g.Decks[rowIdx]) > 0 {
			g.Market[rowIdx][slotIdx] = g.Decks[rowIdx][0]
			g.Decks[rowIdx] = g.Decks[rowIdx][1:]
		} else {
			g.Market[rowIdx] = append(g.Market[rowIdx][:slotIdx], g.Market[rowIdx][slotIdx+1:]...)
		}
	}

	owned := p.Cards[ownedIdx]
	p.Cards = append(p.Cards[:ownedIdx], p.Cards[ownedIdx+1:]...)
	p.Score -= owned.Points
	if owned.gemBonus() > 0 {
		p.Bonus[owned.Color] -= owned.gemBonus()
	}
	p.Evolved = append(p.Evolved, owned)
	p.Evolutions++
	s.gemAcquireCard(target)

	s.recordSplendorCard(SplendorCardEvent{
		Action: "evolve",
		Source: src,
		Tier:   target.Tier,
		Slot:   slotIdx,
		Card:   &target,
	})
	s.Log = append(s.Log, fmt.Sprintf("玩家 %d 将 %s 免费进化为 %s，当前 %d 分（累计进化 %d 次）", s.Turn+1, owned.PokemonName, target.PokemonName, p.Score, p.Evolutions))
	s.gemNext()
	return nil
}
