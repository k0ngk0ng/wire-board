package server

import (
	"encoding/json"
	"log"
	"time"
)

const waitingRoomIdleLimit = 10 * time.Minute
const roomIdleLimit = 24 * time.Hour
const pausedRoomIdleLimit = 30 * 24 * time.Hour

func (r *Room) inactiveLimit() time.Duration {
	if r.Status == "waiting" {
		return waitingRoomIdleLimit
	}
	if r.Status == "playing" && r.Module != nil && r.Module.Paused {
		return pausedRoomIdleLimit
	}
	return roomIdleLimit
}

// Called under s.mu, or during startup before the server is exposed. Only player
// commands and bot actions renew LastActive; reads, chat, spectators and forced
// timeout actions cannot keep an abandoned room alive forever.
func (s *Server) expireIdleRooms(now time.Time) {
	for id, room := range s.rooms {
		if room.Status != "waiting" && room.Status != "playing" {
			continue
		}
		limit := room.inactiveLimit()
		if room.LastActive <= 0 || room.LastActive > now.Add(-limit).Unix() {
			continue
		}
		raw, _ := json.Marshal(room)
		var next Room
		_ = json.Unmarshal(raw, &next)
		reason := "inactive"
		if room.Status == "waiting" {
			reason = "waiting_timeout"
		}
		next.Status, next.CloseReason = "closed", reason
		next.Loading = nil
		next.TurnDeadline, next.BotAt = 0, 0
		next.Updated = now.Unix()
		next.Version++
		for i := range next.Seats {
			next.Seats[i].AutoPlay = false
			next.Seats[i].TimeoutAutoPlay = false
		}
		if next.Game != nil {
			message := "牌桌连续 24 小时无人操作，已自动关闭，本局不计胜负与积分。"
			if limit == pausedRoomIdleLimit {
				message = "暂停对局连续 30 天无人操作，已自动关闭，本局不计胜负与积分。"
			}
			if next.RatingPolicy != "" && next.RatingStarted && next.Rated {
				message = "合作挑战超过无人操作保留期限，已按全队失败结算，每位参与者扣除 10 积分。"
			}
			next.Game.Log = append(next.Game.Log, message)
			if len(next.Game.Log) > 80 {
				next.Game.Log = next.Game.Log[len(next.Game.Log)-80:]
			}
		}
		if err := s.save(&next); err != nil {
			log.Printf("close inactive room %s: %v", id, err)
			continue
		}
		s.rooms[id] = &next
		s.broadcast()
	}
}
