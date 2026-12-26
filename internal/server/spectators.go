package server

import (
	"net/http"

	"golang.org/x/crypto/bcrypt"
)

func spectatorIndex(room *Room, userID string) int {
	for i, user := range room.Spectators {
		if user.ID == userID {
			return i
		}
	}
	return -1
}

func (s *Server) watching(userID string) *Room {
	for _, room := range s.rooms {
		if spectatorIndex(room, userID) >= 0 {
			return room
		}
	}
	return nil
}

func (s *Server) watch(w http.ResponseWriter, r *http.Request) {
	s.watchWithAuthority(w, r, false)
}

func (s *Server) adminWatch(w http.ResponseWriter, r *http.Request) {
	s.watchWithAuthority(w, r, true)
}

func (s *Server) watchWithAuthority(w http.ResponseWriter, r *http.Request, administrative bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	authenticate := s.needUser
	if administrative {
		authenticate = s.needAdmin
	}
	u, ok := authenticate(w, r)
	if !ok {
		return
	}
	room := s.rooms[r.PathValue("id")]
	if room == nil {
		fail(w, 404, "牌桌不存在")
		return
	}
	var req struct {
		Leave    bool   `json:"leave"`
		Password string `json:"password"`
	}
	if !decode(w, r, &req) {
		return
	}
	index := spectatorIndex(room, u.ID)
	next := *room
	next.Spectators = append([]User(nil), room.Spectators...)
	var previous *Room
	if req.Leave {
		if index < 0 {
			respond(w, 200, map[string]bool{"ok": true})
			return
		}
		next.Spectators = append(next.Spectators[:index], next.Spectators[index+1:]...)
	} else {
		if !administrative && !s.allowLaunch(w, r, u.ID, room.Kind) {
			return
		}
		if !administrative && room.SavedAt > 0 && seatIndex(room, u.ID) < 0 {
			fail(w, 403, "续档房间仅限原参与玩家进入")
			return
		}
		if !administrative && s.hiddenGames[room.Kind] {
			fail(w, 403, "该桌游已下架，暂时不能加入观战")
			return
		}
		if index >= 0 {
			respond(w, 200, map[string]bool{"ok": true})
			return
		}
		if s.current(u.ID) != nil || !administrative && s.watching(u.ID) != nil {
			fail(w, 409, "请先离开当前牌桌或结束观战")
			return
		}
		if room.Game == nil || room.Status != "playing" {
			fail(w, 400, "牌桌尚未开局或已关闭")
			return
		}
		if !administrative && room.Password != "" && bcrypt.CompareHashAndPassword([]byte(room.Password), []byte(req.Password)) != nil {
			fail(w, 403, "房间密码不正确")
			return
		}
		next.Spectators = append(next.Spectators, u)
		if administrative {
			if watched := s.watching(u.ID); watched != nil && watched.ID != room.ID {
				copy := *watched
				copy.Spectators = append([]User(nil), watched.Spectators...)
				at := spectatorIndex(&copy, u.ID)
				copy.Spectators = append(copy.Spectators[:at], copy.Spectators[at+1:]...)
				previous = &copy
			}
		}
	}
	var err error
	if administrative {
		rooms := []*Room{&next}
		if previous != nil {
			rooms = append(rooms, previous)
		}
		err = s.adminCommit(u, "room_watched", room.ID, "观战房间 · "+room.Name, rooms, nil, s.clientIP(r))
	} else {
		err = s.save(&next)
	}
	if err != nil {
		fail(w, 500, "无法保存观战状态，请重试")
		return
	}
	s.rooms[room.ID] = &next
	s.broadcast()
	respond(w, 200, map[string]bool{"ok": true})
}
