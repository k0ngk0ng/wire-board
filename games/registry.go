// Package games is the application's composition root, not a shared game engine.
package games

import (
	basketball "github.com/k0ngk0ng/wire-board/games/basketball/server"
	battlecity "github.com/k0ngk0ng/wire-board/games/battlecity/server"
	bubbleparty "github.com/k0ngk0ng/wire-board/games/bubbleparty/server"
	chess "github.com/k0ngk0ng/wire-board/games/chess/server"
	conquest "github.com/k0ngk0ng/wire-board/games/conquest/server"
	cs16 "github.com/k0ngk0ng/wire-board/games/cs16/server"
	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	doudizhu "github.com/k0ngk0ng/wire-board/games/doudizhu/server"
	dune2 "github.com/k0ngk0ng/wire-board/games/dune2/server"
	football "github.com/k0ngk0ng/wire-board/games/football/server"
	fortressblue "github.com/k0ngk0ng/wire-board/games/fortressblue/server"
	gomoku "github.com/k0ngk0ng/wire-board/games/gomoku/server"
	guandan "github.com/k0ngk0ng/wire-board/games/guandan/server"
	hotlinemiami "github.com/k0ngk0ng/wire-board/games/hotlinemiami/server"
	junqi "github.com/k0ngk0ng/wire-board/games/junqi/server"
	monopoly "github.com/k0ngk0ng/wire-board/games/monopoly/server"
	nineball "github.com/k0ngk0ng/wire-board/games/nineball/server"
	pairs "github.com/k0ngk0ng/wire-board/games/pairs/server"
	pokepath "github.com/k0ngk0ng/wire-board/games/pokepath/server"
	pvz "github.com/k0ngk0ng/wire-board/games/pvz/server"
	racing "github.com/k0ngk0ng/wire-board/games/racing/server"
	runemaster "github.com/k0ngk0ng/wire-board/games/runemaster/server"
	shengji "github.com/k0ngk0ng/wire-board/games/shengji/server"
	snooker "github.com/k0ngk0ng/wire-board/games/snooker/server"
	starcraft "github.com/k0ngk0ng/wire-board/games/starcraft/server"
	starfort "github.com/k0ngk0ng/wire-board/games/starfort/server"
	tabletennis "github.com/k0ngk0ng/wire-board/games/tabletennis/server"
	tetris "github.com/k0ngk0ng/wire-board/games/tetris/server"
	twinbow "github.com/k0ngk0ng/wire-board/games/twinbow/server"
	weiqi "github.com/k0ngk0ng/wire-board/games/weiqi/server"
	xiangqi "github.com/k0ngk0ng/wire-board/games/xiangqi/server"
	yuyuhakusho "github.com/k0ngk0ng/wire-board/games/yuyuhakusho/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

// Modules registers independent games. Add the game's server.Module() here;
// its frontend is discovered from games/<id>/web/module.tsx automatically.
func Modules() []gameapi.Module {
	modules := []gameapi.Module{dota.HostedModule(), basketball.Module(), monopoly.Module(), starfort.Module(), doudizhu.Module(), guandan.Module(), shengji.Module(), snooker.Module(), pairs.Module(), gomoku.Module(), junqi.Module(), chess.Module(), xiangqi.Module(), weiqi.Module(), racing.Module(), tetris.Module(), battlecity.Module(), bubbleparty.Module(), fortressblue.Module(), conquest.Module(), tabletennis.Module(), yuyuhakusho.Module(), pvz.Module()}
	modules = append(modules, pokepath.Module())
	modules = append(modules, hotlinemiami.Module())
	modules = append(modules, cs16.Module())
	modules = append(modules, football.Module())
	modules = append(modules, runemaster.Module())
	modules = append(modules, twinbow.Module())
	modules = append(modules, dune2.Module())
	modules = append(modules, starcraft.Module())
	modules = append(modules, nineball.Module())
	for i := range modules {
		modules[i].Controls = ControllerDefinitionFor(modules[i].ID)
	}
	return modules
}

// Legacy lists games that retain the existing room/snapshot protocol adapter.
// Their rules, views, assets and rule tests live in their own directories.
var Legacy = []struct{ ID, Name string }{
	{"splendor", "璀璨宝石"},
	{"rail", "铁路环游"},
	{"catan", "卡坦岛"},
	{"carcassonne", "卡卡颂"},
	{"sanguosha", "三国杀"},
}
