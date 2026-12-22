package twinbow

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const (
	legacyReverse  = 10
	legacySkip     = 11
	legacyPlus     = 12
	legacyWild     = 13
	legacyDeckSize = 102
	legacyWindow   = 45 * time.Second
)

var legacyColors = []string{"red", "blue", "gold", "jade"}
var legacyColorNames = map[string]string{"red": "红", "blue": "蓝", "gold": "金", "jade": "绿"}
var legacyLabels = []string{"", "1", "2", "3", "4", "5", "6", "7", "8", "9", "反向", "跳过", "加二", "万色"}

type legacyState struct {
	Hands     [][]int      `json:"hands"`
	Stock     []int        `json:"stock"`
	Discard   []int        `json:"discard"`
	Tops      [2]int       `json:"tops"`
	Colors    [2]string    `json:"colors"`
	Turn      int          `json:"turn"`
	Direction int          `json:"direction"`
	Move      int          `json:"move"`
	Drawn     int          `json:"drawn"`
	Last      *LegacyEvent `json:"last,omitempty"`
}

type LegacyEvent struct {
	Seat int    `json:"seat"`
	Text string `json:"text"`
}

type LegacyCard struct {
	ID      int     `json:"id"`
	Rank    int     `json:"rank"`
	Color   string  `json:"color"`
	Targets [2]bool `json:"targets"`
	Bridge  bool    `json:"bridge"`
}

type LegacyView struct {
	Ruleset   string        `json:"ruleset"`
	Tops      [2]LegacyCard `json:"tops"`
	Hand      []LegacyCard  `json:"hand"`
	Counts    []int         `json:"counts"`
	Turn      int           `json:"turn"`
	Direction int           `json:"direction"`
	Move      int           `json:"move"`
	Drawn     int           `json:"drawn"`
	CanDraw   bool          `json:"canDraw"`
	Remaining int           `json:"remaining"`
	Last      *LegacyEvent  `json:"last,omitempty"`
}

type legacyAction struct {
	Type       string `json:"type"`
	Move       int    `json:"move"`
	LegacyCard int    `json:"card,omitempty"`
	Pile       *int   `json:"pile,omitempty"`
	Color      string `json:"color,omitempty"`
	Call       bool   `json:"call,omitempty"`
}

func legacyFace(id int) LegacyCard {
	if id > 96 {
		return LegacyCard{ID: id, Rank: legacyWild, Color: "wild"}
	}
	return LegacyCard{ID: id, Rank: (id-1)%12 + 1, Color: legacyColors[(id-1)/24]}
}

func legacyShuffle(cards []int) {
	rand.Shuffle(len(cards), func(i, j int) { cards[i], cards[j] = cards[j], cards[i] })
}

func legacyDecode(m gameapi.Match) (*legacyState, error) {
	var s legacyState
	invalid := errors.New("双虹接龙对局数据无效")
	if m.Schema != 1 || json.Unmarshal(m.Data, &s) != nil || len(s.Hands) < 2 || len(s.Hands) > 6 || s.Turn < 0 || s.Turn >= len(s.Hands) || s.Move < 1 || s.Direction != 1 && s.Direction != -1 {
		return nil, invalid
	}
	if s.Drawn != 0 && !slices.Contains(s.Hands[s.Turn], s.Drawn) {
		return nil, invalid
	}
	var seen [legacyDeckSize + 1]bool
	count := 0
	for _, group := range slices.Concat(s.Hands, [][]int{s.Stock, s.Discard, s.Tops[:]}) {
		for _, id := range group {
			if id < 1 || id > legacyDeckSize || seen[id] {
				return nil, invalid
			}
			seen[id] = true
			count++
		}
	}
	if count != legacyDeckSize {
		return nil, invalid
	}
	for pile, id := range s.Tops {
		card := legacyFace(id)
		if !slices.Contains(legacyColors, s.Colors[pile]) || card.Rank != legacyWild && s.Colors[pile] != card.Color {
			return nil, invalid
		}
	}
	return &s, nil
}

func (s *legacyState) match(now time.Time, log []string) (gameapi.Match, error) {
	data, err := json.Marshal(s)
	m := gameapi.Match{Schema: 1, Data: data, Log: log}
	if len(s.Hands[s.Turn]) == 0 {
		ranks := make([]int, len(s.Hands))
		for seat, hand := range s.Hands {
			ranks[seat] = 1
			for _, other := range s.Hands {
				if len(other) < len(hand) {
					ranks[seat]++
				}
			}
		}
		m.Result = &gameapi.Result{Winners: []int{s.Turn}, Ranks: ranks}
	} else {
		m.Actors = []int{s.Turn}
		m.TimeoutActors = []int{s.Turn}
		m.Deadline = now.Add(legacyWindow).UnixMilli()
	}
	return m, err
}

func (s *legacyState) card(id int) LegacyCard {
	card := legacyFace(id)
	for pile, top := range s.Tops {
		card.Targets[pile] = card.Rank == legacyWild || card.Color == s.Colors[pile] || card.Rank == legacyFace(top).Rank
	}
	card.Bridge = card.Rank < legacyReverse && card.Targets[0] && card.Targets[1]
	return card
}

func (s *legacyState) project(viewer int) LegacyView {
	v := LegacyView{Ruleset: "legacy", Turn: s.Turn, Direction: s.Direction, Move: s.Move, Last: s.Last, Remaining: len(s.Stock) + len(s.Discard), Hand: []LegacyCard{}}
	for pile, id := range s.Tops {
		v.Tops[pile] = legacyFace(id)
		v.Tops[pile].Color = s.Colors[pile]
	}
	for seat, hand := range s.Hands {
		v.Counts = append(v.Counts, len(hand))
		if seat != viewer {
			continue
		}
		if seat == s.Turn {
			v.Drawn = s.Drawn
			v.CanDraw = s.Drawn == 0 && len(hand) > 0
		}
		for _, id := range hand {
			card := s.card(id)
			if v.Drawn != 0 && v.Drawn != id {
				card.Targets = [2]bool{}
				card.Bridge = false
			}
			if card.Targets[0] || card.Targets[1] {
				v.CanDraw = false
			}
			v.Hand = append(v.Hand, card)
		}
	}
	return v
}

func legacyView(m gameapi.Match, viewer int) (any, error) {
	s, err := legacyDecode(m)
	if err != nil {
		return nil, err
	}
	return s.project(viewer), nil
}

func (s *legacyState) draw(seat, n int) int {
	for i := 0; i < n; i++ {
		if len(s.Stock) == 0 {
			if len(s.Discard) == 0 {
				return i
			}
			s.Stock, s.Discard = s.Discard, nil
			legacyShuffle(s.Stock)
		}
		last := len(s.Stock) - 1
		s.Hands[seat] = append(s.Hands[seat], s.Stock[last])
		s.Stock = s.Stock[:last]
	}
	return n
}

func (s *legacyState) next(steps int) int {
	n := len(s.Hands)
	return (s.Turn + n + steps*s.Direction) % n
}

func (s *legacyState) play(a legacyAction) error {
	seat := s.Turn
	hand := s.Hands[seat]
	i := slices.Index(hand, a.LegacyCard)
	if i < 0 || s.Drawn != 0 && a.LegacyCard != s.Drawn || a.Pile == nil || *a.Pile < 0 || *a.Pile >= 2 || a.Call && len(hand) != 2 {
		return errors.New("无效的出牌")
	}
	card, pile := s.card(a.LegacyCard), *a.Pile
	if !card.Targets[pile] {
		return errors.New("这张牌不能接在这里")
	}
	if card.Rank == legacyWild {
		if !slices.Contains(legacyColors, a.Color) {
			return errors.New("请指定颜色")
		}
		card.Color = a.Color
	} else if a.Color != "" {
		return errors.New("只有万色可以换色")
	}
	s.Discard = append(s.Discard, s.Tops[pile])
	s.Tops[pile], s.Colors[pile] = card.ID, card.Color
	s.Hands[seat] = slices.Delete(hand, i, i+1)
	s.Drawn = 0
	text := [2]string{"左叠", "右叠"}[pile] + " · " + legacyColorNames[card.Color] + legacyLabels[card.Rank]
	steps := 1
	switch card.Rank {
	case legacyReverse:
		s.Direction = -s.Direction
		if len(s.Hands) == 2 {
			steps = 2
		}
	case legacySkip:
		steps = 2
	case legacyPlus:
		n := s.draw(s.next(1), 2)
		text += fmt.Sprintf(" · 下家摸%d停一轮", n)
		steps = 2
	case legacyWild:
		text = [2]string{"左叠", "右叠"}[pile] + " · 万色变" + legacyColorNames[a.Color]
	default:
		if card.Bridge && len(s.Hands[seat]) > 0 {
			steps = 0
			text += " · 搭桥再出"
		}
	}
	if len(s.Hands[seat]) == 1 {
		if a.Call {
			text += " · 最后一张！"
		} else {
			text += fmt.Sprintf(" · 漏喊补%d张", s.draw(seat, 2))
		}
	}
	if len(s.Hands[seat]) == 0 {
		text += " · 出完获胜"
	} else {
		s.Turn = s.next(steps)
	}
	s.Last = &LegacyEvent{Seat: seat, Text: text}
	return nil
}

func (s *legacyState) act(a legacyAction) error {
	if a.Move != s.Move {
		return errors.New("回合已更新")
	}
	if a.Type == "play" {
		return s.play(a)
	}
	if a.LegacyCard != 0 || a.Pile != nil || a.Call || a.Color != "" {
		return errors.New("操作参数无效")
	}
	seat := s.Turn
	switch a.Type {
	case "draw":
		if !s.project(seat).CanDraw {
			return errors.New("有牌可接，不能摸牌")
		}
		if s.draw(seat, 1) == 0 {
			s.Last = &LegacyEvent{Seat: seat, Text: "无牌可摸，过牌"}
			break
		}
		s.Last = &LegacyEvent{Seat: seat, Text: "摸了一张"}
		hand := s.Hands[seat]
		card := s.card(hand[len(hand)-1])
		if card.Targets[0] || card.Targets[1] {
			s.Drawn = card.ID
			return nil
		}
	case "pass":
		if s.Drawn == 0 {
			return errors.New("尚未摸牌")
		}
		s.Last = &LegacyEvent{Seat: seat, Text: "保留摸牌"}
		s.Drawn = 0
	default:
		return errors.New("未知操作")
	}
	s.Turn = s.next(1)
	return nil
}

func legacyApply(c gameapi.Context, m gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	s, err := legacyDecode(m)
	if err != nil {
		return m, err
	}
	if m.Result != nil || c.Actor != s.Turn {
		return m, errors.New("当前不能行动")
	}
	var a legacyAction
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if len(raw) > 1024 || decoder.Decode(&a) != nil || decoder.Decode(new(any)) != io.EOF {
		return m, errors.New("操作格式无效")
	}
	if err = s.act(a); err != nil {
		return m, err
	}
	s.Move++
	log := slices.Clone(m.Log[max(0, len(m.Log)-59):])
	log = append(log, fmt.Sprintf("%d 号位 · %s", c.Actor+1, s.Last.Text))
	return s.match(c.Now, log)
}

func legacyReclaim(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
	if m.Result == nil && slices.Contains(m.TimeoutActors, c.Actor) && m.Deadline <= c.Now.UnixMilli() {
		m.Deadline = c.Now.Add(legacyWindow).UnixMilli()
	}
	return m, nil
}

func legacyBotAction(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
	if m.Result != nil || len(m.Actors) != 1 || c.Actor != m.Actors[0] {
		return nil, nil
	}
	s, err := legacyDecode(m)
	if err != nil {
		return nil, err
	}
	return json.Marshal(legacyChoose(s.project(c.Actor)))
}

func legacyChoose(v LegacyView) legacyAction {
	strength := map[string]int{}
	for _, card := range v.Hand {
		strength[card.Color]++
	}
	favorite := legacyColors[0]
	for _, color := range legacyColors[1:] {
		if strength[color] > strength[favorite] {
			favorite = color
		}
	}
	next := (v.Turn + v.Direction + len(v.Counts)) % len(v.Counts)
	best := legacyAction{Type: "draw", Move: v.Move}
	score := -100
	for _, card := range v.Hand {
		for pile, allowed := range card.Targets {
			if !allowed {
				continue
			}
			value := strength[card.Color] - strength[v.Tops[pile].Color]
			color := ""
			if card.Bridge {
				value += 30
			}
			switch card.Rank {
			case legacySkip, legacyPlus, legacyReverse:
				if card.Rank != legacyReverse || len(v.Counts) == 2 {
					value += 7
					if v.Counts[next] <= 2 {
						value += 25
					}
					if card.Rank == legacyPlus {
						value += 2
					}
				}
			case legacyWild:
				color = favorite
				value -= 20
			}
			if value > score {
				score = value
				best = legacyAction{Type: "play", Move: v.Move, LegacyCard: card.ID, Pile: &pile, Color: color, Call: len(v.Hand) == 2}
			}
		}
	}
	return best
}
