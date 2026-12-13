package dota

import (
	"bytes"
	"sync"

	"github.com/dop251/goja"
)

const (
	routeWidth     = 512
	routeCells     = routeWidth * routeWidth
	routeScaleBits = 8
	routeTileBits  = 5
	routeScale     = 1 << routeScaleBits
	routeTile      = 1 << routeTileBits
	routeHalfTile  = routeTile / 2
	routeRadius    = 24 * routeScale
	routeOrigin    = -8192
	routeTileFixed = routeTile * routeScale
	routeExtent    = routeWidth * routeTileFixed
)

type routeNode struct {
	stamp  uint32
	cost   uint32
	parent int32
}

type routeEntry struct {
	cell  int32
	score uint32
}

type routeQueue []routeEntry

func (q *routeQueue) push(cell int, score uint32) {
	index := len(*q)
	heap := append(*q, routeEntry{})
	for index > 0 {
		parent := (index - 1) / 2
		if heap[parent].score <= score {
			break
		}
		heap[index] = heap[parent]
		index = parent
	}
	heap[index] = routeEntry{cell: int32(cell), score: score}
	*q = heap
}

func (q *routeQueue) pop() int {
	heap := *q
	first := heap[0]
	last := heap[len(heap)-1]
	heap = heap[:len(heap)-1]
	if len(heap) > 0 {
		index := 0
		for index*2+1 < len(heap) {
			child := index*2 + 1
			if child+1 < len(heap) && heap[child+1].score < heap[child].score {
				child++
			}
			if last.score <= heap[child].score {
				break
			}
			heap[index] = heap[child]
			index = child
		}
		heap[index] = last
	}
	*q = heap
	return int(first.cell)
}

type routeWorkspace struct {
	cells     [routeCells]byte
	clearance [routeCells]byte
	nodes     [routeCells]routeNode
	epoch     uint32
	queue     routeQueue
}

var routeWorkspaces = sync.Pool{New: func() any { return new(routeWorkspace) }}

func (w *routeWorkspace) prepare(cells []byte) {
	if !bytes.Equal(w.cells[:], cells) {
		copy(w.cells[:], cells)
		clear(w.clearance[:])
	}
	w.epoch += 2
	if w.epoch == 0 {
		clear(w.nodes[:])
		w.epoch = 2
	}
	w.queue = w.queue[:0]
}

func (w *routeWorkspace) walkable(px, py int) bool {
	return routeWalkable(w.cells[:], px, py)
}

func routeWalkable(cells []byte, px, py int) bool {
	if px < routeRadius || py < routeRadius || px >= routeExtent-routeRadius || py >= routeExtent-routeRadius {
		return false
	}
	firstColumn, lastColumn := (px-routeRadius)/routeTileFixed, (px+routeRadius)/routeTileFixed
	firstRow, lastRow := (py-routeRadius)/routeTileFixed, (py+routeRadius)/routeTileFixed
	for row := firstRow; row <= lastRow; row++ {
		for column := firstColumn; column <= lastColumn; column++ {
			if cells[row*routeWidth+column]&2 == 0 {
				continue
			}
			left, bottom := column*routeTileFixed, row*routeTileFixed
			dx := max(left-px, 0, px-left-routeTileFixed)
			dy := max(bottom-py, 0, py-bottom-routeTileFixed)
			if dx*dx+dy*dy < routeRadius*routeRadius {
				return false
			}
		}
	}
	return true
}

func (w *routeWorkspace) free(column, row int) bool {
	if uint(column-1) >= routeWidth-2 || uint(row-1) >= routeWidth-2 {
		return false
	}
	cell := row*routeWidth + column
	if result := w.clearance[cell]; result != 0 {
		return result == 1
	}
	top := cell - routeWidth
	bottom := cell + routeWidth
	mask := w.cells[top-1] | w.cells[top] | w.cells[top+1] |
		w.cells[cell-1] | w.cells[cell] | w.cells[cell+1] |
		w.cells[bottom-1] | w.cells[bottom] | w.cells[bottom+1]
	w.clearance[cell] = 1 + (mask&2)/2
	return mask&2 == 0
}

func routeAbs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

func (w *routeWorkspace) connects(cx, cy, x, y int) bool {
	dx, dy := x-cx, y-cy
	steps := max(routeAbs(dx), routeAbs(dy))
	for i := 1; i < steps; i++ {
		px := ((cx*steps+dx*i)*routeScale + steps/2) / steps
		py := ((cy*steps+dy*i)*routeScale + steps/2) / steps
		if !w.walkable(px, py) {
			return false
		}
	}
	return true
}

func (w *routeWorkspace) destination(x, y int) (int, int, bool) {
	column, row := x>>routeTileBits, y>>routeTileBits
	if !w.walkable(x*routeScale, y*routeScale) {
		for radius := 1; radius <= 12; radius++ {
			for dy := -radius; dy <= radius; dy++ {
				for dx := -radius; dx <= radius; dx++ {
					if w.free(column+dx, row+dy) {
						return (column+dx)*routeTile + routeHalfTile, (row+dy)*routeTile + routeHalfTile, false
					}
				}
			}
		}
		return -1, -1, false
	}
	if w.free(column, row) {
		return x, y, false
	}
	bestX, bestY, bestCost := -1, -1, 0
	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			if !w.free(column+dx, row+dy) {
				continue
			}
			cx, cy := (column+dx)*routeTile+routeHalfTile, (row+dy)*routeTile+routeHalfTile
			cost := (cx-x)*(cx-x) + (cy-y)*(cy-y)
			if (bestX < 0 || cost < bestCost) && w.connects(cx, cy, x, y) {
				bestX, bestY, bestCost = cx, cy, cost
			}
		}
	}
	return bestX, bestY, true
}

func (w *routeWorkspace) route(start, target, x, y int, precise bool, endpoint [2]int) [][2]int {
	result := make([][2]int, 0, 32)
	if precise {
		result = append(result, endpoint)
	}
	result = append(result, [2]int{(x + routeOrigin) * routeScale, (y + routeOrigin) * routeScale})
	for current := int(w.nodes[target].parent); current != -1 && current != start; current = int(w.nodes[current].parent) {
		result = append(result, [2]int{((current%routeWidth)*routeTile + routeOrigin + routeHalfTile) * routeScale, ((current/routeWidth)*routeTile + routeOrigin + routeHalfTile) * routeScale})
	}
	for first, last := 0, len(result)-1; first < last; first, last = first+1, last-1 {
		result[first], result[last] = result[last], result[first]
	}
	return result
}

func (w *routeWorkspace) search(start, x, y int) [][2]int {
	tx, ty, precise := w.destination(x-routeOrigin, y-routeOrigin)
	if tx < 0 {
		return [][2]int{}
	}
	column, row := tx/routeTile, ty/routeTile
	target := row*routeWidth + column
	active, closed := w.epoch, w.epoch+1
	w.nodes[start] = routeNode{stamp: active, parent: -1}
	w.queue.push(start, 0)
	directions := [8][2]int{{1, 0}, {0, 1}, {-1, 0}, {0, -1}, {1, 1}, {-1, 1}, {-1, -1}, {1, -1}}
	for searched := 0; searched < 100000 && len(w.queue) > 0; searched++ {
		cell := w.queue.pop()
		if cell == target {
			return w.route(start, target, tx, ty, precise, [2]int{x * routeScale, y * routeScale})
		}
		current := &w.nodes[cell]
		if current.stamp == closed {
			continue
		}
		current.stamp = closed
		sx, sy := cell%routeWidth, cell/routeWidth
		for _, direction := range directions {
			dx, dy := direction[0], direction[1]
			cx, cy := sx+dx, sy+dy
			if !w.free(cx, cy) {
				continue
			}
			next := cy*routeWidth + cx
			node := &w.nodes[next]
			if node.stamp == closed {
				continue
			}
			cost := current.cost + 1000
			if dx != 0 && dy != 0 {
				if !w.free(cx, sy) || !w.free(sx, cy) {
					continue
				}
				cost += 414
			}
			if node.stamp == active && cost >= node.cost {
				continue
			}
			*node = routeNode{stamp: active, cost: cost, parent: int32(cell)}
			gx, gy := routeAbs(cx-column), routeAbs(cy-row)
			estimate := min(gx, gy)*1414 + routeAbs(gx-gy)*1000
			w.queue.push(next, cost+uint32(estimate))
		}
	}
	return [][2]int{}
}

func findRouteNative(cells []byte, startX, startY, x, y int) [][2]int {
	const limit = (routeWidth/2 + 12) * routeTile
	if len(cells) != routeCells || x < -limit || x >= limit || y < -limit || y >= limit {
		return [][2]int{}
	}
	column := (startX - routeOrigin*routeScale) >> (routeTileBits + routeScaleBits)
	row := (startY - routeOrigin*routeScale) >> (routeTileBits + routeScaleBits)
	start := row*routeWidth + column
	if uint(start) >= routeCells {
		return [][2]int{}
	}
	w := routeWorkspaces.Get().(*routeWorkspace)
	w.prepare(cells)
	result := w.search(start, x, y)
	routeWorkspaces.Put(w)
	return result
}

func routeArguments(vm *goja.Runtime, call goja.FunctionCall, coords []int) []byte {
	cells, ok := call.Argument(0).Export().([]byte)
	if !ok || len(cells) != routeCells {
		panic(vm.NewTypeError("Expected 512 x 512 byte pathing cells"))
	}
	for i := range coords {
		value := call.Argument(i + 1)
		if !goja.IsNumber(value) {
			panic(vm.NewTypeError("Expected integer route coordinate"))
		}
		coords[i] = int(value.ToInteger())
		if !value.StrictEquals(vm.ToValue(coords[i])) {
			panic(vm.NewTypeError("Expected integer route coordinate"))
		}
	}
	return cells
}

func routeWaypoints(path [][2]int) [][2]int {
	result := path[:0]
	for _, p := range path {
		if n := len(result); n >= 2 {
			a, b := result[n-2], result[n-1]
			if (b[0]-a[0])*(p[1]-b[1]) == (b[1]-a[1])*(p[0]-b[0]) {
				result = result[:n-1]
			}
		}
		result = append(result, p)
	}
	return result
}

func installRoutes(vm *goja.Runtime) error {
	if err := vm.Set("dotaWalkable", func(call goja.FunctionCall) goja.Value {
		var coords [2]int
		cells := routeArguments(vm, call, coords[:])
		return vm.ToValue(routeWalkable(cells, coords[0]-routeOrigin*routeScale, coords[1]-routeOrigin*routeScale))
	}); err != nil {
		return err
	}
	bind := func(name string, compact bool) error {
		return vm.Set(name, func(call goja.FunctionCall) goja.Value {
			var coords [4]int
			cells := routeArguments(vm, call, coords[:])
			path := findRouteNative(cells, coords[0], coords[1], coords[2], coords[3])
			if compact {
				path = routeWaypoints(path)
			}
			result := make([]any, len(path))
			for index, pair := range path {
				result[index] = vm.NewArray(pair[0], pair[1])
			}
			return vm.NewArray(result...)
		})
	}
	if err := bind("dotaFindRoute", false); err != nil {
		return err
	}
	return bind("dotaFindWaypoints", true)
}
