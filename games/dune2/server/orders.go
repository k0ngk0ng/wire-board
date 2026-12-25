package dune2

import (
	"errors"
	"slices"
)

func (s *State) effect(k string, a, b Point, p int) {
	s.event(k, a, b, p, 0)
}
func (s *State) event(k string, a, b Point, p, flight int) {
	s.EventID++
	seen := 0
	for i := range s.Players {
		if s.visibility[i][s.cell(a.X, a.Y)] && s.visibility[i][s.cell(b.X, b.Y)] {
			seen |= 1 << i
		}
	}
	s.Effects = append(s.Effects, Effect{ID: s.EventID, Tick: s.Tick, Seen: seen, Flight: flight, Kind: k, X: a.X, Y: a.Y, To: b, Owner: p})
}
func (s *State) production(p int) int {
	n := 0
	for _, u := range s.Units {
		if u.Owner == p {
			if u.Kind != "yard" {
				n += len(u.Queue)
			}
			if u.mobile() {
				n++
			}
		}
	}
	return n
}
func (s *State) command(p int, a Action) error {
	if !s.inside(a.X, a.Y) {
		return errors.New("目标不在战场上")
	}
	point := Point{a.X, a.Y}
	pl := &s.Players[p]
	v := specs[a.Kind]
	switch a.Type {
	case "surrender":
		for _, u := range s.Units {
			if u.Owner == p {
				u.HP = 0
			}
		}
		return nil
	case "produce", "build":
		yard := s.index[a.ID]
		if yard == nil || yard.Owner != p || yard.Kind != "yard" || yard.Build != 0 || v.From != "yard" {
			return errors.New("请选择己方建造厂")
		}
		if a.Type == "produce" {
			if len(yard.Queue) > 0 || !s.available(p, v) {
				return errors.New("当前不可生产该建筑")
			}
			if pl.Credits < v.Cost {
				return errors.New("资金不足")
			}
			yard.Queue = []string{v.Kind}
			yard.Work = 0
			yard.Time = v.Ticks
			return nil
		}
		if len(yard.Queue) != 1 || yard.Queue[0] != a.Kind || yard.Time != 0 {
			return errors.New("请等待生产完成")
		}
		mask := s.placement(p, a.Kind, a.X, a.Y, nil)
		if mask == 0 {
			return errors.New("请选择紧邻己方建筑的空闲岩地")
		}
		if a.Kind == "slab" || a.Kind == "tile" {
			if a.Kind == "slab" && s.Slabs == nil {
				s.Slabs = map[int]int{}
			}
			for i := 0; i < v.W*v.H; i++ {
				if mask&(1<<i) == 0 {
					continue
				}
				cell := s.cell(a.X+i%v.W, a.Y+i/v.W)
				delete(s.Ruins, cell)
				s.Base[cell] = p + 1
				if a.Kind == "slab" {
					s.Slabs[cell] = i + 1
				}
			}
			s.effect("build", point, point, p)
		} else {
			if s.count(p, "") >= limit+38 {
				return errors.New("已到基地规模上限")
			}
			s.add(p, a.Kind, a.X, a.Y).Build = 2
		}
		yard.Queue = nil
		return nil
	case "order":
		if len(a.IDs) == 0 || len(a.IDs) > limit || !slices.Contains([]string{"move", "attack", "guard", "harvest", "return", "stop", "patrol", "hunt"}, a.Mode) {
			return errors.New("请选择部队和命令")
		}
		target := s.index[a.Target]
		if a.Target != 0 && (target == nil || target.Owner == p || !s.visible(p, target) || a.Mode != "attack") {
			return errors.New("目标不可见")
		}
		for _, id := range a.IDs {
			u := s.index[id]
			if u == nil || u.Owner != p || !u.mobile() || u.Dock != 0 {
				return errors.New("无法控制这支部队")
			}
			if (a.Mode == "harvest" || a.Mode == "return") && u.Kind != "harvester" {
				return errors.New("需要采集车")
			}
		}
		for _, id := range a.IDs {
			u := s.index[id]
			if a.Mode == "guard" || a.Mode == "stop" {
				u.order(a.Mode, nil, 0)
			} else {
				u.order(a.Mode, &point, a.Target)
			}
			if a.Mode == "patrol" {
				u.Origin = u.pos()
			}
			if a.Mode == "return" && s.occupied[s.cell(a.X, a.Y)] == nil {
				u.Goal = nil
			}
		}
		return nil
	}
	u := s.index[a.ID]
	if u == nil || u.Owner != p || u.HP <= 0 {
		return errors.New("未选中己方目标")
	}
	d := specs[u.Kind]
	if a.Type == "sell" && !u.mobile() && u.Kind != "yard" {
		refund := d.Cost * u.HP / (2 * d.HP)
		if u.Build > 0 {
			refund = d.Cost
		}
		for _, k := range u.Queue {
			refund += specs[k].Cost
		}
		pl.Credits += refund
		u.Queue = nil
		u.HP = 0
		return nil
	}
	if u.Build > 0 {
		return errors.New("建筑尚未完成")
	}
	switch a.Type {
	case "repair":
		if u.mobile() {
			return errors.New("车辆需前往维修厂")
		}
		if u.HP >= d.HP {
			return errors.New("无需维修")
		}
		u.Repair = !u.Repair
	case "train":
		market := u.Kind == "starport" && listed("carryall,thopter,launcher,tank,siege,trike,raider,quad,mcv", a.Kind)
		if !market && (!listed(v.From, u.Kind) || !s.available(p, v)) || v.Speed == 0 || market && v.Mask&masks[pl.House] == 0 && a.Kind != "launcher" {
			return errors.New("该工厂无法生产此单位")
		}
		if pl.Credits < v.Cost {
			return errors.New("资金不足")
		}
		if len(u.Queue) >= 5 || s.production(p) >= limit {
			return errors.New("生产队列或兵力已满")
		}
		pl.Credits -= v.Cost
		if len(u.Queue) == 0 {
			u.Work = 0
			u.Time = duration(u.Kind, v)
		}
		u.Queue = append(u.Queue, v.Kind)
	case "cancel":
		if len(u.Queue) == 0 {
			return errors.New("队列为空")
		}
		i := len(u.Queue) - 1
		order := specs[u.Queue[i]]
		if u.Kind == "yard" {
			pl.Credits += paid(order, u.Time)
		} else {
			pl.Credits += order.Cost
		}
		u.Queue = u.Queue[:i]
		if i == 0 {
			u.Work = 0
			u.Time = 0
		}
	case "rally":
		if !listed("light,heavy,high,wor,barracks,starport", u.Kind) {
			return errors.New("请选择生产建筑")
		}
		u.Goal = &point
	case "deploy":
		if u.Until > 0 {
			return errors.New("临时控制的基地车无法展开")
		}
		if u.Kind != "mcv" || !s.legal(p, "yard", u.X, u.Y, u) {
			return errors.New("请移至空旷岩地展开")
		}
		u.HP = 0
		s.add(p, "yard", u.X, u.Y)
	case "detonate":
		if u.Kind != "devastator" {
			return errors.New("请选择毁灭者")
		}
		s.demolish(u, u.center())
	case "power":
		if u.Kind != "palace" || u.Ready > 0 || s.low(p) {
			return errors.New("王宫未就绪或电力不足")
		}
		return s.usePower(u, point)
	default:
		return errors.New("指令不存在")
	}
	return nil
}
func paid(v Spec, remaining int) int {
	return v.Cost * (v.Ticks - remaining) / v.Ticks
}
func duration(factory string, v Spec) int {
	if factory == "starport" {
		return 32
	}
	return v.Ticks
}

func (s *State) build(u *Unit) {
	p := &s.Players[u.Owner]
	if u.DeliveryDue {
		s.deliverHarvester(u)
	}
	if u.Kind == "palace" && u.Build == 0 {
		u.advanceCharge(clockPerStep, s.low(u.Owner))
	}
	if s.low(u.Owner) && s.Tick%2 != 0 && u.Kind != "wind" {
		return
	}
	v := specs[u.Kind]
	if u.Build > 0 {
		u.Build--
		if u.Build == 0 {
			paved := 0
			for y := u.Y; y < u.Y+v.H; y++ {
				for x := u.X; x < u.X+v.W; x++ {
					if s.Base[s.cell(x, y)] == u.Owner+1 {
						paved++
					}
				}
			}
			uncovered := (v.W*v.H - paved) * 256 / (v.W * v.H)
			u.HP = max(1, u.HP-(v.HP/2*uncovered+80)/256)
			if u.Kind == "refinery" {
				s.deliverHarvester(u)
			}
			s.effect("build", u.aim(), u.aim(), u.Owner)
		}
		return
	}
	if u.Repair {
		if (s.Tick*clockPerStep)%30000 >= clockPerStep {
			return
		}
		price := (v.Cost*(8*256/v.HP) + 80) / 256
		if u.Kind == "palace" {
			price = 0
		}
		if p.Credits < price || u.HP >= v.HP {
			u.Repair = false
			return
		}
		u.HP = min(v.HP, u.HP+14)
		p.Credits -= price
		u.Repair = u.HP < v.HP
		return
	}
	if u.Kind == "repair" && p.Credits > 0 {
		for _, b := range s.Units {
			if b.Owner != u.Owner || b.HP <= 0 || !b.mobile() || b.HP == specs[b.Kind].HP || u.distance(b.pos()) > 2 {
				continue
			}
			b.HP = min(specs[b.Kind].HP, b.HP+12)
			p.Credits--
			break
		}
	}
	if u.Kind != "palace" && u.Ready > 0 && !s.low(u.Owner) {
		u.Ready--
	}
	if len(u.Queue) == 0 {
		return
	}
	if u.Time > 0 {
		if u.Kind != "starport" {
			const interval = 30000 * 256
			rate := max(1, 256*u.HP/v.HP)
			u.Work += clockPerStep * rate
			if u.Work < interval {
				return
			}
			u.Work -= interval
		}
		if u.Kind == "yard" {
			plan := specs[u.Queue[0]]
			debit := paid(plan, u.Time-1) - paid(plan, u.Time)
			if p.Credits < debit {
				return
			}
			p.Credits -= debit
		}
		u.Time--
	}
	if u.Kind == "yard" || u.Time > 0 {
		return
	}
	b := s.spawn(u.Owner, u.Queue[0], u.aim())
	if b == nil {
		return
	}
	u.Work = 0
	if b.air() {
		b.Mode = "hunt"
	}
	if u.Goal != nil && b.Kind != "harvester" {
		b.order("move", u.Goal, 0)
	}
	if u.Kind == "starport" {
		s.effect("frigate", u.aim(), b.pos(), u.Owner)
	}
	s.effect("trained", u.aim(), b.pos(), u.Owner)
	u.Queue = u.Queue[1:]
	if len(u.Queue) > 0 {
		u.Time = duration(u.Kind, specs[u.Queue[0]])
	}
}
