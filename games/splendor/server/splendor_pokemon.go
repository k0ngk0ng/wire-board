package splendor

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

const SplendorPokemonCatalogue = "wire-board-pokemon-v1"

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

type pokemonFamily struct {
	color      int
	stage1ID   string
	stage1Name string
	stage2ID   string
	stage2Name string
	stage3ID   string
	stage3Name string
}

var splendorPokemonBallNames = [...]string{"巢穴球（绿）", "纪念球（白）", "超级球（蓝）", "高级球（黑）", "精灵球（红）", "大师球"}

func (c Card) gemPokemonUnreservable() bool {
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

func rotateCost(base [5]int, shift int) []int {
	out := make([]int, 5)
	for i := 0; i < 5; i++ {
		out[(i+shift)%5] = base[i]
	}
	return out
}

func evolveCostFor(color int, need int) []int {
	cost := make([]int, 5)
	cost[color] = need
	return cost
}

func splendorPokemonDecks() [][]Card {
	families := []pokemonFamily{
		{0, "bulbasaur", "妙蛙种子", "ivysaur", "妙蛙草", "venusaur", "妙蛙花"},
		{0, "caterpie", "绿毛虫", "metapod", "铁甲蛹", "butterfree", "巴大蝶"},
		{1, "pidgey", "波波", "pidgeotto", "比比鸟", "pidgeot", "大比鸟"},
		{1, "igglybuff", "宝宝丁", "jigglypuff", "胖丁", "wigglytuff", "胖可丁"},
		{2, "squirtle", "杰尼龟", "wartortle", "卡咪龟", "blastoise", "水箭龟"},
		{2, "dratini", "迷你龙", "dragonair", "哈克龙", "dragonite", "快龙"},
		{3, "pichu", "皮丘", "pikachu", "皮卡丘", "raichu", "雷丘"},
		{3, "gastly", "鬼斯", "haunter", "鬼斯通", "gengar", "耿鬼"},
		{4, "charmander", "小火龙", "charmeleon", "火恐龙", "charizard", "喷火龙"},
		{4, "machop", "腕力", "machoke", "豪力", "machamp", "怪力"},
	}

	tier1Costs := [][5]int{
		{0, 1, 1, 1, 0},
		{0, 0, 2, 1, 0},
		{0, 1, 1, 1, 1},
		{0, 0, 0, 4, 0},
	}
	tier1Points := []int{0, 0, 0, 1}

	tier2Costs := [][5]int{
		{0, 2, 2, 2, 0},
		{0, 3, 2, 0, 2},
		{0, 0, 5, 0, 0},
	}
	tier2Points := []int{1, 2, 3}

	tier3Costs := [][5]int{
		{0, 3, 3, 3, 2},
		{3, 0, 0, 3, 6},
	}
	tier3Points := []int{4, 5}

	decks := make([][]Card, 5)
	nextID := 1

	for famIdx, fam := range families {
		shift := (fam.color + famIdx%2) % 5
		for v := 0; v < 4; v++ {
			decks[0] = append(decks[0], Card{
				ID:          nextID,
				Tier:        1,
				Points:      tier1Points[v],
				Color:       fam.color,
				Cost:        rotateCost(tier1Costs[v], shift+v),
				PokemonID:   fam.stage1ID,
				PokemonName: fam.stage1Name,
				EvolvesTo:   fam.stage2ID,
				EvolveCost:  evolveCostFor(fam.color, 3),
			})
			nextID++
		}
	}

	for famIdx, fam := range families {
		shift := (fam.color + famIdx%2) % 5
		for v := 0; v < 3; v++ {
			decks[1] = append(decks[1], Card{
				ID:          nextID,
				Tier:        2,
				Points:      tier2Points[v],
				Color:       fam.color,
				Cost:        rotateCost(tier2Costs[v], shift+v),
				PokemonID:   fam.stage2ID,
				PokemonName: fam.stage2Name,
				EvolvesTo:   fam.stage3ID,
				EvolveCost:  evolveCostFor(fam.color, 4),
			})
			nextID++
		}
	}

	for famIdx, fam := range families {
		shift := (fam.color + famIdx%2) % 5
		for v := 0; v < 2; v++ {
			decks[2] = append(decks[2], Card{
				ID:          nextID,
				Tier:        3,
				Points:      tier3Points[v],
				Color:       fam.color,
				Cost:        rotateCost(tier3Costs[v], shift+v),
				PokemonID:   fam.stage3ID,
				PokemonName: fam.stage3Name,
			})
			nextID++
		}
	}

	rares := []struct {
		color  int
		points int
		id     string
		name   string
		cost   []int
	}{
		{0, 3, "scyther", "飞天螳螂", []int{0, 2, 2, 2, 2}},
		{1, 4, "snorlax", "卡比兽", []int{2, 0, 2, 2, 2}},
		{2, 3, "lapras", "拉普拉斯", []int{2, 2, 0, 2, 2}},
		{3, 4, "aerodactyl", "化石翼龙", []int{2, 2, 2, 0, 2}},
		{4, 4, "arcanine", "风速狗", []int{2, 2, 2, 2, 0}},
	}
	for _, r := range rares {
		decks[3] = append(decks[3], Card{
			ID:          nextID,
			Tier:        4,
			Points:      r.points,
			Color:       r.color,
			BonusCount:  2,
			Cost:        r.cost,
			PokemonID:   r.id,
			PokemonName: r.name,
			Rarity:      GemPokemonRare,
		})
		nextID++
	}

	legendaries := []struct {
		color int
		id    string
		name  string
		cost  []int
	}{
		{0, "rayquaza", "烈空坐", []int{0, 3, 3, 2, 2}},
		{1, "mew", "梦幻", []int{2, 0, 3, 3, 2}},
		{2, "articuno", "急冻鸟", []int{2, 2, 0, 3, 3}},
		{3, "mewtwo", "超梦", []int{3, 2, 2, 0, 3}},
		{4, "moltres", "火焰鸟", []int{3, 3, 2, 2, 0}},
	}
	for _, leg := range legendaries {
		decks[4] = append(decks[4], Card{
			ID:          nextID,
			Tier:        5,
			Points:      5,
			Color:       leg.color,
			BonusCount:  2,
			Cost:        leg.cost,
			PokemonID:   leg.id,
			PokemonName: leg.name,
			Rarity:      GemPokemonLegendary,
		})
		nextID++
	}

	return decks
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
				if target.ID > 0 && target.PokemonID == owned.EvolvesTo {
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
