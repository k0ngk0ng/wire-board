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
	reverse  = 10
	skip     = 11
	plus     = 12
	wild     = 13
	deckSize = 102
	window   = 45 * time.Second
)

var colors = []string{"red", "blue", "gold", "jade"}
var colorNames = map[string]string{"red": "红", "blue": "蓝", "gold": "金", "jade": "绿"}
var labels = []string{"", "1", "2", "3", "4", "5", "6", "7", "8", "9", "反向", "跳过", "加二", "万色"}

type state struct {
	Hands     [][]int   `json:"hands"`
	Stock     []int     `json:"stock"`
	Discard   []int     `json:"discard"`
	Tops      [2]int    `json:"tops"`
	Colors    [2]string `json:"colors"`
	Turn      int       `json:"turn"`
	Direction int       `json:"direction"`
	Move      int       `json:"move"`
	Drawn     int       `json:"drawn"`
	Last      *Event    `json:"last,omitempty"`
}

type Event struct {
	Seat int    `json:"seat"`
	Text string `json:"text"`
}

type Card struct {
	ID      int     `json:"id"`
	Rank    int     `json:"rank"`
	Color   string  `json:"color"`
	Targets [2]bool `json:"targets"`
	Bridge  bool    `json:"bridge"`
}

type View struct {
	Tops      [2]Card `json:"tops"`
	Hand      []Card  `json:"hand"`
	Counts    []int   `json:"counts"`
	Turn      int     `json:"turn"`
	Direction int     `json:"direction"`
	Move      int     `json:"move"`
	Drawn     int     `json:"drawn"`
	CanDraw   bool    `json:"canDraw"`
	Remaining int     `json:"remaining"`
	Last      *Event  `json:"last,omitempty"`
}

type action struct {
	Type  string `json:"type"`
	Move  int    `json:"move"`
	Card  int    `json:"card,omitempty"`
	Pile  *int   `json:"pile,omitempty"`
	Color string `json:"color,omitempty"`
	Call  bool   `json:"call,omitempty"`
}

func Module() gameapi.Module {
	return gameapi.Module{ID: "twinbow", Name: "双虹接龙", MinPlayers: 2, MaxPlayers: 6, Configure: configure, Start: start, View: view, Apply: apply, BotAction: botAction, Reclaim: reclaim}
}

func configure(players int, opts json.RawMessage) (json.RawMessage, error) {
	if players < 2 || players > 6 {
		return nil, errors.New("双虹接龙需要 2～6 人")
	}
	var fields map[string]any
	if len(opts) > 0 && (json.Unmarshal(opts, &fields) != nil || len(fields) > 0) {
		return nil, errors.New("设置无效")
	}
	return json.RawMessage("{}"), nil
}

func face(id int) Card {
	if id > 96 {
		return Card{ID: id, Rank: wild, Color: "wild"}
	}
	return Card{ID: id, Rank: (id-1)%12 + 1, Color: colors[(id-1)/24]}
}

func shuffle(cards []int) {
	rand.Shuffle(len(cards), func(i, j int) { cards[i], cards[j] = cards[j], cards[i] })
}

func start(c gameapi.Context, opts json.RawMessage) (gameapi.Match, error) {
	if _, err := configure(c.Players, opts); err != nil {
		return gameapi.Match{}, err
	}
	s := state{Hands: make([][]int, c.Players), Direction: 1, Move: 1, Turn: rand.IntN(c.Players)}
	for id := 1; id <= deckSize; id++ {
		s.Stock = append(s.Stock, id)
	}
	shuffle(s.Stock)
	for seat := range s.Hands {
		s.draw(seat, 7)
	}
	for pile := range s.Tops {
		i := slices.IndexFunc(s.Stock, func(id int) bool { return face(id).Rank < reverse })
		id := s.Stock[i]
		s.Tops[pile], s.Colors[pile] = id, face(id).Color
		s.Stock = slices.Delete(s.Stock, i, i+1)
	}
	return s.match(c.Now, []string{"双虹接龙开始，每人 7 张牌"})
}

func decode(m gameapi.Match) (*state, error) {
	var s state
	invalid := errors.New("双虹接龙对局数据无效")
	if m.Schema != 1 || json.Unmarshal(m.Data, &s) != nil || len(s.Hands) < 2 || len(s.Hands) > 6 || s.Turn < 0 || s.Turn >= len(s.Hands) || s.Move < 1 || s.Direction != 1 && s.Direction != -1 {
		return nil, invalid
	}
	if s.Drawn != 0 && !slices.Contains(s.Hands[s.Turn], s.Drawn) {
		return nil, invalid
	}
	var seen [deckSize + 1]bool
	count := 0
	for _, group := range slices.Concat(s.Hands, [][]int{s.Stock, s.Discard, s.Tops[:]}) {
		for _, id := range group {
			if id < 1 || id > deckSize || seen[id] {
				return nil, invalid
			}
			seen[id] = true
			count++
		}
	}
	if count != deckSize {
		return nil, invalid
	}
	for pile, id := range s.Tops {
		card := face(id)
		if !slices.Contains(colors, s.Colors[pile]) || card.Rank != wild && s.Colors[pile] != card.Color {
			return nil, invalid
		}
	}
	return &s, nil
}

func (s *state) match(now time.Time, log []string) (gameapi.Match, error) {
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
		m.Deadline = now.Add(window).UnixMilli()
	}
	return m, err
}

func (s *state) card(id int) Card {
	card := face(id)
	for pile, top := range s.Tops {
		card.Targets[pile] = card.Rank == wild || card.Color == s.Colors[pile] || card.Rank == face(top).Rank
	}
	card.Bridge = card.Rank < reverse && card.Targets[0] && card.Targets[1]
	return card
}

func (s *state) project(viewer int) View {
	v := View{Turn: s.Turn, Direction: s.Direction, Move: s.Move, Last: s.Last, Remaining: len(s.Stock) + len(s.Discard), Hand: []Card{}}
	for pile, id := range s.Tops {
		v.Tops[pile] = face(id)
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

func view(m gameapi.Match, viewer int) (any, error) {
	s, err := decode(m)
	if err != nil {
		return nil, err
	}
	return s.project(viewer), nil
}

func (s *state) draw(seat, n int) int {
	for i := 0; i < n; i++ {
		if len(s.Stock) == 0 {
			if len(s.Discard) == 0 {
				return i
			}
			s.Stock, s.Discard = s.Discard, nil
			shuffle(s.Stock)
		}
		last := len(s.Stock) - 1
		s.Hands[seat] = append(s.Hands[seat], s.Stock[last])
		s.Stock = s.Stock[:last]
	}
	return n
}

func (s *state) next(steps int) int {
	n := len(s.Hands)
	return (s.Turn + n + steps*s.Direction) % n
}

func (s *state) play(a action) error {
	seat := s.Turn
	hand := s.Hands[seat]
	i := slices.Index(hand, a.Card)
	if i < 0 || s.Drawn != 0 && a.Card != s.Drawn || a.Pile == nil || *a.Pile < 0 || *a.Pile >= 2 || a.Call && len(hand) != 2 {
		return errors.New("无效的出牌")
	}
	card, pile := s.card(a.Card), *a.Pile
	if !card.Targets[pile] {
		return errors.New("这张牌不能接在这里")
	}
	if card.Rank == wild {
		if !slices.Contains(colors, a.Color) {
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
	text := [2]string{"左叠", "右叠"}[pile] + " · " + colorNames[card.Color] + labels[card.Rank]
	steps := 1
	switch card.Rank {
	case reverse:
		s.Direction = -s.Direction
		if len(s.Hands) == 2 {
			steps = 2
		}
	case skip:
		steps = 2
	case plus:
		n := s.draw(s.next(1), 2)
		text += fmt.Sprintf(" · 下家摸%d停一轮", n)
		steps = 2
	case wild:
		text = [2]string{"左叠", "右叠"}[pile] + " · 万色变" + colorNames[a.Color]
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
	s.Last = &Event{Seat: seat, Text: text}
	return nil
}

func (s *state) act(a action) error {
	if a.Move != s.Move {
		return errors.New("回合已更新")
	}
	if a.Type == "play" {
		return s.play(a)
	}
	if a.Card != 0 || a.Pile != nil || a.Call || a.Color != "" {
		return errors.New("操作参数无效")
	}
	seat := s.Turn
	switch a.Type {
	case "draw":
		if !s.project(seat).CanDraw {
			return errors.New("有牌可接，不能摸牌")
		}
		if s.draw(seat, 1) == 0 {
			s.Last = &Event{Seat: seat, Text: "无牌可摸，过牌"}
			break
		}
		s.Last = &Event{Seat: seat, Text: "摸了一张"}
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
		s.Last = &Event{Seat: seat, Text: "保留摸牌"}
		s.Drawn = 0
	default:
		return errors.New("未知操作")
	}
	s.Turn = s.next(1)
	return nil
}

func apply(c gameapi.Context, m gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	s, err := decode(m)
	if err != nil {
		return m, err
	}
	if m.Result != nil || c.Actor != s.Turn {
		return m, errors.New("当前不能行动")
	}
	var a action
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

func reclaim(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
	if m.Result == nil && slices.Contains(m.TimeoutActors, c.Actor) && m.Deadline <= c.Now.UnixMilli() {
		m.Deadline = c.Now.Add(window).UnixMilli()
	}
	return m, nil
}
