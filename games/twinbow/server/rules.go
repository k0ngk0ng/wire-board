package twinbow

import (
	"errors"
	"fmt"
	"slices"
)

func (s *state) play(a action) error {
	seat := s.Turn
	hand := s.Hands[seat]
	i := slices.Index(hand, a.Card)
	if s.Phase != "play" || i < 0 || s.Drawn != 0 && a.Card != s.Drawn || a.Call && len(hand) != 2 {
		return errors.New("这张牌当前不能出")
	}
	card := s.card(a.Card)
	if !card.Playable {
		return errors.New("颜色、数字或功能不匹配")
	}
	if card.Rank >= wild {
		if !slices.Contains(colors, a.Color) {
			return errors.New("请选择颜色")
		}
	} else if a.Color != "" {
		return errors.New("此牌不能指定颜色")
	}
	illegal := card.Rank == drawFour && s.sameColor(hand)
	s.Uno = -1
	s.Discard = append(s.Discard, s.Top)
	s.Top, s.Color = card.ID, card.Color
	if card.Rank >= wild {
		s.Color = a.Color
	}
	s.Hands[seat] = slices.Delete(hand, i, i+1)
	s.Drawn = 0
	s.Proof = nil
	text := colorNames[card.Color] + labels[card.Rank]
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
		text += fmt.Sprintf(" · 下家摸 %d 张并跳过", n)
		steps = 2
	case wild:
		text = "万能 · " + colorNames[a.Color]
	case drawFour:
		text = "万能加四 · " + colorNames[a.Color] + " · 等待下家"
		s.Pending = &pending{Offender: seat, Target: s.next(1), Illegal: illegal, Cards: slices.Clone(s.Hands[seat])}
		s.Phase = "draw4"
	}
	if len(s.Hands[seat]) == 1 {
		if a.Call {
			text += " · UNO！"
		} else {
			s.Uno = seat
		}
	}
	s.Last = &Event{Seat: seat, Text: text}
	if s.Phase == "draw4" {
		s.Turn = s.Pending.Target
		return nil
	}
	if len(s.Hands[seat]) == 0 {
		s.finishRound(seat)
	} else {
		s.Turn = s.next(steps)
	}
	return nil
}
func (s *state) response(kind string) {
	p := s.Pending
	s.Pending = nil
	s.Phase = "play"
	s.Uno = -1
	s.Drawn = 0
	s.Last = &Event{Seat: p.Target}
	if kind == "challenge" {
		s.Proof = &proof{Viewer: p.Target, Offender: p.Offender, Illegal: p.Illegal, Cards: p.Cards}
		if p.Illegal {
			s.draw(p.Offender, 4)
			s.Last.Text = "质疑成功 · 出牌者摸 4 张"
			return
		}
		s.draw(p.Target, 6)
		s.Last.Text = "质疑失败 · 摸 6 张并跳过"
	} else {
		s.draw(p.Target, 4)
		s.Last.Text = "接受加四 · 摸 4 张并跳过"
	}
	if len(s.Hands[p.Offender]) == 0 {
		s.finishRound(p.Offender)
	} else {
		s.Turn = s.next(1)
	}
}
func (s *state) act(actor int, a action) error {
	if a.Type == "play" {
		if actor != s.Turn {
			return errors.New("请等待你的回合")
		}
		return s.play(a)
	}
	if a.Card != 0 || a.Call {
		return errors.New("操作参数无效")
	}
	if a.Type == "color" {
		if actor != s.Turn || s.Phase != "color" || !slices.Contains(colors, a.Color) {
			return errors.New("当前不能选色")
		}
		s.Color, s.Phase = a.Color, "play"
		s.Last = &Event{Seat: actor, Text: "起手万能 · " + colorNames[a.Color]}
		return nil
	}
	if a.Color != "" {
		return errors.New("操作不接受颜色")
	}
	if a.Type == "uno" || a.Type == "catch" {
		if s.Uno < 0 || s.Phase != "play" && s.Phase != "draw4" {
			return errors.New("没有漏喊 UNO")
		}
		target := s.Uno
		if a.Type == "uno" {
			if actor != target {
				return errors.New("只能补喊自己的 UNO")
			}
			s.Last = &Event{Seat: actor, Text: "UNO！"}
		} else {
			if actor == target {
				return errors.New("不能抓自己")
			}
			s.draw(target, 2)
			s.Last = &Event{Seat: actor, Text: fmt.Sprintf("抓到 %d 号位漏喊 UNO · 补摸 2 张", target+1)}
		}
		s.Uno = -1
		return nil
	}
	if actor != s.Turn {
		return errors.New("请等待你的回合")
	}
	if s.Phase == "draw4" {
		if a.Type != "accept" && a.Type != "challenge" {
			return errors.New("请接受加四或质疑")
		}
		s.response(a.Type)
		return nil
	}
	if s.Phase == "round" {
		if a.Type != "next" {
			return errors.New("本轮已结束")
		}
		s.Dealer = (s.Dealer + 1) % len(s.Hands)
		s.Round++
		s.deal()
		s.Last = &Event{Seat: actor, Text: fmt.Sprintf("第 %d 轮", s.Round)}
		return nil
	}
	if s.Phase != "play" {
		return errors.New("当前不能出牌")
	}
	if a.Type == "draw" {
		if s.Drawn != 0 {
			return errors.New("本回合已经摸过牌")
		}
		s.Uno = -1
		s.Proof = nil
		s.Last = &Event{Seat: actor, Text: "摸 1 张"}
		if s.draw(actor, 1) == 0 {
			s.Turn = s.next(1)
			s.Last.Text = "无牌可摸 · 过牌"
			return nil
		}
		hand := s.Hands[actor]
		id := hand[len(hand)-1]
		if s.card(id).Playable {
			s.Drawn = id
		} else {
			s.Turn = s.next(1)
		}
		return nil
	}
	if a.Type == "pass" && s.Drawn != 0 {
		s.Uno, s.Drawn = -1, 0
		s.Proof = nil
		s.Last = &Event{Seat: actor, Text: "保留摸牌 · 过牌"}
		s.Turn = s.next(1)
		return nil
	}
	return errors.New("操作无效")
}
