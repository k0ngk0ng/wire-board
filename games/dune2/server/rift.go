package dune2

const riftSize = 128

func riftLandscape() landscape {
	homes := [3]Point{{17, 95}, {109, 95}, {63, 16}}
	raw := make([]byte, riftSize*riftSize)
	for y := 0; y < riftSize; y++ {
		for x := 0; x < riftSize; x++ {
			a := min(x, riftSize-1-x)
			k := byte('0')
			if (a+2*y+(y/8)*3+(a/12)*5)%29 < 5 {
				k = '3'
			}
			raw[y*riftSize+x] = k
		}
	}
	patch := func(x, y, w, h int, terrain byte) {
		for dy := -h; dy <= h; dy++ {
			for dx := -w; dx <= w; dx++ {
				a, b := x+dx, y+dy
				d := dx*dx*h*h + dy*dy*w*w
				if a < 0 || a >= riftSize || b < 0 || b >= riftSize || 20*d > (18+(a*13+b*7+a*b)%5)*w*w*h*h {
					continue
				}
				k := terrain
				if k == '8' && d*3 < w*w*h*h {
					k = '9'
				}
				raw[b*riftSize+a] = k
				raw[b*riftSize+riftSize-1-a] = k
			}
		}
	}
	for _, p := range [][4]int{{14, 13, 9, 6}, {34, 28, 6, 10}, {10, 59, 6, 9}, {44, 64, 8, 6}, {53, 84, 9, 7}, {26, 118, 9, 5}, {63, 113, 7, 5}} {
		patch(p[0], p[1], p[2], p[3], '5')
	}
	for _, p := range [][4]int{{20, 25, 3, 10}, {24, 35, 4, 6}, {37, 48, 10, 3}, {49, 45, 6, 4}, {55, 52, 3, 7}, {56, 70, 3, 6}, {50, 74, 8, 3}, {30, 76, 7, 3}, {27, 81, 3, 5}, {45, 109, 5, 8}, {8, 121, 4, 3}} {
		patch(p[0], p[1], p[2], p[3], '6')
	}
	for _, p := range [][4]int{{26, 10, 4, 3}, {9, 37, 3, 4}, {45, 28, 4, 3}, {25, 61, 5, 3}, {63, 63, 5, 6}, {40, 87, 4, 3}, {54, 99, 4, 3}, {12, 113, 4, 3}, {34, 105, 3, 3}} {
		patch(p[0], p[1], p[2], p[3], '8')
	}
	patch(17, 95, 7, 7, '5')
	patch(63, 16, 7, 7, '5')
	patch(17, 86, 4, 2, '8')
	patch(63, 7, 4, 2, '8')
	return readLandscape(homes, string(raw))
}
