package engine

import "errors"

type WorldOptions struct {
	Factions []int  `json:"factions"`
	Teams    []int  `json:"teams"`
	Map      string `json:"map,omitempty"`
}

func NormalizeWorldOptions(players int, options WorldOptions) (WorldOptions, error) {
	if players < 2 || players > 8 {
		return options, errors.New("红色警戒支持 2～8 个席位")
	}
	if options.Factions == nil {
		options.Factions = make([]int, players)
		for seat := range options.Factions {
			options.Factions[seat] = seat % 2
		}
	}
	if options.Teams == nil {
		options.Teams = make([]int, players)
		for seat := range options.Teams {
			options.Teams[seat] = seat
		}
	}
	if len(options.Factions) != players || len(options.Teams) != players {
		return options, errors.New("阵营和队伍数量须与席位一致")
	}
	options.Factions = append([]int(nil), options.Factions...)
	options.Teams = append([]int(nil), options.Teams...)
	teams := map[int]bool{}
	for seat := 0; seat < players; seat++ {
		if options.Factions[seat] < 0 || options.Factions[seat] > 1 || options.Teams[seat] < 0 || options.Teams[seat] > 7 {
			return options, errors.New("无效的阵营或队伍")
		}
		teams[options.Teams[seat]] = true
	}
	if len(teams) < 2 {
		return options, errors.New("至少需要两支对抗队伍")
	}
	if options.Map == "" {
		options.Map = DefaultMapID()
	}
	if _, ok := MapIndex(options.Map); !ok {
		return options, errors.New("无效的地图")
	}
	return options, nil
}
