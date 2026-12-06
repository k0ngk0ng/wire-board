package redalert

import (
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"strconv"
)

func originalControls() *gameapi.ControllerDefinition {
	actions := []gameapi.ControllerAction{
		{ID: "up", Label: "向上浏览地图", Keys: []string{"ArrowUp"}, Continuous: true},
		{ID: "down", Label: "向下浏览地图", Keys: []string{"ArrowDown"}, Continuous: true},
		{ID: "left", Label: "向左浏览地图", Keys: []string{"ArrowLeft"}, Continuous: true},
		{ID: "right", Label: "向右浏览地图", Keys: []string{"ArrowRight"}, Continuous: true},
		{ID: "confirm", Label: "选择或确认地图目标", Keys: []string{"Enter"}},
		{ID: "cancel", Label: "取消当前操作", Keys: []string{"Backspace"}},
		{ID: "home", Label: "返回基地", Keys: []string{"Space", "Home"}},
		{ID: "sidebar", Label: "展开或收起侧栏", Keys: []string{"Tab"}},
		{ID: "production", Label: "进入生产选择", Keys: []string{"KeyB"}},
		{ID: "stop", Label: "停止", Keys: []string{"KeyS"}},
		{ID: "guard", Label: "区域警戒", Keys: []string{"KeyG"}},
		{ID: "scatter", Label: "散开", Keys: []string{"KeyX"}},
		{ID: "repair", Label: "维修模式", Keys: []string{"KeyR"}},
		{ID: "sell", Label: "出售模式", Keys: []string{"KeyY"}},
		{ID: "zoomIn", Label: "放大战场", Keys: []string{"Equal"}},
		{ID: "zoomOut", Label: "缩小战场", Keys: []string{"Minus"}},
		{ID: "forceAttack", Label: "强制攻击或保存编组", Keys: []string{"ControlLeft", "ControlRight"}, Continuous: true},
		{ID: "forceMove", Label: "强制移动", Keys: []string{"AltLeft", "AltRight"}, Continuous: true},
		{ID: "append", Label: "追加选择或追加编组", Keys: []string{"ShiftLeft", "ShiftRight"}, Continuous: true},
	}
	buttons := map[string]int{"up": 12, "down": 13, "left": 14, "right": 15, "confirm": 0, "cancel": 1, "stop": 2, "guard": 3, "zoomIn": 4, "zoomOut": 5, "forceAttack": 6, "forceMove": 7, "sidebar": 8, "production": 9, "append": 10, "home": 11}
	for index := range actions {
		if button, ok := buttons[actions[index].ID]; ok {
			actions[index].Gamepad = append(actions[index].Gamepad, gameapi.ControllerPhysicalBinding{Type: "button", Index: button})
		}
		for name, axis := range map[string][2]int{"up": {1, -1}, "down": {1, 1}, "left": {0, -1}, "right": {0, 1}} {
			if actions[index].ID == name {
				actions[index].Gamepad = append(actions[index].Gamepad, gameapi.ControllerPhysicalBinding{Type: "axis", Index: axis[0], Direction: axis[1]})
			}
		}
	}
	for index := 0; index < 10; index++ {
		number := strconv.Itoa(index)
		actions = append(actions, gameapi.ControllerAction{ID: "group" + number, Label: "编组 " + number, Keys: []string{"Digit" + number}})
	}
	return &gameapi.ControllerDefinition{Layout: "game", Actions: actions}
}
