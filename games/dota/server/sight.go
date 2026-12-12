package dota

import "github.com/dop251/goja"

const sightScale = 256
const sightCell = 64 * sightScale

type sightField struct {
	values, explored    []byte
	ground, blockers    []int16
	columns, rows       int
	column, row         int
	span, height        int
	x, y, radiusSquared int64
}

func installSight(vm *goja.Runtime) error {
	if err := installSightCodec(vm); err != nil {
		return err
	}
	return vm.Set("dotaReveal", func(call goja.FunctionCall) goja.Value {
		columns, rows := int(call.Argument(4).ToInteger()), int(call.Argument(5).ToInteger())
		x := call.Argument(8).ToInteger() - call.Argument(6).ToInteger()*sightScale
		y := call.Argument(9).ToInteger() - call.Argument(7).ToInteger()*sightScale
		radius := call.Argument(11).ToInteger()
		if radius <= 0 || x < 0 || y < 0 || x/sightCell >= int64(columns) || y/sightCell >= int64(rows) {
			return goja.Undefined()
		}
		values, ok := call.Argument(0).Export().([]byte)
		ground, groundOK := call.Argument(2).Export().([]int16)
		blockers, blockersOK := call.Argument(3).Export().([]int16)
		if !ok || !groundOK || !blockersOK || columns > min(len(values), len(ground), len(blockers))/rows {
			panic(vm.NewTypeError("Invalid DotA sight grid"))
		}
		var explored []byte
		if memory := call.Argument(1); !goja.IsUndefined(memory) {
			explored, ok = memory.Export().([]byte)
			if !ok || len(explored) < columns*rows {
				panic(vm.NewTypeError("Invalid DotA explored grid"))
			}
		}
		radius = min(radius, int64(columns+rows)*64)
		field := sightField{
			values: values, explored: explored, ground: ground, blockers: blockers,
			columns: columns, rows: rows, column: int(x / sightCell), row: int(y / sightCell),
			span: int((radius + 63) / 64), height: int(call.Argument(10).ToInteger()),
			x: x, y: y, radiusSquared: radius * sightScale * radius * sightScale,
		}
		field.reveal(call.Argument(12).ToBoolean())
		return goja.Undefined()
	})
}

func (field *sightField) mark(index int) {
	field.values[index] = 1
	if field.explored != nil {
		field.explored[index] = 1
	}
}

func (field *sightField) paint(x, y, index int) {
	dx := int64(x)*sightCell + sightCell/2 - field.x
	dy := int64(y)*sightCell + sightCell/2 - field.y
	if dx*dx+dy*dy <= field.radiusSquared {
		field.mark(index)
	}
}

func (field *sightField) reveal(flying bool) {
	field.mark(field.row*field.columns + field.column)
	if flying {
		for y := max(0, field.row-field.span); y <= min(field.rows-1, field.row+field.span); y++ {
			for x := max(0, field.column-field.span); x <= min(field.columns-1, field.column+field.span); x++ {
				field.paint(x, y, y*field.columns+x)
			}
		}
		return
	}
	for _, axis := range [8][4]int{{1, 0, 0, 1}, {0, 1, 1, 0}, {0, -1, 1, 0}, {-1, 0, 0, 1}, {-1, 0, 0, -1}, {0, -1, -1, 0}, {0, 1, -1, 0}, {1, 0, 0, -1}} {
		field.cast(1, 1, 1, 0, 1, axis)
	}
}

func (field *sightField) cast(first, startN, startD, endN, endD int, axis [4]int) {
	if startN*endD < endN*startD {
		return
	}
	nextN, nextD := startN, startD
	for row := first; row <= field.span; row++ {
		blocked := false
		leftD, rightD := 2*row-1, 2*row+1
		for dx := -row; dx <= 0; dx++ {
			leftN, rightN := 1-2*dx, -2*dx-1
			if startN*rightD < rightN*startD {
				continue
			}
			if endN*leftD > leftN*endD {
				break
			}
			x := field.column + dx*axis[0] - row*axis[1]
			y := field.row + dx*axis[2] - row*axis[3]
			wall := true
			if x >= 0 && x < field.columns && y >= 0 && y < field.rows {
				index := y*field.columns + x
				if int(field.ground[index]) <= field.height {
					field.paint(x, y, index)
					wall = int(field.blockers[index]) > field.height
				}
			}
			if blocked {
				if wall {
					nextN, nextD = rightN, rightD
				} else {
					blocked = false
					startN, startD = nextN, nextD
				}
			} else if wall && row < field.span {
				blocked = true
				field.cast(row+1, startN, startD, leftN, leftD, axis)
				nextN, nextD = rightN, rightD
			}
		}
		if blocked {
			break
		}
	}
}
