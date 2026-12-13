package runtimebridge

import (
	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/presentation"
)

type visiblePlane struct {
	colors, owners []uint16
	sources        []uint8
	sprites        []bool
	rows           []presentation.ArenaRow
	events         []engine.ChuWorldEvent
	parts          []presentation.Part
}

func (f Frame) BackgroundPlane() []byte {
	if len(f.plane.colors) == 0 {
		return nil
	}
	out := make([]byte, len(f.plane.colors)*4)
	for i, c := range f.plane.colors {
		r, g, b := byte(c>>11), byte(c>>5)&63, byte(c)&31
		at := 4 * i
		out[at], out[at+1], out[at+2] = r<<3|r>>2, g<<2|g>>4, b<<3|b>>2
		id := f.plane.owners[i]
		if id != 0 {
			out[at+3] = 5
			if id == 0x9c00 {
				out[at+3] = 6
			}
			if id >= 0x8400 && id <= 0x9000 && id&1023 == 0 {
				out[at+3] = byte(1 + (id-0x8400)/1024)
			}
		}
	}
	return out
}
