package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io/fs"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type originalGame struct {
	Kind, Project, Owner, Hash string
}

func (s *Server) studioOriginals() ([]originalGame, error) {
	w := s.workshop
	w.originals = map[string]string{}
	w.builtins = map[string]gameapi.Module{}
	if _, err := s.db.Exec("CREATE TABLE IF NOT EXISTS studio_originals(kind TEXT PRIMARY KEY, project TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, hash TEXT NOT NULL UNIQUE REFERENCES studio_builds(hash))"); err != nil {
		return nil, err
	}
	invalid := errors.New("studio.original 无效的原作发布授权")
	seeds := map[string]string{}
	if s.cfg.StudioOriginals != "" {
		for _, pair := range strings.Split(s.cfg.StudioOriginals, ",") {
			id, hash, ok := strings.Cut(pair, "=")
			if !ok || !studio.ValidDigest(hash) || seeds[id] != "" || s.modules[id].ID == "" {
				return nil, invalid
			}
			seeds[id] = hash
		}
	}
	rows, err := s.db.Query("SELECT kind,hash FROM studio_originals")
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, hash string
		if rows.Scan(&id, &hash) != nil || seeds[id] != "" && seeds[id] != hash {
			rows.Close()
			return nil, invalid
		}
		seeds[id] = hash
	}
	if rows.Close() != nil || rows.Err() != nil {
		return nil, invalid
	}
	var additions []originalGame
	for id, hash := range seeds {
		var src, compiled, proof []byte
		var project, owner, identity, active string
		var registered bool
		err = s.db.QueryRow(`SELECT b.project,b.owner,b.source,b.compiled,b.identity,b.report,a.hash,
 EXISTS(SELECT 1 FROM studio_originals WHERE kind=? AND hash=b.hash AND project=b.project AND owner=b.owner)
 FROM studio_builds b JOIN studio_active a ON a.project=b.project
 JOIN user_controls c ON c.user_id=b.owner AND c.role='superadmin'
 WHERE b.hash=? AND b.status='published'
 AND NOT EXISTS(SELECT 1 FROM studio_builds v WHERE v.project=b.project AND v.owner<>b.owner)`, id, hash).Scan(&project, &owner, &src, &compiled, &identity, &proof, &active, &registered)
		if err != nil || !registered && active != hash {
			return nil, invalid
		}
		p, out, err := studioArtifact(src, compiled, hash, identity)
		builtin := s.modules[id]
		if err != nil || builtin.ID != id || p.Meta.Source != id || p.Meta.ID != project || p.Meta.Title != builtin.Name || w.originals[p.Meta.Kind()] != "" || !s.validStudioProof(p, out, proof, owner, true) {
			return nil, invalid
		}
		if !registered {
			var index struct{ GameVersions map[string]string }
			raw, e := fs.ReadFile(s.files, "game-load-manifest.json")
			if e != nil || json.Unmarshal(raw, &index) != nil || !studio.Newer(index.GameVersions[id], p.Meta.Version) {
				return nil, invalid
			}
			additions = append(additions, originalGame{id, project, owner, hash})
		}
		w.originals[p.Meta.Kind()] = id
		w.builtins[id] = builtin
	}
	return additions, nil
}

func (s *Server) saveOriginals(games []originalGame) error {
	for kind := range s.workshop.builtins {
		if s.workshop.slots[kind] == nil {
			return errors.New("studio.original 缺少已批准的当前版本")
		}
	}
	if len(games) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, g := range games {
		if _, err = tx.Exec("INSERT INTO studio_originals(kind,project,owner,hash) VALUES(?,?,?,?)", g.Kind, g.Project, g.Owner, g.Hash); err != nil {
			return err
		}
		if _, err = tx.Exec("INSERT INTO admin_audit(actor,actor_name,action,target,detail,created_at) VALUES('system','平台发布','studio_original',?,?,?)", g.Kind, g.Project+" "+g.Hash, time.Now().Unix()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func compatibleOriginal(r *studio.Runtime, original gameapi.Module) bool {
	m := r.Module
	if r.Meta.Source != original.ID || r.Meta.Title != original.Name ||
		original.Realtime || original.SupportsSave || original.SupportsCheckpoint || original.RatingPolicy != "" ||
		original.Prepare != nil || original.ReconcileSeats != nil || original.StreamView != nil || original.OnAutomationChange != nil ||
		original.Reclaim == nil || original.BotAction == nil {
		return false
	}
	return original.MinPlayers == m.MinPlayers && original.MaxPlayers == m.MaxPlayers &&
		len(r.Meta.Players) == m.MaxPlayers-m.MinPlayers+1 && original.PreciseTimers == m.PreciseTimers &&
		(original.OnTimer == nil) == (m.OnTimer == nil) && (original.AcceptStale == nil) == (m.AcceptStale == nil)
}

func (s *Server) restoreOriginalRoom(r *Room) (bool, error) {
	kind := s.workshop.originals[r.Kind]
	moved := kind != ""
	if moved {
		if r.PlayerStorage != nil {
			r.PlayerStorage.GameID = r.Kind
		}
		r.Kind = kind
		if r.Game != nil {
			r.Game.Kind = kind
		}
	}
	if r.Module != nil && s.workshop.slots[r.Kind] != nil {
		digest := studio.MatchDigest(*r.Module)
		if (moved || digest != "" || s.workshop.builtins[r.Kind].ID == "") && s.workshop.slots[r.Kind].Version(digest) == nil {
			return false, errors.New("studio.original 对局指定的游戏版本不可用")
		}
	}
	return moved, nil
}

func copyStudioPurchases(tx *sql.Tx, aliases map[string]string) error {
	for from, to := range aliases {
		if _, err := tx.Exec("INSERT OR IGNORE INTO library_games(user_id,kind,source,acquired) SELECT user_id,?,source,acquired FROM library_games WHERE kind=?", to, from); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) lockedContent(content *gameContent) bool {
	id := content.GameID
	slot := s.workshop.slots[id]
	legacy := false
	seen := map[string]bool{content.Build: true}
	for _, r := range s.rooms {
		if r.Kind != id || r.Module == nil || r.Status == "closed" {
			continue
		}
		digest := studio.MatchDigest(*r.Module)
		if digest == "" && slot.Original != nil {
			legacy = true
			continue
		}
		if seen[digest] {
			continue
		}
		if saved := slot.Version(digest); saved != nil {
			seen[digest] = true
			content.Files = append(content.Files, studioFrameFile(saved))
		}
	}
	return legacy
}

func (s *Server) controlModule(r *Room) gameapi.Module {
	if builtin, ok := s.workshop.builtins[r.Kind]; ok && r.Module != nil && studio.MatchDigest(*r.Module) == "" {
		return builtin
	}
	return s.modules[r.Kind]
}
