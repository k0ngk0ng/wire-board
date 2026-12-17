package server

import (
	"log"
	"slices"
	"time"
)

const roomIdleLimit = 10 * time.Minute

func (r *Room) recordPlayerActivity(now time.Time) {
	r.LastActive, r.LastActiveMS = now.Unix(), now.UnixMilli()
}

func (r *Room) idleDeadline() time.Time {
	if r.LastActiveMS > 0 && r.LastActiveMS/1000 == r.LastActive {
		return time.UnixMilli(r.LastActiveMS).Add(roomIdleLimit)
	}
	return time.Unix(r.LastActive, 0).Add(roomIdleLimit)
}

func (r *Room) idleExpired(now time.Time) bool {
	return (r.Status == "waiting" || r.Status == "playing") && r.LastActive > 0 && !now.Before(r.idleDeadline())
}

func (r *Room) playerCommand(next *Room, command string, actor int) bool {
	switch command {
	case "load_begin", "load_ready":
		return false
	case "join":
		return actor < 0
	case "autoplay":
		return r.Seats[actor].AutoPlay != next.Seats[actor].AutoPlay
	case "save":
		return !slices.Contains(r.SaveVotes, r.Seats[actor].ID)
	case "save_cancel":
		return len(next.SaveVotes) < len(r.SaveVotes)
	}
	return true
}

func (s *Server) expireIdleRooms(now time.Time) {
	for _, room := range s.rooms {
		if err := s.expireIdleRoom(room, now); err != nil {
			log.Printf("close inactive room %s: %v", room.ID, err)
		}
	}
}

func (s *Server) expireIdleRoom(room *Room, now time.Time) error {
	if !room.idleExpired(now) {
		return nil
	}
	next, err := cloneBotRoom(room)
	if err != nil {
		return err
	}
	next.Status, next.CloseReason = "closed", "inactive"
	if room.Status == "waiting" {
		next.CloseReason = "waiting_timeout"
	}
	next.Loading, next.SaveVotes = nil, nil
	next.TurnDeadline, next.BotAt, next.OfflineAtMS = 0, 0, 0
	next.Updated = now.Unix()
	next.Version++
	for i := range next.Seats {
		next.Seats[i].AutoPlay = false
		next.Seats[i].TimeoutAutoPlay = false
	}
	if next.Game != nil {
		message := "所有玩家连续 10 分钟未操作，房间已自动关闭，本局不计胜负与积分。"
		if next.RatingPolicy != "" && next.RatingStarted && next.Rated {
			message = "所有玩家连续 10 分钟未操作，合作挑战按全队失败结算，每位参与者扣除 10 积分。"
		}
		next.Game.Log = append(next.Game.Log, message)
		if len(next.Game.Log) > 80 {
			next.Game.Log = next.Game.Log[len(next.Game.Log)-80:]
		}
	}
	if err := s.save(next); err != nil {
		return err
	}
	s.rooms[room.ID] = next
	s.broadcast()
	return nil
}
