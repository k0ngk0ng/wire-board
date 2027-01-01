package server

import (
	"errors"
	"slices"
	"time"
)

func (s *Server) applyModuleAutomation(room *Room, actor int, enabled bool, version int, now time.Time) error {
	if room == nil || actor < 0 || actor >= len(room.Seats) || room.Status != "playing" || room.Game == nil || room.Game.Finished || room.Seats[actor].Bot || room.Module == nil {
		return errors.New("只能在对局中开启或取消自己的托管")
	}
	module := s.controlModule(room)
	if slices.Contains(room.Module.Eliminated, actor) {
		return errors.New("已出局的玩家无需托管")
	}
	if module.BotAction == nil {
		return errors.New("此游戏不支持托管")
	}
	if !enabled && room.Seats[actor].AutoPlay && (module.Realtime || module.ReclaimOnCancel || (room.Module.Deadline > 0 && room.Module.Deadline <= room.gameNow(now).UnixMilli() && slices.Contains(room.Module.TimeoutActors, actor))) {
		match, err := module.Reclaim(moduleContext(room, actor, version, now), *room.Module)
		if err != nil {
			return err
		}
		if err = module.ValidateMatch(match, len(room.Seats)); err != nil {
			return err
		}
		if err = s.setModule(room, match); err != nil {
			return err
		}
	}
	room.Seats[actor].TimeoutAutoPlay = false
	changed := room.Seats[actor].AutoPlay != enabled
	room.Seats[actor].AutoPlay = enabled
	if changed && module.OnAutomationChange != nil {
		match, err := module.OnAutomationChange(moduleContext(room, actor, version, now), *room.Module)
		if err != nil {
			return err
		}
		return s.setModule(room, match)
	}
	return nil
}
