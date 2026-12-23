package dune2

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"maps"
	"slices"
)

type Projection struct {
	Map     string      `json:"map,omitempty"`
	Tick    int         `json:"tick"`
	Players []Player    `json:"players"`
	Units   []Unit      `json:"units"`
	Spice   map[int]int `json:"spice"`
	Base    map[int]int `json:"base"`
	Effects []Effect    `json:"effects"`
	Worm    *Point      `json:"worm,omitempty"`
	Terrain string      `json:"terrain,omitempty"`
	Sight   []byte      `json:"sight"`
	Known   []byte      `json:"known"`
}

func view(m gameapi.Match, p int) (any, error) {
	s, e := decode(m)
	if e != nil {
		return nil, e
	}
	if p < -1 || p >= len(s.Players) {
		return nil, errors.New("无效观察席位")
	}
	v := Projection{Map: s.Map, Tick: s.Tick, Players: s.Players, Units: []Unit{}, Terrain: string(s.ground[:s.size()]), Sight: make([]byte, s.size()/8), Known: make([]byte, s.size()/8), Base: map[int]int{}, Spice: map[int]int{}, Effects: []Effect{}}
	if s.Result != nil {
		p = -1
	}
	for i := range v.Players {
		if p >= 0 && i != p {
			b := v.Players[i]
			v.Players[i] = Player{House: b.House, Color: b.Color, Home: b.Home, Out: b.Out}
		}
	}
	visible := func(x, y int) bool { return p < 0 || s.visibility[p][s.cell(x, y)] }
	for i := 0; i < s.size(); i++ {
		bit := byte(1 << uint(i%8))
		if p < 0 || s.visibility[p][i] {
			v.Sight[i/8] |= bit
		}
		if p < 0 || s.Known[p][i/8]&bit > 0 {
			v.Known[i/8] |= bit
		}
	}
	if s.WormWait == 0 && visible(s.Worm.X, s.Worm.Y) {
		v.Worm = &s.Worm
	}
	for i, n := range s.Spice {
		if p < 0 || s.visibility[p][i] {
			v.Spice[i] = n
		}
	}
	for i, n := range s.Base {
		if p < 0 || s.visibility[p][i] {
			v.Base[i] = n
		}
	}
	for _, u := range s.Units {
		if !s.visible(p, u) {
			continue
		}
		a := *u
		if p != u.Owner {
			a.Goal = nil
			a.Queue = nil
			a.Time = 0
			a.Cargo = 0
			a.Origin = Point{}
			a.Mode = ""
			a.Target = 0
			a.Ready = 0
			a.Loyal = 0
			a.Until = 0
		}
		v.Units = append(v.Units, a)
	}
	for _, f := range s.Effects {
		if visible(f.X, f.Y) && visible(f.To.X, f.To.Y) {
			v.Effects = append(v.Effects, f)
		}
	}
	return v, nil
}

type cursor struct {
	Seat int
	View Projection
}

func sameUnit(a, b Unit) bool {
	return a.ID == b.ID && a.Owner == b.Owner && a.Kind == b.Kind && a.X == b.X && a.Y == b.Y && a.HP == b.HP && a.Build == b.Build && slices.Equal(a.Queue, b.Queue) && a.Time == b.Time && a.Ready == b.Ready && a.Mode == b.Mode && (a.Goal == nil && b.Goal == nil || a.Goal != nil && b.Goal != nil && *a.Goal == *b.Goal) && a.Origin == b.Origin && a.Target == b.Target && a.Move == b.Move && a.Fire == b.Fire && a.Face == b.Face && a.Cargo == b.Cargo && a.Repair == b.Repair && a.Loyal == b.Loyal && a.Until == b.Until
}
func stream(m gameapi.Match, p int, prior string) (gameapi.StreamViewResult, error) {
	data, e := view(m, p)
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	v := data.(Projection)
	var previous cursor
	next := v
	next.Terrain = ""
	next.Effects = nil
	mem, e := json.Marshal(cursor{p, next})
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	out := gameapi.StreamViewResult{Data: v, Cursor: string(mem)}
	if prior == "" || json.Unmarshal([]byte(prior), &previous) != nil || previous.Seat != p || previous.View.Map != v.Map || previous.View.Tick > v.Tick || m.Result != nil {
		return out, nil
	}
	old := previous.View
	changes := map[string]any{"delta": true, "tick": v.Tick, "from": old.Tick, "effects": v.Effects, "worm": v.Worm}
	if !slices.Equal(old.Players, v.Players) {
		changes["players"] = v.Players
	}
	if !maps.Equal(old.Base, v.Base) {
		changes["base"] = v.Base
	}
	if !maps.Equal(old.Spice, v.Spice) {
		changes["spice"] = v.Spice
	}
	if !bytes.Equal(old.Known, v.Known) {
		changes["known"] = v.Known
	}
	if !bytes.Equal(old.Sight, v.Sight) {
		changes["sight"] = v.Sight
	}
	var updated []Unit
	var removed []int
	i := 0
	for _, u := range v.Units {
		for i < len(old.Units) && old.Units[i].ID < u.ID {
			removed = append(removed, old.Units[i].ID)
			i++
		}
		if i == len(old.Units) || old.Units[i].ID != u.ID {
			updated = append(updated, u)
			continue
		}
		if !sameUnit(old.Units[i], u) {
			updated = append(updated, u)
		}
		i++
	}
	for ; i < len(old.Units); i++ {
		removed = append(removed, old.Units[i].ID)
	}
	if len(updated) > 0 {
		changes["updated"] = updated
	}
	if len(removed) > 0 {
		changes["removed"] = removed
	}
	out.Data = changes
	return out, nil
}
