package dune2

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"io"
	"slices"
)

type Options struct {
	Economy string   `json:"economy"`
	Map     string   `json:"map"`
	Edition string   `json:"edition"`
	Houses  []string `json:"houses"`
}
type Action struct {
	Type   string `json:"type"`
	Kind   string `json:"kind,omitempty"`
	ID     int    `json:"id,omitempty"`
	IDs    []int  `json:"ids,omitempty"`
	Mode   string `json:"mode,omitempty"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Target int    `json:"target,omitempty"`
}

func valid(b json.RawMessage, d any) bool {
	if len(b) == 0 || len(b) > 2048 || !bytes.HasPrefix(bytes.TrimSpace(b), []byte("{")) {
		return false
	}
	x := json.NewDecoder(bytes.NewReader(b))
	x.DisallowUnknownFields()
	return x.Decode(d) == nil && x.Decode(new(any)) == io.EOF
}
func options(n int, b json.RawMessage) (Options, error) {
	o := Options{Economy: "md", Map: "arrakis8", Edition: "remastered"}
	if n < 2 || n > 3 || len(b) > 0 && !valid(b, &o) || len(o.Houses) > 3 {
		return o, errors.New("请选择 2～3 个席位")
	}
	if o.Economy != "md" && o.Economy != "fast" {
		return o, errors.New("未知采矿节奏")
	}
	if o.Map == "skirmish" || o.Map == "rift" {
		o.Map = "arrakis8"
	}
	if !validMap(o.Map) {
		return o, errors.New("未知对战地图")
	}
	if o.Edition != "classic" && o.Edition != "remastered" {
		return o, errors.New("未知游戏版本")
	}
	for _, k := range o.Houses {
		if masks[k] == 0 {
			return o, errors.New("未知家族")
		}
	}
	for len(o.Houses) < n {
		o.Houses = append(o.Houses, houses[len(o.Houses)])
	}
	o.Houses = o.Houses[:n]
	return o, nil
}
func configure(n int, b json.RawMessage) (json.RawMessage, error) {
	o, e := options(n, b)
	if e != nil {
		return nil, e
	}
	return json.Marshal(o)
}
func prepare(c gameapi.PreparationContext, b, a json.RawMessage) (json.RawMessage, error) {
	var v struct {
		Economy string `json:"economy"`
		Map     string `json:"map"`
		Edition string `json:"edition"`
		Seat    int    `json:"seat"`
		House   string `json:"house"`
		Type    string `json:"type"`
	}
	o, e := options(c.Capacity, b)
	if e != nil {
		return nil, e
	}
	if !valid(a, &v) || c.Actor < 0 || c.Actor >= len(c.Bots) {
		return nil, errors.New("无效准备请求")
	}
	if v.Type == "economy" {
		if !c.Host || v.House != "" || v.Map != "" || v.Edition != "" || v.Economy != "md" && v.Economy != "fast" {
			return nil, errors.New("仅房主可调整采矿节奏")
		}
		o.Economy = v.Economy
		return json.Marshal(o)
	}
	if v.Economy != "" {
		return nil, errors.New("无效采矿设置")
	}
	if v.Type == "map" {
		if !c.Host || v.House != "" || v.Edition != "" || v.Map == "skirmish" || v.Map == "rift" || !validMap(v.Map) {
			return nil, errors.New("仅房主可选择有效地图")
		}
		o.Map = v.Map
		return json.Marshal(o)
	}
	if v.Map != "" {
		return nil, errors.New("无效地图请求")
	}
	if v.Type == "edition" {
		if !c.Host || v.House != "" || v.Edition != "classic" && v.Edition != "remastered" {
			return nil, errors.New("仅房主可以选择游戏版本")
		}
		o.Edition = v.Edition
		return json.Marshal(o)
	}
	if v.Edition != "" || v.Type != "" && v.Type != "house" || masks[v.House] == 0 || c.Actor < 0 || c.Actor >= len(c.Bots) || v.Seat < 0 || v.Seat >= len(c.Bots) || v.Seat >= c.Capacity || v.Seat != c.Actor && !(c.Host && c.Bots[v.Seat]) {
		return nil, errors.New("只能选择自己或所管理电脑的家族")
	}
	o.Houses[v.Seat] = v.House
	return json.Marshal(o)
}
func reconcile(c gameapi.SeatChange, b, a json.RawMessage) (json.RawMessage, error) {
	now, e := options(c.Capacity, a)
	if e != nil {
		return nil, e
	}
	old, e := options(3, b)
	if e != nil {
		return nil, e
	}
	for i, prior := range c.Previous {
		if prior >= 0 && prior < len(old.Houses) && i < len(now.Houses) {
			now.Houses[i] = old.Houses[prior]
		}
	}
	return json.Marshal(now)
}
func (s *State) envelope() (gameapi.Match, error) {
	m := gameapi.Match{Schema: 1, Attention: []int{}, SystemDeadline: s.Next, PrivateSystemDeadline: true}
	for i, p := range s.Players {
		if p.Out {
			m.Eliminated = append(m.Eliminated, i)
		} else if s.Result == nil {
			m.Actors = append(m.Actors, i)
		}
	}
	if s.Result != nil {
		m.SystemDeadline = 0
		m.Result = &gameapi.Result{Winners: s.Result.Winners, Ranks: s.Result.Ranks, Draw: s.Result.Draw}
	}
	b, e := json.Marshal(s)
	m.Data = b
	return m, e
}
func decode(m gameapi.Match) (*State, error) {
	var s State
	if m.Schema != 1 || json.Unmarshal(m.Data, &s) != nil || len(s.Players) < 2 || len(s.Players) > 3 || len(s.Known) != len(s.Players) {
		return nil, errors.New("沙丘对局版本不兼容")
	}
	if s.Map == "" {
		s.Map = "skirmish"
	}
	if !validMap(s.Map) {
		return nil, errors.New("地图不可用")
	}
	for _, bits := range s.Known {
		if len(bits) != s.size()/8 {
			return nil, errors.New("地图尺寸异常")
		}
	}
	s.rebuild()
	return &s, nil
}
func start(c gameapi.Context, b json.RawMessage) (gameapi.Match, error) {
	o, e := options(c.Players, b)
	if e != nil {
		return gameapi.Match{}, e
	}
	s := initial(o.Houses, c.Now.UnixMilli(), o.Map)
	s.OriginalEconomy = o.Economy == "md"
	return s.envelope()
}
func apply(c gameapi.Context, m gameapi.Match, b json.RawMessage) (gameapi.Match, error) {
	var a Action
	if m.Result != nil || !slices.Contains(m.Actors, c.Actor) || !valid(b, &a) {
		return m, errors.New("无效指令")
	}
	s, e := decode(m)
	if e != nil {
		return m, e
	}
	if c.Players != len(s.Players) || c.Actor < 0 || c.Actor >= c.Players {
		return m, errors.New("席位不一致")
	}
	if e = s.command(c.Actor, a); e != nil {
		return m, e
	}
	s.cleanup()
	return s.envelope()
}
func timer(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
	if m.Result != nil || m.SystemDeadline > c.Now.UnixMilli() {
		return m, nil
	}
	s, e := decode(m)
	if e != nil {
		return m, e
	}
	now := c.Now.UnixMilli()
	s.Next = m.SystemDeadline
	for n := 0; n < 3 && s.Next <= now && s.Result == nil; n++ {
		s.step()
		s.Next += period
	}
	if s.Next <= now {
		s.Next = now + period
	}
	return s.envelope()
}
func Module() gameapi.Module {
	return gameapi.Module{ID: "dune2", Name: "沙丘 2", MinPlayers: 2, MaxPlayers: 3, Configure: configure, Prepare: prepare, ReconcileSeats: reconcile, Start: start, Apply: apply, OnTimer: timer, Realtime: true,
		View: view, SyncSnapshot: view, StreamView: stream, BotAction: botAction,
		Reclaim: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { return m, nil },
		AcceptStale: func(c gameapi.Context, m gameapi.Match, b json.RawMessage) bool {
			return m.Result == nil && slices.Contains(m.Actors, c.Actor) && c.Version >= c.RequestedVersion && c.Version-c.RequestedVersion <= 24
		},
		IsPlayerInput: func(_ gameapi.Context, _ gameapi.Match, b json.RawMessage) bool {
			var a Action
			return valid(b, &a) && a.Type != ""
		}}
}
