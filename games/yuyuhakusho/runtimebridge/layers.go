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
