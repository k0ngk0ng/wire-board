package engine

type BotTarget struct {
	ID    int `json:"id"`
	Type  int `json:"type"`
	Owner int `json:"owner"`
	X     int `json:"x"`
	Y     int `json:"y"`
	Seen  int `json:"seen"`
}

type BotUnit struct {
	ID   int `json:"id"`
	Type int `json:"type"`
}

type BotPatrol struct {
	ID    int `json:"id"`
	Type  int `json:"type"`
	X     int `json:"x"`
	Y     int `json:"y"`
	Until int `json:"until"`
}

type BotState struct {
	Orders       []BotPatrol `json:"orders,omitempty"`
	Patrol       []BotPatrol `json:"patrol,omitempty"`
	SearchSerial int         `json:"searchSerial"`
	Remembered   []BotTarget `json:"remembered,omitempty"`
	Group        []BotUnit   `json:"group,omitempty"`
	GroupNext    int         `json:"groupNext"`
	GroupX       int         `json:"groupX"`
	GroupY       int         `json:"groupY"`
	LastGroup    int         `json:"lastGroup"`
	Raiding      bool        `json:"raiding"`
	TargetIndex  int         `json:"targetIndex"`
	NextFrame    int         `json:"nextFrame"`
	DeployFrame  int         `json:"deployFrame"`
	ArmyIndex    int         `json:"armyIndex"`
	Pending      bool        `json:"pending"`
	OrderID      int         `json:"orderID"`
	OrderType    int         `json:"orderType"`
	TargetX      int         `json:"targetX"`
	TargetY      int         `json:"targetY"`
}

func BotDecision(view WorldView, seat int, state *BotState) (WorldAction, bool) {
	if view.Frame < state.NextFrame {
		return WorldAction{}, false
	}
	state.NextFrame = view.Frame + 4
	owner := seat + 12
	owned := map[string]int{}
	army := []WorldObject{}
	for _, object := range view.Objects {
		if object.Sub != 0 || object.Owner != owner {
			continue
		}
		owned[object.Name]++
		if object.Type == 1 || object.Type == 2 || object.Type == 3 || object.Type == 16 {
			if object.Name != "MCV" && object.Name != "HARV" && object.Name != "TRUK" && object.Name != "E6" && object.Name != "MEDI" && object.Name != "MECH" {
				army = append(army, object)
			}
		}
	}
	for _, object := range view.Objects {
		if object.Owner < 12 || object.Owner == owner || object.Strength <= 0 || object.Sub != 0 || object.Type != 1 && object.Type != 2 && object.Type != 3 && object.Type != 4 && object.Type != 16 || view.Allies&(1<<uint32(object.Owner)) != 0 {
			continue
		}
		target := BotTarget{object.ID, object.Type, object.Owner, object.CenterX, object.CenterY, view.Frame}
		found := false
		for index := range state.Remembered {
			old := state.Remembered[index]
			if old.ID == target.ID && old.Type == target.Type && old.Owner == target.Owner {
				state.Remembered[index] = target
				found = true
				break
			}
		}
		if !found {
			state.Remembered = append(state.Remembered, target)
		}
	}
	remembered := state.Remembered[:0]
	for _, target := range state.Remembered {
		cell := (target.Y/24-view.Map.Y)*view.Map.Width + target.X/24 - view.Map.X
		if target.Seen != view.Frame && cell >= 0 && cell < len(view.Fog) && view.Fog[cell] == '2' {
			continue
		}
		if view.Frame-target.Seen <= 18000 {
			remembered = append(remembered, target)
		}
	}
	state.Remembered = remembered
	if len(state.Remembered) > 64 {
		state.Remembered = state.Remembered[len(state.Remembered)-64:]
	}
	if len(state.Group) > 0 {
		for state.GroupNext < len(state.Group) {
			unit := state.Group[state.GroupNext]
			state.GroupNext++
			for _, object := range army {
				if object.ID == unit.ID && object.Type == unit.Type {
					return WorldAction{Kind: "selectAdd", ObjectType: unit.Type, ID: unit.ID}, true
				}
			}
		}
		state.Group = nil
		state.LastGroup = view.Frame
		return WorldAction{Kind: "command", X: state.GroupX, Y: state.GroupY}, true
	}
	if state.Pending {
		state.Pending = false
		for _, object := range view.Objects {
			if object.ID == state.OrderID && object.Type == state.OrderType && object.Owner == owner {
				if object.Selected {
					if object.Name == "MCV" {
						state.DeployFrame = view.Frame + 90
					}
					return WorldAction{Kind: "command", X: state.TargetX, Y: state.TargetY}, true
				}
			}
		}
	}
	order := func(object WorldObject, x, y int) (WorldAction, bool) {
		if object.Name != "MCV" {
			kept := state.Orders[:0]
			for _, previous := range state.Orders {
				if previous.ID == object.ID && previous.Type == object.Type && view.Frame < previous.Until {
					return WorldAction{}, false
				}
				if view.Frame < previous.Until {
					kept = append(kept, previous)
				}
			}
			state.Orders = append(kept, BotPatrol{object.ID, object.Type, x, y, view.Frame + 60})
			if len(state.Orders) > 64 {
				state.Orders = state.Orders[len(state.Orders)-64:]
			}
		}
		state.Pending = true
		state.OrderID = object.ID
		state.OrderType = object.Type
		state.TargetX = x
		state.TargetY = y
		return WorldAction{Kind: "select", ObjectType: object.Type, ID: object.ID}, true
	}
	for _, object := range view.Objects {
		if object.Name == "MCV" && object.Owner == owner && view.Frame >= state.DeployFrame {
			return order(object, object.CenterX, object.CenterY)
		}
	}
	for _, item := range view.Buildables {
		if !item.Completed || item.Type != 15 {
			continue
		}
		if len(view.Placement) == 0 {
			return WorldAction{Kind: "placement", ObjectType: item.BuildableType, ID: item.ID}, true
		}
		if x, y, ok := FindPlacement(view, item); ok {
			return WorldAction{Kind: "place", ObjectType: item.BuildableType, ID: item.ID, X: x, Y: y}, true
		}
		return WorldAction{Kind: "cancel", ObjectType: item.BuildableType, ID: item.ID}, true
	}
	building := false
	vehicle := false
	infantry := false
	for _, item := range view.Buildables {
		if item.Constructing || item.Completed || item.Hold {
			building = building || item.Type == 15
			vehicle = vehicle || item.Type == 13
			infantry = infantry || item.Type == 12
		}
	}
	build := func(names ...string) (WorldAction, bool) {
		for _, name := range names {
			for _, item := range view.Buildables {
				if item.Name == name && item.Cost <= view.Credits && !item.Busy && !item.Constructing && !item.Completed {
					return WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}, true
				}
			}
		}
		return WorldAction{}, false
	}
	if view.Frame >= 6000 && view.Credits < 1400 && owned["HARV"] == 0 && owned["WEAP"] == 0 && len(army) == 0 {
		for _, name := range []string{"PROC", "TENT", "BARR", "APWR", "POWR", "DOME", "FACT"} {
			for _, object := range view.Objects {
				if object.Owner == owner && object.Type == 4 && object.Name == name {
					return WorldAction{Kind: "sell", ObjectType: 4, ID: object.ID}, true
				}
			}
		}
	}
	if owned["PROC"] > 0 && owned["HARV"] == 0 {
		if !vehicle {
			if action, ok := build("HARV"); ok {
				return action, true
			}
		}
		if view.Credits < 1400 && !vehicle {
			for _, name := range []string{"DOME", "APWR", "TENT", "BARR", "POWR", "PROC"} {
				if name == "PROC" && owned["PROC"] < 2 || name == "POWR" && view.Power <= view.Demand || name == "APWR" && view.Power <= view.Demand+200 {
					continue
				}
				for _, object := range view.Objects {
					if object.Owner == owner && object.Name == name && object.Type == 4 {
						return WorldAction{Kind: "sell", ObjectType: object.Type, ID: object.ID}, true
					}
				}
			}
		}
		if vehicle {
			for _, item := range view.Buildables {
				if item.Type == 13 && item.Constructing && item.Name != "HARV" {
					return WorldAction{Kind: "cancel", ObjectType: item.BuildableType, ID: item.ID}, true
				}
			}
		}
	}
	if !building {
		priority := []string{}
		switch {
		case view.Power < view.Demand+30:
			priority = []string{"APWR", "POWR"}
		case owned["PROC"] < 1:
			priority = []string{"PROC"}
		case owned["BARR"]+owned["TENT"] < 1:
			priority = []string{"BARR", "TENT"}
		case owned["WEAP"] < 1:
			priority = []string{"WEAP"}
		case owned["PROC"] < 2 && view.Credits >= 3000:
			priority = []string{"PROC"}
		case owned["DOME"] < 1 && view.Credits >= 6000:
			priority = []string{"DOME"}
		}
		if action, ok := build(priority...); ok {
			return action, true
		}
	}
	if !vehicle && owned["HARV"] < 2 && view.Credits >= 2200 {
		if action, ok := build("HARV"); ok {
			return action, true
		}
	}
	if !vehicle && len(army) < 40 && owned["HARV"] > 0 {
		if action, ok := build("3TNK", "2TNK", "1TNK", "JEEP"); ok {
			return action, true
		}
	}
	if !infantry && len(army) < 40 && view.Credits >= 1200 && len(army) < 6 && (owned["HARV"] > 0 || owned["PROC"] == 0) {
		if action, ok := build("E3", "E1", "E2"); ok {
			return action, true
		}
	}
	if len(army) == 0 || view.Map.Width < 1 {
		return WorldAction{}, false
	}
	tanks := 0
	for _, unit := range army {
		if unit.Type == 2 {
			tanks++
		}
	}
	destinationX, destinationY := -1, -1
	for attempt := 0; attempt < len(view.Starts); attempt++ {
		index := state.TargetIndex % len(view.Starts)
		point := view.Starts[index]
		friendly := false
		for _, object := range view.Objects {
			if object.Sub != 0 || object.Owner < 12 || object.Owner != owner && view.Allies&(uint32(1)<<uint(object.Owner)) == 0 || object.Name != "FACT" && object.Name != "MCV" {
				continue
			}
			dx, dy := object.CenterX-point[0], object.CenterY-point[1]
			friendly = friendly || dx*dx+dy*dy < 14400
		}
		if friendly {
			state.TargetIndex++
			continue
		}
		cellX, cellY := point[0]/24-view.Map.X, point[1]/24-view.Map.Y
		cell := cellY*view.Map.Width + cellX
		close, enemies := false, false
		for _, object := range army {
			dx, dy := object.CenterX-point[0], object.CenterY-point[1]
			close = close || dx*dx+dy*dy < 14400
		}
		for _, object := range view.Objects {
			dx, dy := object.CenterX-point[0], object.CenterY-point[1]
			enemies = enemies || object.Owner >= 12 && object.Owner != owner && view.Allies&(1<<uint32(object.Owner)) == 0 && dx*dx+dy*dy < 57600
		}
		if close && !enemies && cell >= 0 && cell < len(view.Fog) && view.Fog[cell] == '2' {
			state.TargetIndex++
			continue
		}
		destinationX, destinationY = point[0], point[1]
		break
	}
	visibleDistance := 2147483647
	for _, object := range view.Objects {
		if object.Owner < 12 || object.Owner == owner || object.Strength <= 0 || object.Type != 1 && object.Type != 2 && object.Type != 3 && object.Type != 4 && object.Type != 16 || view.Allies&(1<<uint32(object.Owner)) != 0 {
			continue
		}
		dx, dy := object.CenterX-army[0].CenterX, object.CenterY-army[0].CenterY
		distance := dx*dx + dy*dy
		if object.Type == 4 {
			distance /= 4
		}
		if distance < visibleDistance {
			visibleDistance = distance
			destinationX, destinationY = object.CenterX, object.CenterY
		}
	}
	if visibleDistance == 2147483647 {
		for _, target := range state.Remembered {
			dx, dy := target.X-army[0].CenterX, target.Y-army[0].CenterY
			distance := dx*dx + dy*dy
			if target.Type == 4 {
				distance /= 4
			}
			if distance < visibleDistance {
				visibleDistance = distance
				destinationX, destinationY = target.X, target.Y
			}
		}
	}
	searching := visibleDistance == 2147483647 && len(view.Starts) > 0 && state.TargetIndex >= len(view.Starts)*2 && view.Map.Width > 4 && view.Map.Height > 4
	if !searching {
		state.Patrol = nil
	}

	if destinationX < 0 {
		destinationX, destinationY = (view.Map.X+view.Map.Width/2)*24+12, (view.Map.Y+view.Map.Height/2)*24+12
	}
	if !searching && (tanks >= 4 || len(army) >= 10 || state.Raiding || view.Frame >= 15000 && owned["WEAP"] == 0) && view.Frame-state.LastGroup >= 300 {
		state.Raiding = true
		state.Group = []BotUnit{}
		for _, unit := range army {
			state.Group = append(state.Group, BotUnit{unit.ID, unit.Type})
		}
		state.GroupNext = 1
		state.GroupX, state.GroupY = destinationX, destinationY
		first := army[0]
		return WorldAction{Kind: "select", ObjectType: first.Type, ID: first.ID}, true
	}
	unit := army[state.ArmyIndex%len(army)]
	state.ArmyIndex++
	if searching {
		for _, patrol := range state.Patrol {
			if patrol.ID == unit.ID && patrol.Type == unit.Type {
				dx, dy := unit.CenterX-patrol.X, unit.CenterY-patrol.Y
				if view.Frame < patrol.Until && dx*dx+dy*dy > 2304 {
					return WorldAction{}, false
				}
			}
		}
		index := state.SearchSerial % 16
		state.SearchSerial++
		x := (view.Map.X+2+(view.Map.Width-5)*(index%4)/3)*24 + 12
		y := (view.Map.Y+2+(view.Map.Height-5)*(index/4)/3)*24 + 12
		kept := state.Patrol[:0]
		for _, patrol := range state.Patrol {
			if patrol.ID != unit.ID || patrol.Type != unit.Type {
				kept = append(kept, patrol)
			}
		}
		state.Patrol = append(kept, BotPatrol{unit.ID, unit.Type, x, y, view.Frame + 3600})
		if len(state.Patrol) > 64 {
			state.Patrol = state.Patrol[len(state.Patrol)-64:]
		}
		return order(unit, x, y)
	}
	if state.Raiding && destinationX >= 0 {
		return order(unit, destinationX, destinationY)
	}
	if len(army) > 1 && (unit.ID != army[0].ID || unit.Type != army[0].Type) {
		for _, object := range view.Objects {
			if object.Name == "FACT" && object.Owner == owner {
				return order(unit, min((view.Map.X+view.Map.Width-3)*24, object.CenterX+96), object.CenterY)
			}
		}
	}
	targetX := -1
	targetY := -1
	distance := 2147483647
	for _, object := range view.Objects {
		if object.Owner < 12 || object.Owner == owner || view.Allies&(uint32(1)<<uint32(object.Owner)) != 0 || object.Sub != 0 || object.Strength <= 0 {
			continue
		}
		dx := object.CenterX - unit.CenterX
		dy := object.CenterY - unit.CenterY
		value := dx*dx + dy*dy
		if object.Type == 4 {
			value /= 2
		}
		if value < distance {
			distance = value
			targetX = object.CenterX
			targetY = object.CenterY
		}
	}
	if targetX >= 0 {
		return order(unit, targetX, targetY)
	}
	if len(view.Starts) > 0 {
		return order(unit, destinationX, destinationY)
	}
	distance = 2147483647
	for index, cell := range view.Fog {
		if cell != '0' {
			continue
		}
		x := index % view.Map.Width
		y := index / view.Map.Width
		if x < 2 || y < 2 || x >= view.Map.Width-2 || y >= view.Map.Height-2 {
			continue
		}
		adjacent := view.Fog[index-1] == '2' || view.Fog[index+1] == '2' || view.Fog[index-view.Map.Width] == '2' || view.Fog[index+view.Map.Width] == '2'
		if !adjacent {
			continue
		}
		dx := view.Map.X + x - unit.CellX
		dy := view.Map.Y + y - unit.CellY
		value := dx*dx + dy*dy
		if value < distance {
			distance = value
			targetX = (view.Map.X+x)*24 + 12
			targetY = (view.Map.Y+y)*24 + 12
		}
	}
	if targetX < 0 {
		targetX = (view.Map.X+view.Map.Width/2)*24 + 12
		targetY = (view.Map.Y+view.Map.Height/2)*24 + 12
	}
	return order(unit, targetX, targetY)
}
