package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"time"
)

type adminInvite struct {
	ID        string `json:"id"`
	Code      string `json:"code"`
	Enabled   bool   `json:"enabled"`
	Default   bool   `json:"default"`
	Uses      int    `json:"uses"`
	CreatedAt int64  `json:"createdAt"`
}

func (s *Server) initInvites() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`CREATE TABLE IF NOT EXISTS invite_codes(id TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_invites(user_id TEXT PRIMARY KEY REFERENCES users(id),invite_id TEXT NOT NULL REFERENCES invite_codes(id));
CREATE INDEX IF NOT EXISTS user_invites_code ON user_invites(invite_id);
CREATE TABLE IF NOT EXISTS invite_settings(id INTEGER PRIMARY KEY CHECK(id=1),initialized_at INTEGER NOT NULL);`); err != nil {
		return err
	}
	var initialized int64
	err = tx.QueryRow("SELECT initialized_at FROM invite_settings WHERE id=1").Scan(&initialized)
	if errors.Is(err, sql.ErrNoRows) {
		if s.cfg.InviteCode == "" {
			return errors.New("首次启动请设置 INVITE_CODE 注册邀请码")
		}
		now := time.Now().Unix()
		if _, err = tx.Exec("INSERT INTO invite_codes(id,code,enabled,is_default,created_at) VALUES(?,?,1,1,?)", randomID(12), s.cfg.InviteCode, now); err != nil {
			return err
		}
		if _, err = tx.Exec("INSERT INTO invite_settings(id,initialized_at) VALUES(1,?)", now); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Server) adminInvites(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	actor, ok := s.needAdmin(w, r)
	if !ok {
		return
	}
	if r.Method == http.MethodPost {
		var req struct{}
		if !decode(w, r, &req) {
			return
		}
		bytes := make([]byte, 16)
		if _, err := rand.Read(bytes); err != nil {
			fail(w, 500, "无法生成邀请码，请重试")
			return
		}
		invite := adminInvite{ID: randomID(12), Code: hex.EncodeToString(bytes), Enabled: true, CreatedAt: time.Now().Unix()}
		err := s.adminCommit(actor, "invite_created", invite.ID, "", nil, func(tx *sql.Tx) error {
			_, err := tx.Exec("INSERT INTO invite_codes(id,code,enabled,created_at) VALUES(?,?,1,?)", invite.ID, invite.Code, invite.CreatedAt)
			return err
		}, s.clientIP(r))
		if err != nil {
			fail(w, 500, "无法保存邀请码，请重试")
			return
		}
		respond(w, 201, invite)
		return
	}
	rows, err := s.db.Query(`SELECT c.id,c.code,c.enabled,c.is_default,c.created_at,COUNT(u.user_id) FROM invite_codes c LEFT JOIN user_invites u ON u.invite_id=c.id GROUP BY c.id ORDER BY c.is_default DESC,c.created_at DESC,c.rowid DESC`)
	if err != nil {
		fail(w, 500, "无法读取邀请码")
		return
	}
	defer rows.Close()
	invites := []adminInvite{}
	for rows.Next() {
		var invite adminInvite
		if err = rows.Scan(&invite.ID, &invite.Code, &invite.Enabled, &invite.Default, &invite.CreatedAt, &invite.Uses); err != nil {
			break
		}
		invites = append(invites, invite)
	}
	if err == nil {
		err = rows.Err()
	}
	if err != nil {
		fail(w, 500, "无法读取邀请码")
		return
	}
	respond(w, 200, map[string]any{"invites": invites})
}

func (s *Server) adminManageInvite(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	actor, ok := s.needAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Action != "enable" && req.Action != "disable" {
		fail(w, 400, "未知的邀请码操作")
		return
	}
	id := r.PathValue("id")
	var exists bool
	if err := s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM invite_codes WHERE id=?)", id).Scan(&exists); err != nil {
		fail(w, 500, "无法读取邀请码")
		return
	}
	if !exists {
		fail(w, 404, "邀请码不存在")
		return
	}
	err := s.adminCommit(actor, "invite_"+req.Action, id, "", nil, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE invite_codes SET enabled=? WHERE id=?", req.Action == "enable", id)
		return err
	}, s.clientIP(r))
	if err != nil {
		fail(w, 500, "无法更新邀请码，请重试")
		return
	}
	respond(w, 200, map[string]bool{"ok": true})
}
