package server

import (
	"database/sql"
	"errors"
	"maps"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

var errPlayerDataConflict = errors.New("玩家记录已更新，请重新开局读取最新进度")

type playerStorage struct {
	GameID    string              `json:"gameId,omitempty"`
	Slots     map[string]int      `json:"slots"`
	Revisions []map[string]string `json:"revisions"`
}

type pendingPlayerWrite struct {
	gameapi.PlayerWrite
	previous string
}

func (s *Server) initPlayerData() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS studio_player_data(
		game_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		slot TEXT NOT NULL,
		schema_version INTEGER NOT NULL,
		revision TEXT NOT NULL,
		data BLOB NOT NULL,
		updated_at INTEGER NOT NULL,
		PRIMARY KEY(game_id,user_id,slot)
	) WITHOUT ROWID`)
	return err
}

func (s *Server) loadPlayerData(r *Room, slots map[string]int) (gameapi.PlayerData, error) {
	r.PlayerStorage = nil
	if len(slots) == 0 {
		return nil, nil
	}
	gameID := r.Kind
	if slot := s.workshop.slots[r.Kind]; slot != nil {
		gameID = slot.Current().Meta.Kind()
	}
	if !strings.HasPrefix(gameID, "ugc_") {
		return nil, errors.New("玩家记录仅供工作室游戏使用")
	}
	storage := &playerStorage{GameID: gameID, Slots: maps.Clone(slots), Revisions: make([]map[string]string, len(r.Seats))}
	data := make(gameapi.PlayerData, len(r.Seats))
	for i, seat := range r.Seats {
		if seat.Bot || seat.Left {
			continue
		}
		data[i] = map[string]gameapi.PlayerRecord{}
		storage.Revisions[i] = map[string]string{}
		rows, err := s.db.Query("SELECT slot,schema_version,revision,data FROM studio_player_data WHERE game_id=? AND user_id=?", gameID, seat.ID)
		if err != nil {
			return nil, errors.New("无法读取玩家记录")
		}
		for rows.Next() {
			var name, revision string
			var schema int
			var raw []byte
			if err = rows.Scan(&name, &schema, &revision, &raw); err != nil {
				rows.Close()
				return nil, errors.New("玩家记录格式损坏")
			}
			if slots[name] == 0 {
				continue
			}
			if schema > slots[name] {
				rows.Close()
				return nil, errors.New("当前游戏版本无法读取较新的玩家记录")
			}
			if revision == "" || schema < 1 || !gameapi.ValidPlayerData(raw) {
				rows.Close()
				return nil, errors.New("玩家记录格式损坏")
			}
			data[i][name] = gameapi.PlayerRecord{Schema: schema, Data: raw}
			storage.Revisions[i][name] = revision
		}
		if rows.Close() != nil || rows.Err() != nil {
			return nil, errors.New("无法读取玩家记录")
		}
	}
	r.PlayerStorage = storage
	return data, nil
}

func (r *Room) storageGame() string {
	if r.PlayerStorage != nil && r.PlayerStorage.GameID != "" {
		return r.PlayerStorage.GameID
	}
	return r.Kind
}

func (r *Room) stagePlayerWrites(match *gameapi.Match) error {
	if len(match.PlayerWrites) == 0 {
		return nil
	}
	p := r.PlayerStorage
	if p == nil || len(p.Revisions) != len(r.Seats) || !strings.HasPrefix(r.storageGame(), "ugc_") {
		return errors.New("当前对局未启用玩家记录")
	}
	if err := gameapi.ValidatePlayerWrites(p.Slots, match.PlayerWrites, len(r.Seats)); err != nil {
		return err
	}
	for _, w := range match.PlayerWrites {
		seat := r.Seats[w.Seat]
		if seat.Bot || seat.Left {
			continue
		}
		revisions := p.Revisions[w.Seat]
		if revisions == nil || seat.ID == "" {
			return errors.New("无效的玩家记录席位")
		}
		r.playerWrites = append(r.playerWrites, pendingPlayerWrite{w, revisions[w.Slot]})
		if w.Delete {
			delete(revisions, w.Slot)
		} else {
			revisions[w.Slot] = randomID(16)
		}
	}
	match.PlayerWrites = nil
	return nil
}

func updateRoomSnapshot(tx *sql.Tx, r *Room, snapshot []byte) error {
	updated, err := tx.Exec("UPDATE rooms SET snapshot=? WHERE id=?", snapshot, r.ID)
	if err != nil {
		return err
	}
	if len(r.playerWrites) == 0 {
		return nil
	}
	if n, err := updated.RowsAffected(); err != nil || n != 1 {
		return errors.New("未能保存玩家记录对应的房间")
	}
	added := map[string]bool{}
	for _, w := range r.playerWrites {
		user := r.Seats[w.Seat].ID
		revision := r.PlayerStorage.Revisions[w.Seat][w.Slot]
		schema := r.PlayerStorage.Slots[w.Slot]
		var result sql.Result
		var err error
		switch {
		case w.Delete && w.previous == "":
			var exists bool
			if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM studio_player_data WHERE game_id=? AND user_id=? AND slot=?)", r.storageGame(), user, w.Slot).Scan(&exists); err != nil {
				return err
			}
			if exists {
				return errPlayerDataConflict
			}
			continue
		case w.Delete:
			result, err = tx.Exec("DELETE FROM studio_player_data WHERE game_id=? AND user_id=? AND slot=? AND revision=?", r.storageGame(), user, w.Slot, w.previous)
		case w.previous == "":
			result, err = tx.Exec("INSERT INTO studio_player_data(game_id,user_id,slot,schema_version,revision,data,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(game_id,user_id,slot) DO NOTHING", r.storageGame(), user, w.Slot, schema, revision, []byte(w.Data), r.Updated)
			added[user] = true
		default:
			result, err = tx.Exec("UPDATE studio_player_data SET schema_version=?,revision=?,data=?,updated_at=? WHERE game_id=? AND user_id=? AND slot=? AND revision=?", schema, revision, []byte(w.Data), r.Updated, r.storageGame(), user, w.Slot, w.previous)
		}
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n != 1 {
			return errPlayerDataConflict
		}
	}
	for user := range added {
		var count int
		if err := tx.QueryRow("SELECT count(*) FROM studio_player_data WHERE game_id=? AND user_id=?", r.storageGame(), user).Scan(&count); err != nil {
			return err
		}
		if count > gameapi.MaxPlayerSlots {
			return errors.New("玩家存档槽数量超限")
		}
	}
	r.playerWrites = nil
	return nil
}
