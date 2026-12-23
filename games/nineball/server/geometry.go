package nineball

const (
	tableL = 10000
	tableT = 10000
	tableR = 150000
	tableB = 80000
	ballR  = 1600
)

type pocket struct {
	id     string
	x      int
	y      int
	radius int
}

func (p pocket) X() int { return p.x }
func (p pocket) Y() int { return p.y }

var pockets = []pocket{
	{id: "top_left", x: tableL, y: tableT, radius: 3400},
	{id: "top_right", x: tableR, y: tableT, radius: 3400},
	{id: "bottom_left", x: tableL, y: tableB, radius: 3400},
	{id: "bottom_right", x: tableR, y: tableB, radius: 3400},
	{id: "top_center", x: 80000, y: 8800, radius: 3200},
	{id: "bottom_center", x: 80000, y: 81200, radius: 3200},
}

const (
	cueStartX = 45000
	cueStartY = 45000
	footSpotX = 115000
	footSpotY = 45000
)

type rackBall struct {
	num int
	row int
	col int
}

var rackOrder = []rackBall{
	{num: 1, row: 0, col: 0},
	{num: 2, row: 1, col: 0},
	{num: 3, row: 1, col: 1},
	{num: 4, row: 2, col: 0},
	{num: 9, row: 2, col: 1},
	{num: 5, row: 2, col: 2},
	{num: 6, row: 3, col: 1},
	{num: 7, row: 3, col: 2},
	{num: 8, row: 4, col: 2},
}

func rackPositions() map[int][2]int {
	const rowDx = 2772
	const colDy = 3200
	out := map[int][2]int{}
	for _, rb := range rackOrder {
		x := footSpotX + rb.row*rowDx
		y := footSpotY + (rb.col*2-rb.row)*colDy/2
		out[rb.num] = [2]int{x, y}
	}
	return out
}

func insidePlayable(x, y int) bool {
	return x >= tableL+ballR && x <= tableR-ballR && y >= tableT+ballR && y <= tableB-ballR && pocketIndex(x, y) < 0
}

func freeOfBalls(x, y int, balls []ballState, exclude int) bool {
	for _, b := range balls {
		if !b.Alive || b.Num == exclude {
			continue
		}
		dx := b.X - x
		dy := b.Y - y
		if dx*dx+dy*dy <= (2*ballR)*(2*ballR) {
			return false
		}
	}
	return true
}
