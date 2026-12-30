package server

import (
	"net/http"
	"time"
)

type gameLibrary struct {
	owned     map[string]map[string]bool
	revisions map[string]string
}

func (s *Server) initLibrary() error {
	if !s.cfg.RequireLibrary {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`CREATE TABLE IF NOT EXISTS library_games(
 user_id TEXT NOT NULL,kind TEXT NOT NULL,source TEXT NOT NULL,acquired INTEGER NOT NULL,
 PRIMARY KEY(user_id,kind));
 INSERT OR IGNORE INTO library_games(user_id,kind,source,acquired)
 SELECT m.user_id,json_extract(CAST(h.snapshot AS TEXT),'$.kind'),'history',h.ended
 FROM match_members m JOIN match_history h ON h.id=m.match_id JOIN users u ON u.id=m.user_id
 WHERE json_valid(CAST(h.snapshot AS TEXT)) AND json_extract(CAST(h.snapshot AS TEXT),'$.kind')<>'';
 INSERT OR IGNORE INTO library_games(user_id,kind,source,acquired)
 SELECT a.user_id,a.room_kind,'history',a.created_at FROM user_activity a JOIN users u ON u.id=a.user_id
 WHERE a.action IN ('start','restart') AND a.room_kind<>'' AND a.match_id<>'';`); err != nil {
		return err
	}
	for _, room := range s.rooms {
		if room.Game == nil || room.Status == "waiting" {
			continue
		}
		for _, seat := range room.Seats {
			if seat.Bot || seat.ID == "" {
				continue
			}
			if _, err = tx.Exec("INSERT OR IGNORE INTO library_games(user_id,kind,source,acquired) SELECT id,?,'history',? FROM users WHERE id=?", room.Kind, room.Updated, seat.ID); err != nil {
				return err
			}
		}
	}
	if err = copyStudioPurchases(tx, s.workshop.originals); err != nil {
		return err
	}
	library := &gameLibrary{owned: map[string]map[string]bool{}, revisions: map[string]string{}}
	rows, err := tx.Query("SELECT user_id,kind FROM library_games")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, kind string
		if err = rows.Scan(&id, &kind); err != nil {
			return err
		}
		library.grant(id, kind)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = rows.Close(); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.library = library
	return nil
}

func (l *gameLibrary) grant(id, kind string) {
	if l.owned[id] == nil {
		l.owned[id] = map[string]bool{}
	}
	l.owned[id][kind] = true
}

func (s *Server) ownedGames(id string) []string {
	items := []string{}
	for _, kind := range s.gameKinds {
		if s.library.owned[id][kind] && !s.hiddenGames[kind] {
			items = append(items, kind)
		}
	}
	return items
}

func (s *Server) purchase(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	user, ok := s.needUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Games []string `json:"games"`
	}
	if !decode(w, r, &input) {
		return
	}
	if len(input.Games) == 0 || len(input.Games) > 256 {
		fail(w, 400, "请选择要购买的游戏")
		return
	}
	additions := map[string]bool{}
	for _, kind := range input.Games {
		if s.gameNames[kind] == "" {
			fail(w, 400, "游戏不存在")
			return
		}
		if s.hiddenGames[kind] {
			fail(w, 403, "该游戏已下架")
			return
		}
		if !s.library.owned[user.ID][kind] {
			additions[kind] = true
		}
	}
	if len(additions) > 0 {
		if err := s.buyGames(user.ID, additions); err != nil {
			fail(w, 500, "购买未完成，请重试")
			return
		}
		s.broadcast()
	}
	respond(w, 200, map[string]any{"library": s.ownedGames(user.ID), "total": 0})
}
func (s *Server) buyGames(id string, additions map[string]bool) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	for kind := range additions {
		if _, err = tx.Exec("INSERT OR IGNORE INTO library_games(user_id,kind,source,acquired) VALUES(?,?,'free',?)", id, kind, now); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	for kind := range additions {
		s.library.grant(id, kind)
	}
	return nil
}

func (s *Server) allowLaunch(w http.ResponseWriter, r *http.Request, user, kind string) bool {
	if s.library == nil {
		return true
	}
	if !s.library.owned[user][kind] {
		fail(w, 403, "请先在商店免费购买该游戏")
		return false
	}
	revision := r.Header.Get("X-Game-Revision")
	if !mediaHash.MatchString(revision) {
		fail(w, 409, "请先从游戏库下载并启动游戏")
		return false
	}
	current := s.library.revisions[kind]
	if version, published := s.studioContent(kind); published {
		current = version.Revision
	}
	if revision != current {
		fail(w, 409, "游戏已更新，请回到游戏库验证本机文件")
		return false
	}
	return true
}
