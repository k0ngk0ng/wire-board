package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"net/http"
	"sort"
	"strconv"
	"strings"
)

type MatchPlayer struct {
	Rank        int `json:"rank,omitempty"`
	RatingDelta int `json:"ratingDelta,omitempty"`
	User
	Bot   bool `json:"bot,omitempty"`
	Score *int `json:"score,omitempty"`
	Won   bool `json:"won"`
}
type MatchRecord struct {
	RoomID              string               `json:"roomId,omitempty"`
	RatingPolicy        gameapi.RatingPolicy `json:"ratingPolicy,omitempty"`
	Outcome             string               `json:"outcome,omitempty"`
	UnratedReason       string               `json:"unratedReason,omitempty"`
	Draw                bool                 `json:"draw,omitempty"`
	Cooperative         bool                 `json:"cooperative,omitempty"`
	Details             json.RawMessage      `json:"details,omitempty"`
	Options             json.RawMessage      `json:"options,omitempty"`
	SplendorCatalog     string               `json:"splendorCatalog,omitempty"`
	CatanExpansionRules map[string]string    `json:"catanExpansionRules,omitempty"`
	CatanExpansions     []string             `json:"catanExpansions,omitempty"`
	CatanLayout         string               `json:"catanLayout,omitempty"`
	CatanRules          string               `json:"catanRules,omitempty"`
	CatanScenario       string               `json:"catanScenario,omitempty"`
	CatanOptions        game.CatanOptions    `json:"catanOptions,omitempty"`
	SplendorOptions     game.SplendorOptions `json:"splendorOptions,omitempty"`
	SanguoshaOptions    game.SGOptions       `json:"sanguoshaOptions,omitempty"`
	RailMap             string               `json:"railMap,omitempty"`
	Rated               bool                 `json:"rated"`
	Unrated             bool                 `json:"unrated,omitempty"`
	ID                  string               `json:"id"`
	Room                string               `json:"room"`
	Kind                string               `json:"kind"`
	Status              string               `json:"status"`
	Ended               int64                `json:"ended"`
	Players             []MatchPlayer        `json:"players"`
}

type matchArchive struct {
	MatchRecord
	UnratedWinners []int `json:"unratedWinners,omitempty"`
}

func archiveGame(tx *sql.Tx, r *Room) error {
	if r.Game == nil || (r.Status != "finished" && r.Status != "closed") || len(r.Seats) == 0 {
		return nil
	}
	id := r.MatchID
	if id == "" {
		id = fmt.Sprintf("%s:%d", r.ID, r.SetupVersion)
	}
	record := MatchRecord{RoomID: r.ID, ID: id, Room: r.Name, Kind: r.Kind, RailMap: r.RailMap, SanguoshaOptions: r.SanguoshaOptions, SplendorOptions: r.SplendorOptions, CatanOptions: r.CatanOptions, Status: r.Status, Ended: r.Updated, Players: []MatchPlayer{}}
	if r.Game.Splendor != nil {
		record.SplendorOptions = r.Game.Splendor.Options
		record.SplendorCatalog = r.Game.Splendor.Catalog
	}
	if r.Game.Catan != nil && r.Game.Catan.Seafarers != nil {
		record.CatanScenario = r.Game.Catan.Seafarers.Scenario
		record.CatanLayout = r.Game.Catan.Seafarers.Layout
		record.CatanRules = r.Game.Catan.Seafarers.Rules
	} else if r.Game != nil && r.Game.Catan != nil && r.Game.Catan.BaseSetup != nil {
		record.CatanLayout = r.Game.Catan.BaseSetup.Layout
		record.CatanRules = r.Game.Catan.BaseSetup.Rules
	}
	if g := r.Game.Catan; g != nil {
		record.CatanOptions = g.Options
		if g.Explorer != nil {
			record.CatanOptions.FiveSix = g.Paired != nil
			board := g.Explorer.Board
			record.CatanScenario, record.CatanLayout, record.CatanRules = board.Scenario, board.Layout, board.Rules
			record.CatanExpansions = append(record.CatanExpansions, "explorers_pirates")
			record.CatanExpansionRules = map[string]string{"explorers_pirates": board.Rules}
			if g.Explorer.Helpers != nil {
				record.CatanExpansionRules["explorer_helpers"] = g.Explorer.Helpers.Rules
			}
			if board.TwoKnights != "" {
				record.CatanExpansionRules["explorer_two_knights"] = board.TwoKnights
			}
			if board.IntroRules != "" {
				record.CatanExpansionRules["land_ho"] = board.IntroRules
			}
			if lairs := g.Explorer.Lairs; lairs != nil && lairs.NumberRecipe != "" {
				record.CatanExpansionRules["lair_numbers"] = lairs.NumberRecipe
			}
		}
		if g.Two != nil {
			record.CatanExpansions = append(record.CatanExpansions, "two_player")
			record.CatanExpansionRules = map[string]string{"two_player": g.Two.Rules}
			if g.Two.Seafarers != "" {
				record.CatanExpansionRules["two_seafarers"] = g.Two.Seafarers
			}
			if g.Two.Helpers != "" {
				record.CatanExpansionRules["two_helpers"] = g.Two.Helpers
			}
			if g.Two.Variants != "" {
				record.CatanExpansionRules["two_variants"] = g.Two.Variants
			}
			if g.Two.Knights != "" {
				if g.Two.SeaKnights == "" {
					record.CatanScenario = "cities-knights"
				} else {
					record.CatanExpansionRules["two_seafarers_knights"] = g.Two.SeaKnights
				}
				record.CatanExpansionRules["two_knights"] = g.Two.Knights
			}
			record.CatanRules, record.CatanLayout = g.Two.Rules, "variable"
		}
		if g.Rivers != nil {
			record.CatanScenario = "rivers"
			record.CatanLayout = "variable"
			record.CatanExpansions = append(record.CatanExpansions, "rivers")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			rules := g.Rivers.Rules
			if rules == "" {
				rules = game.CatanRiversRules
			}
			record.CatanExpansionRules["rivers"] = rules
			if g.Rivers.Knights != "" {
				record.CatanExpansionRules["riversKnights"] = g.Rivers.Knights
			}
			if len(g.Players) > 4 {
				record.CatanExpansionRules["number_recipe"] = game.CatanExtendedNumberRecipe
			}
			if g.Two == nil {
				record.CatanRules = rules
			}
		}
		if g.Caravans != nil {
			record.CatanScenario = "caravans"
			record.CatanLayout = "variable"
			record.CatanExpansions = append(record.CatanExpansions, "caravans")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			rules := g.Caravans.Rules
			if rules == "" {
				rules = game.CatanCaravansRules
			}
			record.CatanExpansionRules["caravans"] = rules
			if g.Caravans.Rivers != "" {
				record.CatanScenario = "rivers-caravans"
				record.CatanExpansionRules["rivers_caravans"] = g.Caravans.Rivers
			}
			if g.Caravans.Knights != "" {
				record.CatanExpansionRules["caravansKnights"] = g.Caravans.Knights
			}
			if len(g.Players) > 4 {
				record.CatanExpansionRules["number_recipe"] = game.CatanExtendedNumberRecipe
			}
			if g.Two == nil {
				record.CatanRules = rules
			}
		}
		if g.Transport != nil {
			record.CatanScenario, record.CatanLayout = "transport", "variable"
			record.CatanExpansions = append(record.CatanExpansions, "transport")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["transport"] = g.Transport.Map.Rules
			if g.Rivers != nil && g.Rivers.Transport != "" {
				record.CatanScenario = "rivers-transport"
				record.CatanExpansionRules["rivers_transport"] = g.Rivers.Transport
				delete(record.CatanExpansionRules, "number_recipe")
			}
			if g.Caravans != nil && g.Caravans.Transport != "" {
				record.CatanScenario = "caravans-transport"
				record.CatanExpansionRules["caravans_transport"] = g.Caravans.Transport
				delete(record.CatanExpansionRules, "number_recipe")
			}
			if g.Transport.Knights != "" {
				record.CatanExpansionRules["transportKnights"] = g.Transport.Knights
			}
			if g.Transport.DeckRecipe != "" {
				record.CatanExpansionRules["transport_deck"] = g.Transport.DeckRecipe
			}
			if g.Two == nil {
				record.CatanRules = g.Transport.Map.Rules
			}
		}
		if g.Attack != nil {
			record.CatanScenario, record.CatanLayout, record.CatanRules = "barbarian-attack", "variable", g.Attack.Rules
			record.CatanExpansions = append(record.CatanExpansions, "barbarian_attack")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["barbarian_attack"] = g.Attack.Rules
			if g.Caravans != nil && g.Caravans.Attack != "" {
				record.CatanScenario = "caravans-attack"
				record.CatanExpansionRules["caravans_attack"] = g.Caravans.Attack
				delete(record.CatanExpansionRules, "number_recipe")
			}
			if g.Rivers != nil && g.Rivers.Attack != "" {
				record.CatanScenario = "rivers-attack"
				record.CatanExpansionRules["rivers_attack"] = g.Rivers.Attack
				delete(record.CatanExpansionRules, "number_recipe")
			}
			if g.AttackTransport != nil {
				record.CatanScenario = "attack-transport"
				record.CatanExpansionRules["attack_transport"] = g.AttackTransport.Rules
				delete(record.CatanExpansionRules, "number_recipe")
			}
			if g.Attack.City != nil {
				record.CatanExpansionRules["attackKnights"] = g.Attack.City.Rules
			}
			if g.Attack.TwoRules != "" {
				record.CatanExpansionRules["two_attack"] = g.Attack.TwoRules
				record.CatanRules = g.Two.Rules
			}
		}
		if g.Fishing != nil {
			record.CatanExpansions = append(record.CatanExpansions, "fishing")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["fishing"] = game.CatanFishingRules
			if g.Fishing.Transport != "" {
				record.CatanExpansionRules["fishing_transport"] = g.Fishing.Transport
			}
			if g.Fishing.Attack != "" {
				record.CatanExpansionRules["fishing_attack"] = g.Fishing.Attack
			}
			if g.Fishing.Caravans != "" {
				record.CatanExpansionRules["fishing_caravans"] = g.Fishing.Caravans
			}
			if g.Fishing.Rivers != "" {
				record.CatanExpansionRules["fishing_rivers"] = g.Fishing.Rivers
			}
			if g.Fishing.TwoKnights != "" {
				record.CatanExpansionRules["two_fishing_knights"] = g.Fishing.TwoKnights
			}
			if g.Fishing.TwoSea != "" {
				record.CatanExpansionRules["two_fishing_seafarers"] = g.Fishing.TwoSea
			}
			if g.Fishing.Two != "" {
				record.CatanExpansionRules["two_fishing"] = g.Fishing.Two
			}
			if g.Fishing.SeaKnights != "" {
				record.CatanExpansionRules["fishing_sea_knights"] = g.Fishing.SeaKnights
			}
			if g.Fishing.Helpers != "" {
				record.CatanExpansionRules["fishing_helpers"] = g.Fishing.Helpers
			}
			if g.Fishing.Explorer != "" {
				record.CatanExpansionRules["explorer_fishing"] = g.Fishing.Explorer
				lakes := "without-lakes"
				if len(g.Fishing.Map.Lakes) > 0 {
					lakes = "with-lakes"
				}
				record.CatanExpansionRules["explorer_fishing_lakes"] = lakes
			}
			if g.Fishing.Map.SeaRecipe != "" {
				record.CatanExpansionRules["fishing_sea_recipe"] = g.Fishing.Map.SeaRecipe
			}
			if g.Fishing.Map.NumberRecipe != "" {
				record.CatanExpansionRules["number_recipe"] = g.Fishing.Map.NumberRecipe
			}
			if g.Seafarers == nil && g.Explorer == nil {
				record.CatanScenario, record.CatanLayout = "fishing", "variable"
				if g.Two == nil {
					record.CatanRules = game.CatanFishingRules
				}
			}
		}
		if g.TradersHelpers != nil {
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["traders_helpers"] = g.TradersHelpers.Rules
		}
		if g.TradersVariants != "" {
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["traders_variants"] = g.TradersVariants
		}
		if g.FriendlyRobber != nil {
			record.CatanExpansions = append(record.CatanExpansions, "friendly_robber")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["friendly_robber"] = g.FriendlyRobber.Rules
			if g.FriendlyRobber.Knights != "" {
				record.CatanExpansionRules["friendly_knights"] = g.FriendlyRobber.Knights
			}
			if g.FriendlyRobber.Fallback != "" {
				key := "friendly_sea_fallback"
				if g.FriendlyRobber.Fallback == game.CatanFriendlyFishingFallbackRules {
					key = "friendly_fishing_fallback"
				}
				record.CatanExpansionRules[key] = g.FriendlyRobber.Fallback
			}
		}
		if g.Harbors != nil {
			record.CatanExpansions = append(record.CatanExpansions, "harbors")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["harbors"] = g.Harbors.Rules
		}
		if g.Seafarers != nil {
			record.CatanExpansions = append(record.CatanExpansions, "seafarers")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["seafarers"] = g.Seafarers.Rules
			if g.Transport != nil && g.Transport.Map.Sea != "" {
				record.CatanScenario = "transport-" + g.Seafarers.Scenario
				record.CatanLayout = g.Seafarers.Layout
				record.CatanRules = g.Transport.Map.Sea
				record.CatanExpansionRules["transport_seafarers"] = g.Transport.Map.Sea
				if g.Transport.SeaKnights != "" {
					record.CatanExpansionRules["transport_sea_knights"] = g.Transport.SeaKnights
				}
				if g.Transport.Map.SeaLayout != "" {
					record.CatanExpansionRules["transport_sea_layout"] = g.Seafarers.Layout
				}
				if g.Fishing != nil {
					record.CatanExpansionRules["transport_sea_fishing"] = g.Fishing.Map.SeaRecipe
				}
				if g.Two != nil {
					record.CatanExpansionRules["two_transport_seafarers"] = g.Two.TransportSea
				}
			}
			if g.Attack != nil && g.Attack.Map.Sea != "" {
				record.CatanScenario = "attack-" + g.Seafarers.Scenario
				if g.Seafarers.Scenario == "pirate_islands" {
					record.CatanScenario = "attack-pirates"
				}
				record.CatanLayout = g.Seafarers.Layout
				record.CatanRules = g.Attack.Map.Sea
				record.CatanExpansionRules["attack_seafarers"] = g.Attack.Map.Sea
				if tr := g.Seafarers.Tribe; tr != nil {
					record.CatanExpansionRules["attack_tribe_rewards"] = tr.AttackRules
				}
				if g.Two != nil {
					record.CatanExpansionRules["two_attack_seafarers"] = g.Two.AttackSea
				}
			}
			if g.Caravans != nil && g.Caravans.Sea != "" {
				record.CatanScenario = "caravans-" + g.Seafarers.Scenario
				if g.Seafarers.Scenario == "new_world" {
					record.CatanScenario = "caravans-new-world"
				}
				if g.Seafarers.Scenario == "six_islands" {
					record.CatanScenario = "caravans-islands"
				}
				record.CatanLayout = g.Seafarers.Layout
				record.CatanRules = g.Caravans.Sea
				record.CatanExpansionRules["caravans_seafarers"] = g.Caravans.Sea
				if g.Caravans.Helpers != "" {
					record.CatanExpansionRules["caravans_helpers"] = g.Caravans.Helpers
				}
				if g.Two != nil {
					record.CatanExpansionRules["two_caravans_seafarers"] = g.Two.CaravansSea
				}
			}
			if g.Rivers != nil && g.Rivers.Sea != "" {
				record.CatanScenario = "rivers-" + strings.ReplaceAll(g.Seafarers.Scenario, "_", "-")
				if g.Seafarers.Scenario == "desert" && g.Rivers.SeaLayout == "desert-belt" {
					record.CatanScenario = "rivers-desert-belt"
				}
				record.CatanLayout = g.Rivers.SeaLayout
				if record.CatanLayout == "" {
					record.CatanLayout = g.Seafarers.Layout
				}
				if g.Seafarers.Scenario == "new_world" && g.Rivers.SeaLayout == "" {
					record.CatanLayout = "river-default"
				}
				record.CatanRules = g.Rivers.Sea
				record.CatanExpansionRules["rivers_seafarers"] = g.Rivers.Sea
				delete(record.CatanExpansionRules, "number_recipe")
				if g.Rivers.Map != nil && g.Rivers.Map.NumberRecipe != "" {
					record.CatanExpansionRules["number_recipe"] = g.Rivers.Map.NumberRecipe
				}
				if g.Two != nil {
					record.CatanExpansionRules["two_rivers_seafarers"] = g.Two.RiversSea
				}
			}
			if g.Seafarers.NumberRecipe != "" {
				record.CatanExpansionRules["number_recipe"] = g.Seafarers.NumberRecipe
			}
		}
		if g.EventDeck != nil {
			record.CatanExpansions = append(record.CatanExpansions, "event_cards")
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["event_cards"] = g.EventDeck.Catalogue
			if g.EventDeck.ClothFallback != "" {
				record.CatanExpansionRules["event_cloth_fallback"] = g.EventDeck.ClothFallback
			}
			if g.EventDeck.Explorer != "" {
				record.CatanExpansionRules["event_explorer"] = g.EventDeck.Explorer
			}
			if g.EventDeck.Knights != "" {
				record.CatanExpansionRules["event_knights"] = g.EventDeck.Knights
			}
			if g.EventDeck.FleetRules != "" {
				record.CatanExpansionRules["event_fleet"] = g.EventDeck.FleetRules
			}
		}
		if g.CitiesKnights != nil {
			record.CatanExpansions = append(record.CatanExpansions, "cities_knights")
			setup := g.CitiesKnightsSetup()
			if record.CatanExpansionRules == nil {
				record.CatanExpansionRules = map[string]string{}
			}
			record.CatanExpansionRules["cities_knights"] = setup.Rules
			if g.CitiesKnights.Helpers != nil {
				record.CatanExpansionRules["helpers_knights"] = g.CitiesKnights.Helpers.Rules
			}
			if g.Seafarers != nil && g.Seafarers.PirateIslands != nil {
				record.CatanExpansionRules["pirate_knights"] = g.Seafarers.PirateIslands.KnightsRules
			}
			if g.Seafarers != nil && g.Seafarers.Tribe != nil {
				record.CatanExpansionRules["tribe_progress"] = g.Seafarers.Tribe.ProgressRules
			}
			if g.Seafarers == nil && g.Two == nil {
				record.CatanRules = setup.Rules
				record.CatanLayout = setup.Layout
			}
		}
	}
	if r.Module != nil {
		record.Options = r.Options
		record.Unrated = r.Module.Unrated
		if r.Module.Result != nil {
			record.Draw = r.Module.Result.Draw
			record.Details = r.Module.Result.Details
			record.Cooperative = r.Module.Result.Cooperative
			record.Unrated = record.Unrated || r.Module.Result.Unrated
		}
	}
	record.Unrated = record.Unrated || r.RatingUnratedReason == "practice"
	for i, seat := range r.Seats {
		p := MatchPlayer{User: seat.User, Bot: seat.Bot}
		if r.Status == "finished" {
			score := 0
			if r.Game.Splendor != nil {
				score = r.Game.Splendor.Players[i].Score
			} else if r.Game.Carcassonne != nil {
				score = r.Game.Carcassonne.Players[i].Score
			} else if r.Game.Catan != nil {
				score = r.Game.Catan.Players[i].Score
			} else if r.Game.Rail != nil {
				score = r.Game.Rail.Players[i].Score
			}
			if r.Game.Sanguosha == nil {
				p.Score = &score
			}
			if !record.Unrated {
				for _, winner := range r.Game.Winners {
					if winner == i {
						p.Won = true
					}
				}
			}
		}
		if r.Module != nil {
			p.Score = nil
			if r.Status == "finished" && r.Module.Result != nil && len(r.Module.Result.Scores) > 0 {
				score := r.Module.Result.Scores[i]
				p.Score = &score
			}
		}
		record.Players = append(record.Players, p)
	}
	rateMatch(r, &record)
	archive := matchArchive{MatchRecord: record}
	if record.Status == "finished" && record.Unrated && !record.Cooperative && !record.Draw && len(record.Players) > 1 {
		archive.UnratedWinners = r.Game.Winners
	}
	raw, err := json.Marshal(archive)
	if err != nil {
		return err
	}
	result, err := tx.Exec("INSERT OR IGNORE INTO match_history(id,ended,snapshot) VALUES(?,?,?)", id, r.Updated, raw)
	if err != nil {
		return err
	}
	inserted, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if inserted == 0 {
		return nil
	}
	if err = saveRatings(tx, record); err != nil {
		return err
	}
	for _, p := range record.Players {
		if !p.Bot {
			if _, err = tx.Exec("INSERT OR IGNORE INTO match_members(match_id,user_id) VALUES(?,?)", id, p.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Server) profile(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	viewer, ok := s.needUser(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	role := s.role(viewer.ID)
	canInspectPrivateHistory := viewer.ID == id || role == "admin" || role == "superadmin"
	var user User
	if err := s.db.QueryRow("SELECT id,name FROM users WHERE id=?", id).Scan(&user.ID, &user.Name); err != nil {
		fail(w, 404, "玩家不存在")
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}
	rows, err := s.db.Query("SELECT h.snapshot FROM match_history h JOIN match_members m ON m.match_id=h.id WHERE m.user_id=? ORDER BY h.ended DESC,h.id DESC", id)
	if err != nil {
		fail(w, 500, "无法读取战绩")
		return
	}
	records := []MatchRecord{}
	stats := map[string]map[string]int{}
	for _, kind := range s.gameKinds {
		if !s.hiddenGames[kind] {
			stats[kind] = map[string]int{"played": 0, "wins": 0}
		}
	}
	for rows.Next() {
		var raw []byte
		if err = rows.Scan(&raw); err != nil {
			break
		}
		var match MatchRecord
		if err = json.Unmarshal(raw, &match); err != nil {
			break
		}
		if match.Status == "finished" || match.Rated {
			for _, p := range match.Players {
				if p.ID == id {
					if stats[match.Kind] == nil {
						stats[match.Kind] = map[string]int{"played": 0, "wins": 0}
					}
					stats[match.Kind]["played"]++
					if p.Won {
						stats[match.Kind]["wins"]++
					}
				}
			}
		}
		if match.Status == "finished" || match.Rated || canInspectPrivateHistory {
			records = append(records, match)
		}
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		fail(w, 500, "无法读取战绩")
		return
	}
	total := len(records)
	start := min(offset, total)
	end := min(start+20, total)
	relationship := "self"
	if viewer.ID != id {
		relationship = s.relationship(viewer.ID, id)
	}
	rating, err := s.rating(id)
	if err != nil {
		fail(w, 500, "无法读取积分")
		return
	}
	respond(w, 200, map[string]any{"rating": rating, "user": user, "stats": stats, "history": records[start:end], "total": total, "offset": start, "hasMore": end < total, "relationship": relationship})
}
func friendPair(a, b string) (string, string) {
	if a > b {
		return b, a
	}
	return a, b
}
func (s *Server) relationship(viewer, target string) string {
	a, b := friendPair(viewer, target)
	var status, requester string
	if s.db.QueryRow("SELECT status,requester FROM friendships WHERE a=? AND b=?", a, b).Scan(&status, &requester) != nil {
		return "none"
	}
	if status == "accepted" {
		return "friends"
	}
	if requester == viewer {
		return "outgoing"
	}
	return "incoming"
}
func (s *Server) friendship(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	target := r.PathValue("id")
	var found string
	if target == u.ID {
		fail(w, 400, "不能添加自己")
		return
	}
	if s.db.QueryRow("SELECT id FROM users WHERE id=?", target).Scan(&found) != nil {
		fail(w, 404, "玩家不存在")
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if !decode(w, r, &req) {
		return
	}
	relation := s.relationship(u.ID, target)
	a, b := friendPair(u.ID, target)
	var err error
	switch req.Action {
	case "request":
		if relation != "none" {
			fail(w, 409, "已有好友关系或申请，请刷新")
			return
		}
		_, err = s.db.Exec("INSERT INTO friendships(a,b,requester,status) VALUES(?,?,?,'pending')", a, b, u.ID)
	case "accept":
		if relation != "incoming" {
			fail(w, 403, "只能接受发给自己的申请")
			return
		}
		_, err = s.db.Exec("UPDATE friendships SET status='accepted' WHERE a=? AND b=?", a, b)
	case "remove":
		_, err = s.db.Exec("DELETE FROM friendships WHERE a=? AND b=?", a, b)
	default:
		fail(w, 400, "未知好友操作")
		return
	}
	if err != nil {
		fail(w, 500, "无法保存好友关系")
		return
	}
	s.broadcast()
	respond(w, 200, map[string]bool{"ok": true})
}
func (s *Server) friends(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	rows, err := s.db.Query(`SELECT u.id,u.name,f.status,f.requester FROM friendships f JOIN users u ON u.id=CASE WHEN f.a=? THEN f.b ELSE f.a END WHERE f.a=? OR f.b=?`, u.ID, u.ID, u.ID)
	if err != nil {
		fail(w, 500, "无法读取好友")
		return
	}
	connected := make(map[string]bool, len(s.connections))
	for _, id := range s.connections {
		connected[id] = true
	}
	list := []map[string]any{}
	for rows.Next() {
		var id, name, status, requester string
		if err = rows.Scan(&id, &name, &status, &requester); err != nil {
			break
		}
		relation := "friends"
		if status == "pending" {
			relation = "incoming"
			if requester == u.ID {
				relation = "outgoing"
			}
		}
		entry := map[string]any{"id": id, "name": name, "relationship": relation}
		if relation == "friends" {
			entry["online"] = connected[id]
		}
		list = append(list, entry)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		fail(w, 500, "无法读取好友")
		return
	}
	sort.Slice(list, func(i, j int) bool { return list[i]["name"].(string) < list[j]["name"].(string) })
	respond(w, 200, map[string]any{"friends": list})
}
func (s *Server) players(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.needUser(w, r)
	if !ok {
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(query) > 100 {
		fail(w, 400, "搜索内容过长")
		return
	}
	rows, err := s.db.Query("SELECT id,name FROM users WHERE instr(lower(name),lower(?))>0 ORDER BY name LIMIT 40", query)
	if err != nil {
		fail(w, 500, "无法搜索玩家")
		return
	}
	list := []User{}
	for rows.Next() {
		var u User
		if err = rows.Scan(&u.ID, &u.Name); err != nil {
			break
		}
		list = append(list, u)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		fail(w, 500, "无法搜索玩家")
		return
	}
	respond(w, 200, map[string]any{"players": list})
}
