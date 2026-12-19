package runtimebridge

import (
	"encoding/binary"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/presentation"
)

const remasterPixels = 320 * 224
const RemasterBytes = 5*remasterPixels + 4096

func (f Frame) RemasterPlane() []byte {
	if len(f.plane.colors) != remasterPixels || len(f.plane.rows) != 224 {
		return nil
	}
	out := make([]byte, RemasterBytes)
	meta := out[remasterPixels*5:]
	put := binary.LittleEndian.PutUint16
	for y, row := range f.plane.rows {
		for layer := 0; layer < 2; layer++ {
			offset := y*8 + layer*4
			put(meta[offset:], -row.Horizontal[layer]&511)
			put(meta[offset+2:], (uint16(y)+row.Vertical[layer])&255)
		}
	}
	for i, c := range f.plane.rows[100].Palette {
		put(meta[1792+2*i:], c)
	}
	actors := make(map[uint16]presentation.Actor)
	yomi := [4]uint16{}
	var resultName uint16
	grounds := meta[len(meta)-4*8:]
	for _, e := range f.plane.events {
		if e.Kind == "draw" && e.Draw != nil {
			actors[e.ObjectID] = presentation.Actor(*e.Draw)
			if e.YomiDraw != 0 && e.ObjectID >= 0x8400 && e.ObjectID < 0x9400 {
				slot := (e.ObjectID - 0x8400) / 0x400
				yomi[slot] = e.YomiDraw
				entry := meta[3600+slot*8:]
				put(entry, uint16(e.YomiCast.X))
				put(entry[2:], uint16(e.YomiCast.Y))
				put(entry[4:], uint16(e.YomiCast.Tick))
			} else if e.ObjectID == 0x8340 {
				resultName = e.YomiDraw
			}
			if e.Ground.Depth != 0 && e.ObjectID >= 0x8400 && e.ObjectID <= 0x9000 && e.ObjectID&1023 == 0 {
				entry := grounds[(e.ObjectID-0x8400)/1024*8:]
				put(entry, uint16(e.Ground.X))
				put(entry[2:], uint16(e.Ground.Y))
				put(entry[4:], e.Ground.Lift)
				put(entry[6:], e.Ground.Depth)
			}
		}
	}
	owners := out[4*remasterPixels : 5*remasterPixels]
	slots := make(map[uint16]byte)
	count := 0
	for _, part := range presentation.OrderedParts(presentation.FrameState{Parts: f.plane.parts}) {
		if part.Index == 0 || part.Index >= 80 {
			break
		}
		if slots[part.Owner] != 0 && !part.ArenaAux {
			continue
		}
		a, exists := actors[part.Owner]
		if part.ArenaAux {
			a = presentation.Actor{GraphicsSet: 0xffffff, Parameter: part.TileSlot/16 + 1, ScreenX: part.X & 511, ScreenY: part.Y & 511, Depth: 256}
		} else if !exists {
			continue
		}
		base := meta[1924+count*20:]
		binary.LittleEndian.PutUint32(base, a.GraphicsSet)
		put(base[4:], a.Parameter)
		put(base[6:], a.Attributes)
		put(base[8:], a.ScreenX+uint16(a.OffsetX)-128)
		put(base[10:], a.ScreenY+uint16(a.OffsetY)-128)
		put(base[12:], a.Depth)
		put(base[14:], part.Owner)
		put(base[16:], uint16(part.Palette))
		if part.Owner == 0x8340 {
			put(base[18:], resultName)
		} else if part.Owner >= 0x8400 && part.Owner < 0x9400 && part.Owner&1023 == 0 {
			put(base[18:], yomi[(part.Owner-0x8400)/0x400])
		}
		count++
		if part.ArenaAux {
			left, top := int(a.ScreenX)-128, int(a.ScreenY)-128
			for y := max(0, top); y < min(224, top+int(part.HeightTiles)*8); y++ {
				for x := max(0, left); x < min(320, left+int(part.WidthTiles)*8); x++ {
					i := y*320 + x
					if f.plane.owners[i] == part.Owner {
						owners[i] = byte(count)
					}
				}
			}
		} else {
			slots[part.Owner] = byte(count)
		}
	}
	put(meta[1920:], uint16(count))
	put(meta[1922:], uint16(f.plane.rows[100].Backdrop))
	for i, c := range f.plane.colors {
		r, g, b := byte(c>>11), byte(c>>5)&63, byte(c)&31
		src := f.plane.sources[i]
		if !f.plane.rows[i/320].Visible {
			src = 4
		} else if f.plane.sprites[i] && f.plane.owners[i] == 0 {
			src |= 128
		}
		out[i*4], out[i*4+1], out[i*4+2], out[i*4+3] = r<<3|r>>2, g<<2|g>>4, b<<3|b>>2, src
		if owner := f.plane.owners[i]; owner != 0 && owners[i] == 0 {
			index := slots[owner]
			if index == 0 {
				index = 255
			}
			owners[i] = index
		}
	}
	return out
}
