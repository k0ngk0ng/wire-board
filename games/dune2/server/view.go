package dune2

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"maps"
	"slices"
)

type Projectile struct {
	ID    int    `json:"id"`
	Kind  string `json:"kind"`
	Ammo  int    `json:"ammo"`
	Track []int  `json:"track"`
}

type Projection struct {
	Projectiles []Projectile `json:"projectiles"`
	Music       musicCue     `json:"music"`
	Ruins       map[int]int  `json:"ruins"`
	EventID     int          `json:"eventID,omitempty"`
	Map         string       `json:"map,omitempty"`
	Tick        int          `json:"tick"`
	Players     []Player     `json:"players"`
	Units       []Unit       `json:"units"`
	Spice       map[int]int  `json:"spice"`
	Base        map[int]int  `json:"base"`
	Slabs       map[int]int  `json:"slabs"`
	Effects     []Effect     `json:"effects"`
	Worms       []Point      `json:"worms,omitempty"`
	Terrain     string       `json:"terrain,omitempty"`
	Sight       []byte       `json:"sight"`
	Known       []byte       `json:"known"`
}

func view(m gameapi.Match, p int) (any, error) {
	s, e := decode(m)
	if e != nil {
		return nil, e
	}
	if p < -1 || p >= len(s.Players) {
		return nil, errors.New("无效观察席位")
	}
	v := Projection{Ruins: map[int]int{}, EventID: s.EventID, Map: s.Map, Tick: s.Tick, Players: s.Players, Units: []Unit{}, Terrain: string(s.ground[:s.size()]), Sight: make([]byte, s.size()/8), Known: make([]byte, s.size()/8), Base: map[int]int{}, Spice: map[int]int{}, Effects: []Effect{}}
	v.Projectiles = []Projectile{}
	if terrain, ok := campaigns[s.Map]; ok {
		v.Terrain = terrain.ground
	}
	v.Music = s.Music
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
	for _, shot := range s.Shots {
		if !shot.Homing || shot.Trajectory == nil || len(shot.Track) < 3 {
			continue
		}
		at := cellOf(shot.Trajectory.Position)
		if !s.inside(at.X, at.Y) || !visible(at.X, at.Y) {
			continue
		}
		track := slices.Clone(shot.Track)
		for i := 0; i < len(track); i += 3 {
			point := cellOf(Point{track[i], track[i+1]})
			if !s.inside(point.X, point.Y) || !visible(point.X, point.Y) {
				track = track[len(track)-3:]
				break
			}
		}
		v.Projectiles = append(v.Projectiles, Projectile{ID: shot.Event, Kind: shot.Kind, Ammo: shot.Trajectory.Ammo, Track: track})
	}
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
		v.Worms = append(v.Worms, s.Worm)
	}
	if s.OtherWorm != nil && s.OtherWait == 0 && visible(s.OtherWorm.X, s.OtherWorm.Y) {
		v.Worms = append(v.Worms, *s.OtherWorm)
	}
	for i, n := range s.Spice {
		if p < 0 || s.visibility[p][i] {
			v.Spice[i] = n
		}
	}
	for i, n := range s.Ruins {
		if p < 0 || s.visibility[p][i] {
			v.Ruins[i] = n
		}
	}
	v.Slabs = map[int]int{}
	for i, n := range s.Base {
		if p < 0 || s.visibility[p][i] {
			v.Base[i] = n
			if part := s.Slabs[i]; part != 0 {
				v.Slabs[i] = part
			}
		}
	}
	guides := map[int]bool{}
	for _, truck := range s.Units {
		if truck.Kind != "harvester" || truck.Mode != "return" || truck.Cargo < 1 || !s.visible(p, truck) {
			continue
		}
		if ref := s.destination(truck); ref != nil {
			guides[ref.ID] = true
		}
	}
	for _, u := range s.Units {
		if !s.visible(p, u) {
			continue
		}
		a := *u
		a.DeliveryDue = false
		a.Volley = false
		a.Guiding = guides[u.ID]
		a.SpiceSeed = 0
		a.Route = nil
		a.Transit = nil
		a.Destination = 0
		a.Work = 0
		a.Ready += a.Lock
		a.Lock = 0
		if p != u.Owner {
			a.Goal = nil
			a.Queue = nil
			a.Time = 0
			a.Cargo = 0
			a.Origin = Point{}
			if a.Kind != "harvester" || !listed("mining,enter,unload,exit,airlift,delivery,landing", a.Mode) {
				a.Mode = ""
			}
			a.Target = 0
			a.Ready = 0
			a.Loyal = 0
			a.Until = 0
		}
		v.Units = append(v.Units, a)
	}
	for _, f := range s.Effects {
		if p < 0 || f.Seen&(1<<p) != 0 {
			f.Seen = 0
			v.Effects = append(v.Effects, f)
		}
	}
	return v, nil
}

type cursor struct {
	Seat int
	View Projection
}

func sameProfile(a, b Unit) bool {
	return a.Guiding == b.Guiding && a.Dock == b.Dock && a.Owner == b.Owner && a.Kind == b.Kind && slices.Equal(a.Queue, b.Queue) && a.Mode == b.Mode && (a.Goal == nil && b.Goal == nil || a.Goal != nil && b.Goal != nil && *a.Goal == *b.Goal) && a.Origin == b.Origin && a.Target == b.Target && a.Repair == b.Repair && a.Loyal == b.Loyal && a.Until == b.Until
}

type motion [13]int

func pose(u Unit) motion {
	return motion{u.ID, u.X, u.Y, u.HP, u.Move, u.Fire, u.Face, u.Cargo, u.Time, u.Build, u.Ready, u.BayTicks, u.Turret}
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
	v.Effects = slices.DeleteFunc(v.Effects, func(e Effect) bool { return e.ID <= old.EventID })
	changes := map[string]any{"delta": true, "tick": v.Tick, "from": old.Tick, "effects": v.Effects, "eventID": v.EventID, "worms": v.Worms}
	if len(v.Projectiles) > 0 || len(old.Projectiles) > 0 {
		changes["projectiles"] = v.Projectiles
	}
	if old.Music != v.Music {
		changes["music"] = v.Music
	}
	if !slices.Equal(old.Players, v.Players) {
		changes["players"] = v.Players
	}
	if !maps.Equal(old.Ruins, v.Ruins) {
		changes["ruins"] = v.Ruins
	}
	if !maps.Equal(old.Slabs, v.Slabs) {
		changes["slabs"] = v.Slabs
	}
	if !maps.Equal(old.Base, v.Base) {
		changes["base"] = v.Base
	}
	if !maps.Equal(old.Spice, v.Spice) {
		deposits := map[int]int{}
		for n, q := range v.Spice {
			if old.Spice[n] != q {
				deposits[n] = q
			}
		}
		for n := range old.Spice {
			if v.Spice[n] == 0 {
				deposits[n] = 0
			}
		}
		if len(deposits) < len(v.Spice) {
			changes["deposits"] = deposits
		} else {
			changes["spice"] = v.Spice
		}
	}
	if !bytes.Equal(old.Known, v.Known) {
		changes["known"] = v.Known
	}
	if !bytes.Equal(old.Sight, v.Sight) {
		changes["sight"] = v.Sight
	}
	var updated []Unit
	var moving []motion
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
		if !sameProfile(old.Units[i], u) {
			updated = append(updated, u)
		} else if current := pose(u); current != pose(old.Units[i]) {
			moving = append(moving, current)
		}
		i++
	}
	for ; i < len(old.Units); i++ {
		removed = append(removed, old.Units[i].ID)
	}
	if len(moving) > 0 {
		changes["motion"] = moving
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
