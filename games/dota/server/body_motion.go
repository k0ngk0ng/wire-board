package dota

import (
	"math"
	"slices"
	"strconv"

	"github.com/dop251/goja"
)

const (
	bodyCellBits = 7 + routeScaleBits
	bodyStride   = 8 * routeScale
	detourCell   = 16 * routeScale
	detourRadius = 24
	detourWidth  = 2*detourRadius + 1
	detourCells  = detourWidth * detourWidth
)

type bodyPoint struct{ x, y int }
type bodyObstacle struct {
	bodyPoint
	radius         int
	unit           *goja.Object
	checked, solid bool
}
type bodyQuery struct {
	vm               *goja.Runtime
	grid             []byte
	origin, goal     bodyPoint
	radius           int
	mover            *goja.Object
	moverID          int
	phased           bool
	occupants, solid goja.Callable
	cells            map[bodyPoint][]bodyObstacle
}

func roundRatio(n, d int) int {
	if n < 0 {
		return (n - (d-1)/2) / d
	}
	return (n + d/2) / d
}

func (p bodyPoint) distance(q bodyPoint) int {
	x, y := p.x-q.x, p.y-q.y
	return int(math.Sqrt(float64(int64(x)*int64(x)+int64(y)*int64(y))) + 0.5)
}

func (q *bodyQuery) walkable(p bodyPoint) bool {
	return routeWalkable(q.grid, p.x-routeOrigin*routeScale, p.y-routeOrigin*routeScale)
}

func bodyInteger(vm *goja.Runtime, v goja.Value, limit int) int {
	if !goja.IsNumber(v) {
		panic(vm.NewTypeError("Expected body integer"))
	}
	n := int(v.ToInteger())
	if n < -limit || n > limit || !v.StrictEquals(vm.ToValue(n)) {
		panic(vm.NewTypeError("Invalid body integer"))
	}
	return n
}

func (q *bodyQuery) cell(column, row int) []bodyObstacle {
	id := bodyPoint{column, row}
	if group, found := q.cells[id]; found {
		return group
	}
	key := q.vm.ToValue(row*256 + column)
	if column < -128 || column >= 128 {
		key = q.vm.ToValue(strconv.Itoa(column) + ":" + strconv.Itoa(row))
	}
	values := ruleCallback(q.occupants, key)
	if goja.IsNull(values) || goja.IsUndefined(values) {
		q.cells[id] = nil
		return nil
	}
	list, ok := values.(*goja.Object)
	if !ok || list.ClassName() != "Array" {
		panic(q.vm.NewTypeError("Expected body cell array"))
	}
	length := list.Get("length").ToInteger()
	if length > routeCells {
		panic(q.vm.NewTypeError("Invalid body cell length"))
	}
	group := make([]bodyObstacle, 0, length)
	for i := int64(0); i < length; i++ {
		unit, ok := list.GetIdx(i).(*goja.Object)
		if !ok {
			panic(q.vm.NewTypeError("Expected unit in body cell"))
		}
		if unit == q.mover {
			continue
		}
		x := bodyInteger(q.vm, unit.Get("x"), routeExtent)
		y := bodyInteger(q.vm, unit.Get("y"), routeExtent)
		size := unit.Get("radius")
		if !goja.IsNumber(size) {
			panic(q.vm.NewTypeError("Expected numeric body radius"))
		}
		fixed := math.Floor(size.ToFloat()*routeScale + 0.5)
		radius := int(fixed)
		if math.IsNaN(fixed) || math.IsInf(fixed, 0) || radius < 0 || radius > routeExtent/4 {
			panic(q.vm.NewTypeError("Invalid body radius"))
		}
		group = append(group, bodyObstacle{bodyPoint: bodyPoint{x, y}, radius: radius, unit: unit})
	}
	q.cells[id] = group
	return group
}

func (q *bodyQuery) blocked(a, b bodyPoint) bool {
	if q.phased {
		return false
	}
	dx, dy := b.x-a.x, b.y-a.y
	length := dx*dx + dy*dy
	left, right, bottom, top := min(a.x, b.x), max(a.x, b.x), min(a.y, b.y), max(a.y, b.y)
	for row := (bottom - q.radius) >> bodyCellBits; row <= (top+q.radius)>>bodyCellBits; row++ {
		for col := (left - q.radius) >> bodyCellBits; col <= (right+q.radius)>>bodyCellBits; col++ {
			entries := q.cell(col, row)
			for i := range entries {
				other := &entries[i]
				span := q.radius + other.radius
				if other.x <= left-span || other.x >= right+span || other.y <= bottom-span || other.y >= top+span {
					continue
				}
				projection := (other.x-a.x)*dx + (other.y-a.y)*dy
				if projection <= 0 {
					continue
				}
				along := min(length, projection)
				gapX := a.x + roundRatio(dx*along, length) - other.x
				gapY := a.y + roundRatio(dy*along, length) - other.y
				if gapX*gapX+gapY*gapY >= span*span {
					continue
				}
				if !other.checked {
					other.solid = ruleCallback(q.solid, other.unit).ToBoolean()
					other.checked = true
				}
				if other.solid {
					return true
				}
			}
		}
	}
	return false
}

func (q *bodyQuery) step(p bodyPoint, stepX, stepY, sign int) bodyPoint {
	for _, side := range [2]int{sign, -sign} {
		for _, pair := range [5][2]int{{1024, 0}, {946, 392}, {724, 724}, {392, 946}, {0, 1024}} {
			c, s := pair[0], pair[1]*side
			if s == 0 && side != sign {
				continue
			}
			next := bodyPoint{p.x + roundRatio(stepX*c-stepY*s, 1024), p.y + roundRatio(stepX*s+stepY*c, 1024)}
			if q.walkable(next) && !q.blocked(p, next) {
				return next
			}
		}
	}
	return p
}

func (q *bodyQuery) move() goja.Value {
	p := q.origin
	length := p.distance(q.goal)
	steps := max(1, (length+bodyStride-1)/bodyStride)
	budget := (length + steps - 1) / steps
	sign := -1
	if q.moverID&1 != 0 {
		sign = 1
	}
	for i := 0; i < steps; i++ {
		gap := p.distance(q.goal)
		if gap == 0 {
			break
		}
		step := min(budget, gap)
		dx := roundRatio((q.goal.x-p.x)*step, gap)
		dy := roundRatio((q.goal.y-p.y)*step, gap)
		next := q.step(p, dx, dy, sign)
		if next == p {
			break
		}
		p = next
	}
	hindered := length > 0 && (p.distance(q.origin) < length/4 || length-p.distance(q.goal) < length/4)
	return q.vm.NewArray(p.x, p.y, hindered)
}

func (q *bodyQuery) waypoint(index int) bodyPoint {
	return bodyPoint{q.origin.x + (index%detourWidth-detourRadius)*detourCell, q.origin.y + (index/detourWidth-detourRadius)*detourCell}
}

func (q *bodyQuery) detour() goja.Value {
	const start = detourRadius*detourWidth + detourRadius
	distance := q.origin.distance(q.goal)
	if distance == 0 {
		return q.vm.NewArray()
	}
	span := min(distance, 320*routeScale)
	dx := roundRatio((q.goal.x-q.origin.x)*span, distance)
	dy := roundRatio((q.goal.y-q.origin.y)*span, distance)
	goal := bodyPoint{q.origin.x + dx, q.origin.y + dy}
	column, row := roundRatio(dx, detourCell)+detourRadius, roundRatio(dy, detourCell)+detourRadius
	var costs [detourCells]uint32
	var parents [detourCells]uint16
	var closed [detourCells]bool
	var clearance [detourCells]int8
	var queue routeQueue
	queue.push(start, 0)
	for searched := 0; len(queue) > 0 && searched < 2048; searched++ {
		current := queue.pop()
		if closed[current] {
			continue
		}
		closed[current] = true
		at := q.waypoint(current)
		gx, gy := goal.x-at.x, goal.y-at.y
		if gx*gx+gy*gy <= detourCell*detourCell {
			var points []any
			for i := current; i != start; i = int(parents[i]) {
				waypoint := q.waypoint(i)
				points = append(points, q.vm.NewArray(waypoint.x, waypoint.y))
			}
			slices.Reverse(points)
			return q.vm.NewArray(points...)
		}
		for _, d := range [8][2]int{{1, 0}, {0, 1}, {-1, 0}, {0, -1}, {1, 1}, {-1, 1}, {-1, -1}, {1, -1}} {
			x, y := current%detourWidth+d[0], current/detourWidth+d[1]
			if x < 0 || y < 0 || x >= detourWidth || y >= detourWidth {
				continue
			}
			next := y*detourWidth + x
			if closed[next] || clearance[next] < 0 {
				continue
			}
			cost := costs[current] + 1000
			if d[0] != 0 && d[1] != 0 {
				cost += 414
			}
			if costs[next] != 0 && cost >= costs[next] {
				continue
			}
			point := q.waypoint(next)
			if clearance[next] == 0 {
				if !q.walkable(point) {
					clearance[next] = -1
					continue
				}
				clearance[next] = 1
			}
			if q.blocked(at, point) {
				continue
			}
			costs[next] = cost
			parents[next] = uint16(current)
			xGap, yGap := routeAbs(x-column), routeAbs(y-row)
			estimate := min(xGap, yGap)*1414 + routeAbs(xGap-yGap)*1000
			queue.push(next, cost+uint32(estimate))
		}
	}
	return q.vm.NewArray()
}

func nearbyCoordinate(value goja.Value) (int, bool) {
	if !goja.IsNumber(value) {
		return 0, false
	}
	v, ok := value.Export().(int64)
	return int(v), ok && v >= -routeExtent && v <= routeExtent
}

func nearbyUnits(vm *goja.Runtime, call goja.FunctionCall) goja.Value {
	x, okX := nearbyCoordinate(call.Argument(1))
	y, okY := nearbyCoordinate(call.Argument(2))
	span, okSpan := nearbyCoordinate(call.Argument(3))
	if !okX || !okY || !okSpan || span < 0 {
		return goja.Undefined()
	}
	var result []any
	valid := true
	vm.ForOf(call.Argument(0), func(v goja.Value) bool {
		u, ok := v.(*goja.Object)
		if !ok {
			valid = false
			return false
		}
		cx, ok := nearbyCoordinate(u.Get("x"))
		if !ok {
			valid = false
			return false
		}
		if routeAbs(cx-x) > span {
			return true
		}
		cy, ok := nearbyCoordinate(u.Get("y"))
		if !ok {
			valid = false
			return false
		}
		if routeAbs(cy-y) <= span {
			result = append(result, u)
		}
		return true
	})
	if !valid {
		return goja.Undefined()
	}
	return vm.NewArray(result...)
}

func installBodyMotion(vm *goja.Runtime) error {
	if err := vm.Set("dotaNearbyUnits", func(call goja.FunctionCall) goja.Value { return nearbyUnits(vm, call) }); err != nil {
		return err
	}
	bind := func(name string, apply func(*bodyQuery) goja.Value) error {
		return vm.Set(name, func(call goja.FunctionCall) goja.Value {
			var args [5]int
			cells := routeArguments(vm, call, args[:])
			u, ok := call.Argument(6).(*goja.Object)
			get, cellsOK := goja.AssertFunction(call.Argument(8))
			active, activeOK := goja.AssertFunction(call.Argument(9))
			if !ok || !cellsOK || !activeOK || args[4] < 0 || args[4] > routeExtent/4 {
				panic(vm.NewTypeError("Invalid motion query"))
			}
			for _, n := range args[:4] {
				if n < -routeExtent || n > routeExtent {
					panic(vm.NewTypeError("Motion coordinate outside world"))
				}
			}
			id := bodyInteger(vm, u.Get("id"), math.MaxUint32)
			q := bodyQuery{vm: vm, grid: cells, origin: bodyPoint{args[0], args[1]}, goal: bodyPoint{args[2], args[3]}, radius: args[4], mover: u, moverID: id, phased: call.Argument(7).ToBoolean(), occupants: get, solid: active, cells: make(map[bodyPoint][]bodyObstacle)}
			return apply(&q)
		})
	}
	if err := bind("dotaStepUnit", (*bodyQuery).move); err != nil {
		return err
	}
	return bind("dotaRouteAround", (*bodyQuery).detour)
}
