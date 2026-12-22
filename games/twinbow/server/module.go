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

func Module() gameapi.Module {
	return gameapi.Module{ID: "twinbow", Name: "UNO", MinPlayers: 2, MaxPlayers: 10, Configure: configure, Start: start, View: view, Apply: apply, BotAction: botAction, Reclaim: reclaim}
}
func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	if players < 2 || players > 10 {
		return nil, errors.New("UNO 需要 2～10 人")
	}
	var fields map[string]any
	if len(raw) > 0 && (json.Unmarshal(raw, &fields) != nil || len(fields) > 0) {
		return nil, errors.New("UNO 使用经典规则")
	}
	return json.RawMessage("{}"), nil
}
func shuffle(cards []int) {
	rand.Shuffle(len(cards), func(i, j int) { cards[i], cards[j] = cards[j], cards[i] })
}
func start(c gameapi.Context, opts json.RawMessage) (gameapi.Match, error) {
	if _, err := configure(c.Players, opts); err != nil {
		return gameapi.Match{}, err
	}
	lottery := make([]int, deckSize)
	for i := range lottery {
		lottery[i] = i + 1
	}
	shuffle(lottery)
	dealer := -1
	highest := -1
	candidates := []int{}
	for seat := 0; seat < c.Players; seat++ {
		value := face(lottery[seat]).Rank
		if value >= reverse {
			value = 0
		}
		if value > highest {
			highest = value
			candidates = []int{seat}
		} else if value == highest {
			candidates = append(candidates, seat)
		}
	}
	dealer = candidates[rand.IntN(len(candidates))]
	s := state{Hands: make([][]int, c.Players), Dealer: dealer, Scores: make([]int, c.Players), Round: 1, Move: 1}
	s.deal()
	s.Last = &Event{Seat: dealer, Text: fmt.Sprintf("发牌 · 第 %d 轮", s.Round)}
	return s.match(c.Now, []string{"UNO 经典规则 · 累计 500 分获胜"})
}
func (s *state) deal() {
	s.Stock = make([]int, deckSize)
	for i := range s.Stock {
		s.Stock[i] = i + 1
	}
	shuffle(s.Stock)
	s.Hands = make([][]int, len(s.Hands))
	s.Discard = nil
	s.Top, s.Drawn, s.Uno, s.Winner = 0, 0, -1, -1
	s.Pending, s.Proof, s.RoundResult = nil, nil, nil
	s.Phase, s.Direction = "play", 1
	for round := 0; round < 7; round++ {
		for offset := 1; offset <= len(s.Hands); offset++ {
			s.draw((s.Dealer+offset)%len(s.Hands), 1)
		}
	}
	for {
		s.Top = s.Stock[len(s.Stock)-1]
		s.Stock = s.Stock[:len(s.Stock)-1]
		if face(s.Top).Rank != drawFour {
			break
		}
		s.Stock = append([]int{s.Top}, s.Stock...)
	}
	s.Color = face(s.Top).Color
	s.Turn = (s.Dealer + 1) % len(s.Hands)
	switch face(s.Top).Rank {
	case reverse:
		s.Direction = -1
		s.Turn = s.Dealer
	case skip:
		s.Turn = s.next(1)
	case plus:
		s.draw(s.Turn, 2)
		s.Turn = s.next(1)
	case wild:
		s.Color = ""
		s.Phase = "color"
	}
}
func view(m gameapi.Match, viewer int) (any, error) {
	if m.Schema == 1 {
		return legacyView(m, viewer)
	}
	s, err := decode(m)
	if err != nil {
		return nil, err
	}
	return s.project(viewer), nil
}
func (s *state) match(now time.Time, log []string) (gameapi.Match, error) {
	data, err := json.Marshal(s)
	m := gameapi.Match{Schema: 2, Data: data, Log: log}
	if s.Phase == "finished" {
		ranks := make([]int, len(s.Hands))
		for seat, score := range s.Scores {
			ranks[seat] = 1
			for _, other := range s.Scores {
				if other > score {
					ranks[seat]++
				}
			}
		}
		m.Result = &gameapi.Result{Winners: []int{s.Winner}, Ranks: ranks, Scores: slices.Clone(s.Scores)}
		return m, err
	}
	m.Actors = []int{s.Turn}
	if s.Uno >= 0 && (s.Phase == "play" || s.Phase == "draw4") {
		for seat := range s.Hands {
			if seat != s.Turn {
				m.Actors = append(m.Actors, seat)
			}
		}
	}
	m.Attention = []int{s.Turn}
	m.TimeoutActors = []int{s.Turn}
	m.Deadline = now.Add(window).UnixMilli()
	return m, err
}
func (s *state) next(steps int) int {
	n := len(s.Hands)
	return (s.Turn + n + steps*s.Direction) % n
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
func (s *state) finishRound(winner int) {
	result := &RoundResult{Winner: winner, Cards: make([][]Card, len(s.Hands))}
	for seat, hand := range s.Hands {
		for _, id := range hand {
			card := face(id)
			result.Points += points(card)
			result.Cards[seat] = append(result.Cards[seat], card)
		}
	}
	s.RoundResult = result
	s.Scores[winner] += result.Points
	s.Pending, s.Proof = nil, nil
	s.Uno, s.Drawn = -1, 0
	s.Phase = "round"
	s.Turn = s.Dealer
	s.Last.Text += fmt.Sprintf(" · 本轮 +%d 分", result.Points)
	if s.Scores[winner] >= 500 {
		s.Winner, s.Phase = winner, "finished"
	}
}
func apply(c gameapi.Context, m gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	if m.Schema == 1 {
		return legacyApply(c, m, raw)
	}
	s, err := decode(m)
	if err != nil {
		return m, err
	}
	if m.Result != nil || c.Actor < 0 || c.Actor >= len(s.Hands) {
		return m, errors.New("当前不能行动")
	}
	var a action
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if len(raw) > 1024 || decoder.Decode(&a) != nil || decoder.Decode(new(any)) != io.EOF || a.Move != s.Move {
		return m, errors.New("操作无效或已过期")
	}
	if err = s.act(c.Actor, a); err != nil {
		return m, err
	}
	s.Move++
	log := slices.Clone(m.Log[max(0, len(m.Log)-59):])
	log = append(log, fmt.Sprintf("%d 号位 · %s", c.Actor+1, s.Last.Text))
	next, err := s.match(c.Now, log)
	if a.Type == "catch" || a.Type == "uno" {
		next.Deadline = m.Deadline
	}
	return next, err
}
func reclaim(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
	if m.Schema == 1 {
		return legacyReclaim(c, m)
	}
	if m.Result == nil && slices.Contains(m.TimeoutActors, c.Actor) && m.Deadline <= c.Now.UnixMilli() {
		m.Deadline = c.Now.Add(window).UnixMilli()
	}
	return m, nil
}
