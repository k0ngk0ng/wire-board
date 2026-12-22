package twinbow

import (
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const (
	reverse  = 10
	skip     = 11
	plus     = 12
	wild     = 13
	drawFour = 14
	deckSize = 108
	window   = 45 * time.Second
)

var colors = []string{"red", "yellow", "green", "blue"}
var colorNames = map[string]string{"red": "红", "yellow": "黄", "green": "绿", "blue": "蓝"}
var labels = []string{"0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "反转", "跳过", "加二", "万能", "万能加四"}

type state struct {
	Hands       [][]int      `json:"hands"`
	Stock       []int        `json:"stock"`
	Discard     []int        `json:"discard"`
	Top         int          `json:"top"`
	Color       string       `json:"color"`
	Turn        int          `json:"turn"`
	Direction   int          `json:"direction"`
	Move        int          `json:"move"`
	Drawn       int          `json:"drawn"`
	Dealer      int          `json:"dealer"`
	Round       int          `json:"round"`
	Phase       string       `json:"phase"`
	Scores      []int        `json:"scores"`
	Uno         int          `json:"uno"`
	Winner      int          `json:"winner"`
	Pending     *pending     `json:"pending,omitempty"`
	Proof       *proof       `json:"proof,omitempty"`
	RoundResult *RoundResult `json:"roundResult,omitempty"`
	Last        *Event       `json:"last,omitempty"`
}
type pending struct {
	Offender int   `json:"offender"`
	Target   int   `json:"target"`
	Illegal  bool  `json:"illegal"`
	Cards    []int `json:"cards"`
}
type proof struct {
	Viewer   int   `json:"viewer"`
	Offender int   `json:"offender"`
	Illegal  bool  `json:"illegal"`
	Cards    []int `json:"cards"`
}
type Event struct {
	Seat int    `json:"seat"`
	Text string `json:"text"`
}
type Card struct {
	ID       int    `json:"id"`
	Rank     int    `json:"rank"`
	Color    string `json:"color"`
	Playable bool   `json:"playable"`
	Legal    bool   `json:"legal"`
}
type ChallengeProof struct {
	Offender int    `json:"offender"`
	Illegal  bool   `json:"illegal"`
	Cards    []Card `json:"cards"`
}
type RoundResult struct {
	Winner int      `json:"winner"`
	Points int      `json:"points"`
	Cards  [][]Card `json:"cards"`
}
type View struct {
	Ruleset       string          `json:"ruleset"`
	Top           Card            `json:"top"`
	Hand          []Card          `json:"hand"`
	Counts        []int           `json:"counts"`
	Turn          int             `json:"turn"`
	Direction     int             `json:"direction"`
	Move          int             `json:"move"`
	Drawn         int             `json:"drawn"`
	CanDraw       bool            `json:"canDraw"`
	CanCatch      bool            `json:"canCatch"`
	CanUno        bool            `json:"canUno"`
	Remaining     int             `json:"remaining"`
	Dealer        int             `json:"dealer"`
	Round         int             `json:"round"`
	Phase         string          `json:"phase"`
	Scores        []int           `json:"scores"`
	Uno           int             `json:"uno"`
	ChallengeFrom int             `json:"challengeFrom"`
	Proof         *ChallengeProof `json:"proof,omitempty"`
	RoundResult   *RoundResult    `json:"roundResult,omitempty"`
	Last          *Event          `json:"last,omitempty"`
}
type action struct {
	Type  string `json:"type"`
	Move  int    `json:"move"`
	Card  int    `json:"card,omitempty"`
	Color string `json:"color,omitempty"`
	Call  bool   `json:"call,omitempty"`
}

func face(id int) Card {
	if id > 104 {
		return Card{ID: id, Rank: drawFour, Color: "wild"}
	}
	if id > 100 {
		return Card{ID: id, Rank: wild, Color: "wild"}
	}
	n := (id - 1) % 25
	rank := 0
	if n > 0 && n <= 18 {
		rank = (n-1)%9 + 1
	}
	if n > 18 {
		rank = reverse + (n-19)/2
	}
	return Card{ID: id, Rank: rank, Color: colors[(id-1)/25]}
}
func decode(m gameapi.Match) (*state, error) {
	var s state
	bad := errors.New("UNO 对局数据无效")
	if m.Schema != 2 || json.Unmarshal(m.Data, &s) != nil || len(s.Hands) < 2 || len(s.Hands) > 10 || s.Turn < 0 || s.Turn >= len(s.Hands) || s.Dealer < 0 || s.Dealer >= len(s.Hands) || s.Round < 1 || s.Move < 1 || s.Direction != 1 && s.Direction != -1 || len(s.Scores) != len(s.Hands) || s.Uno < -1 || s.Uno >= len(s.Hands) || s.Winner < -1 || s.Winner >= len(s.Hands) {
		return nil, bad
	}
	if !slices.Contains([]string{"play", "color", "draw4", "round", "finished"}, s.Phase) {
		return nil, bad
	}
	for _, score := range s.Scores {
		if score < 0 {
			return nil, bad
		}
	}
	var seen [deckSize + 1]bool
	total := 0
	for _, group := range slices.Concat(s.Hands, [][]int{s.Stock, s.Discard, {s.Top}}) {
		for _, id := range group {
			if id < 1 || id > deckSize || seen[id] {
				return nil, bad
			}
			seen[id] = true
			total++
		}
	}
	if total != deckSize {
		return nil, bad
	}
	if s.Drawn != 0 && (s.Phase != "play" || !slices.Contains(s.Hands[s.Turn], s.Drawn)) {
		return nil, bad
	}
	top := face(s.Top)
	if top.Rank < wild && s.Color != top.Color || s.Phase != "color" && !slices.Contains(colors, s.Color) || s.Phase == "color" && (top.Rank != wild || s.Color != "") {
		return nil, bad
	}
	if s.Uno >= 0 && len(s.Hands[s.Uno]) != 1 {
		return nil, bad
	}
	if s.Phase == "draw4" {
		if s.Pending == nil || s.Pending.Target != s.Turn || s.Pending.Offender < 0 || s.Pending.Offender >= len(s.Hands) || s.Pending.Offender == s.Turn || top.Rank != drawFour {
			return nil, bad
		}
	} else if s.Pending != nil {
		return nil, bad
	}
	if s.Phase == "round" || s.Phase == "finished" {
		if s.RoundResult == nil || s.RoundResult.Winner < 0 || s.RoundResult.Winner >= len(s.Hands) || len(s.Hands[s.RoundResult.Winner]) != 0 || s.Drawn != 0 || s.Uno != -1 {
			return nil, bad
		}
	} else if s.RoundResult != nil {
		return nil, bad
	}
	return &s, nil
}
func points(card Card) int {
	if card.Rank >= wild {
		return 50
	}
	if card.Rank >= reverse {
		return 20
	}
	return card.Rank
}
func (s *state) sameColor(hand []int) bool {
	return slices.ContainsFunc(hand, func(id int) bool { return face(id).Color == s.Color })
}
func (s *state) card(id int) Card {
	return s.cardFor(id, s.Hands[s.Turn], s.Drawn)
}
func (s *state) cardFor(id int, hand []int, drawn int) Card {
	card := face(id)
	card.Playable = card.Rank >= wild || card.Color == s.Color || card.Rank == face(s.Top).Rank
	card.Legal = card.Playable && (card.Rank != drawFour || !s.sameColor(hand))
	if drawn != 0 && drawn != id {
		card.Playable = false
		card.Legal = false
	}
	return card
}
func (s *state) project(viewer int) View {
	v := View{Ruleset: "classic", Top: face(s.Top), Hand: []Card{}, Turn: s.Turn, Direction: s.Direction, Move: s.Move, Remaining: len(s.Stock) + len(s.Discard), Dealer: s.Dealer, Round: s.Round, Phase: s.Phase, Scores: slices.Clone(s.Scores), Uno: s.Uno, ChallengeFrom: -1, RoundResult: s.RoundResult, Last: s.Last}
	v.Top.Color = s.Color
	for seat, hand := range s.Hands {
		v.Counts = append(v.Counts, len(hand))
		if seat != viewer {
			continue
		}
		if seat == s.Turn {
			v.Drawn = s.Drawn
			v.CanDraw = s.Phase == "play" && s.Drawn == 0
		}
		for _, id := range hand {
			v.Hand = append(v.Hand, s.cardFor(id, hand, v.Drawn))
		}
	}
	active := s.Phase == "play" || s.Phase == "draw4"
	v.CanCatch = active && s.Uno >= 0 && viewer >= 0 && viewer < len(s.Hands) && viewer != s.Uno
	v.CanUno = active && s.Uno >= 0 && viewer == s.Uno
	if s.Pending != nil {
		v.ChallengeFrom = s.Pending.Offender
	}
	if s.Proof != nil && s.Proof.Viewer == viewer {
		v.Proof = &ChallengeProof{Offender: s.Proof.Offender, Illegal: s.Proof.Illegal, Cards: []Card{}}
		for _, id := range s.Proof.Cards {
			v.Proof.Cards = append(v.Proof.Cards, face(id))
		}
	}
	return v
}
