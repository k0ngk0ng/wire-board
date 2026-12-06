package engine

func CanPlace(view WorldView, item WorldBuildable, cellX, cellY int) bool {
	x := cellX - view.Map.X
	y := cellY - view.Map.Y
	if x < 0 || y < 0 || x >= view.Map.Width || y >= view.Map.Height || len(view.Placement) != view.Map.Width*view.Map.Height || len(item.Cells) == 0 {
		return false
	}
	anchor := view.Placement[y*view.Map.Width+x]
	if anchor != '2' && anchor != '3' {
		return false
	}
	for _, offset := range item.Cells {
		tileX := x + offset%128
		tileY := y + offset/128
		if tileX < 0 || tileY < 0 || tileX >= view.Map.Width || tileY >= view.Map.Height {
			return false
		}
		tile := view.Placement[tileY*view.Map.Width+tileX]
		if tile != '1' && tile != '2' {
			return false
		}
	}
	return true
}

func FindPlacement(view WorldView, item WorldBuildable) (int, int, bool) {
	best := -1
	bestDistance := 2147483647
	for index, cell := range view.Placement {
		if cell != '2' && cell != '3' || view.Map.Width <= 0 {
			continue
		}
		x := view.Map.X + index%view.Map.Width
		y := view.Map.Y + index/view.Map.Width
		if !CanPlace(view, item, x, y) {
			continue
		}
		distance := 2147483647
		for _, object := range view.Objects {
			if object.Name == "FACT" {
				dx := object.CellX - x
				dy := object.CellY - y
				value := dx*dx + dy*dy
				if value < distance {
					distance = value
				}
			}
		}
		if best == -1 || distance < bestDistance {
			best = index
			bestDistance = distance
		}
	}
	if best == -1 {
		return 0, 0, false
	}
	return view.Map.X + best%view.Map.Width, view.Map.Y + best/view.Map.Width, true
}
