package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"golang.org/x/crypto/bcrypt"
)

func (s *Server) createModule(w http.ResponseWriter, user User, module gameapi.Module, name, password string, capacity int, raw json.RawMessage) {
	if capacity < module.MinPlayers || capacity > module.MaxPlayers {
		fail(w, 400, "人数不符合游戏要求")
		return
	}
	options, err := module.Configure(capacity, raw)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if !json.Valid(options) || string(options) == "null" {
		fail(w, 400, "无效游戏设置")
		return
	}
	hash := ""
	if password != "" {
		value, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			fail(w, 500, "无法设置房间密码")
			return
		}
		hash = string(value)
	}
	now := time.Now()
	r := &Room{ID: randomID(4), Name: name, Kind: module.ID, Options: options, Host: user.ID, Capacity: capacity, Seats: []Seat{{User: user, Ready: module.MaxPlayers == 1}}, Version: 1, Status: "waiting", Password: hash, Updated: now.Unix(), SupportsSave: module.SupportsSave}
	r.recordPlayerActivity(now)
	if err = s.reconcileSeats(nil, r); err != nil {
		fail(w, 400, err.Error())
		return
	}
	if err = s.save(r); err != nil {
		fail(w, 500, "无法保存房间")
		return
	}
	s.rooms[r.ID] = r
	s.broadcast()
	respond(w, 201, summary(r))
}

func (s *Server) initModules() error {
	s.modules = map[string]gameapi.Module{}
	s.gameNames = map[string]string{}
	s.gameKinds = append([]string(nil), gameKinds...)
	for k, v := range gameNames {
		s.gameNames[k] = v
	}
	for _, module := range s.cfg.Modules {
		if err := module.Validate(); err != nil {
			return err
		}
		if s.gameNames[module.ID] != "" {
			return fmt.Errorf("duplicate game registration: %s", module.ID)
		}
		s.modules[module.ID], s.gameNames[module.ID] = module, module.Name
		s.gameKinds = append(s.gameKinds, module.ID)
	}
	return nil
}

func moduleContext(r *Room, actor, version int, now time.Time) gameapi.Context {
	automated := make([]bool, len(r.Seats))
	for i, seat := range r.Seats {
		automated[i] = seat.computerControlled()
	}
	return gameapi.Context{Actor: actor, Players: len(r.Seats), Automated: automated, Version: r.Version, RequestedVersion: version, Now: r.gameNow(now)}
}

// prepareModule only changes options and readiness on the command's detached
// candidate room. Authentication, version/nonce and persistence remain in the
// shared command transaction. No game-specific selection semantics live here.
func (s *Server) prepareModule(r *Room, actor int, action json.RawMessage) error {
	module, ok := s.modules[r.Kind]
	if !ok || module.Prepare == nil {
		return errors.New("此游戏不支持房间准备设置")
	}
	if r.Status != "waiting" || actor < 0 || actor >= len(r.Seats) || r.Seats[actor].Bot || r.Seats[actor].Left {
		return errors.New("只有已入座玩家能在开局前修改准备设置")
	}
	valid := func(raw json.RawMessage) bool {
		return json.Valid(raw) && !bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
	}
	if !valid(action) {
		return errors.New("无效准备操作")
	}
	bots := make([]bool, len(r.Seats))
	for i, seat := range r.Seats {
		bots[i] = seat.Bot
	}
	ctx := gameapi.PreparationContext{Actor: actor, Capacity: r.Capacity, Host: r.Host == r.Seats[actor].ID, Bots: bots}
	prepared, err := module.Prepare(ctx, append(json.RawMessage(nil), r.Options...), append(json.RawMessage(nil), action...))
	if err != nil {
		return err
	}
	if !valid(prepared) {
		return errors.New("无效游戏设置")
	}
	configured, err := module.Configure(r.Capacity, append(json.RawMessage(nil), prepared...))
	if err != nil {
		return err
	}
	if !valid(configured) {
		return errors.New("无效游戏设置")
	}
	r.Options = append(json.RawMessage(nil), configured...)
	return nil
}

func (s *Server) reconcileSeats(previous, next *Room) error {
	m := s.modules[next.Kind]
	if m.ReconcileSeats == nil || next.Status != "waiting" || len(next.Seats) == 0 {
		return nil
	}
	var prior json.RawMessage
	if previous != nil {
		prior = slices.Clone(previous.Options)
	}
	change := gameapi.SeatChange{Capacity: next.Capacity, Previous: make([]int, len(next.Seats)), Bots: make([]bool, len(next.Seats))}
	for i, seat := range next.Seats {
		change.Previous[i] = -1
		if previous != nil {
			change.Previous[i] = seatIndex(previous, seat.ID)
		}
		change.Bots[i] = seat.Bot
	}
	updated, err := m.ReconcileSeats(change, prior, slices.Clone(next.Options))
	if err != nil {
		return err
	}
	configured, err := m.Configure(next.Capacity, updated)
	if err != nil {
		return err
	}
	if !json.Valid(configured) || bytes.Equal(bytes.TrimSpace(configured), []byte("null")) {
		return errors.New("无效的座位设置")
	}
	next.Options = slices.Clone(configured)
	return nil
}

func (r *Room) setModule(match gameapi.Match, module gameapi.Module) error {
	if len(match.PlayerWrites) != 0 {
		return errors.New("只能在游戏行动或计时器中写入玩家记录")
	}
	if err := module.ValidateMatch(match, len(r.Seats)); err != nil {
		return err
	}
	if r.RatingPolicy == gameapi.RatingCoopCampaignV1 && match.Result != nil && !match.Result.Cooperative {
		return errors.New("cooperative challenge requires a shared outcome")
	}
	for actor, seat := range r.Seats {
		if seat.Left && slices.Contains(match.Actors, actor) {
			return errors.New("departed player cannot act")
		}
	}
	if match.Log == nil {
		match.Log = []string{}
	}
	r.Module = &match
	// A consent applies only to this unchanged position. Timers, computer moves,
	// handover and ordinary actions all publish their state through this boundary.
	r.SaveVotes = nil
	r.observeChallengeEligibility(match)
	r.TurnDeadline = match.Deadline
	if r.TurnDeadline > 0 {
		r.TurnDeadline += r.ClockOffsetMS
	}
	if r.Loading != nil {
		r.TurnDeadline = 0
	}
	// The old room envelope remains readable by platform history/chat code.
	// No game-specific rule or payload is placed in this compatibility header.
	r.Game = &game.State{Kind: r.Kind, Phase: "module", Turn: -1, Round: 1, Log: match.Log, Winners: []int{}}
	if len(match.Actors) != 0 {
		r.Game.Turn = match.Actors[0]
	}
	if match.Result != nil {
		r.Game.Finished, r.Game.Winners = true, append([]int{}, match.Result.Winners...)
		r.Status = "finished"
	}
	return nil
}

func (s *Server) startModule(r *Room, actor int, now time.Time, participantOptions ...json.RawMessage) error {
	m := s.modules[r.Kind]
	if len(r.Seats) < m.MinPlayers || len(r.Seats) > m.MaxPlayers {
		return errors.New("游戏人数不符合要求")
	}
	raw := r.Options
	if m.ReconcileSeats == nil && len(participantOptions) > 0 && len(participantOptions[0]) > 0 {
		raw = participantOptions[0]
	}
	options, err := m.Configure(len(r.Seats), raw)
	if err != nil {
		return err
	}
	if !json.Valid(options) || string(options) == "null" {
		return errors.New("无效游戏设置")
	}
	ctx := moduleContext(r, actor, r.Version, now)
	ctx.PlayerData, err = s.loadPlayerData(r, m.PlayerSlots)
	if err != nil {
		return err
	}
	match, err := m.Start(ctx, options)
	if err != nil {
		return err
	}
	if err = m.ValidateMatch(match, len(r.Seats)); err != nil {
		return err
	}
	if m.SupportsCheckpoint && !match.Unrated {
		return errors.New("可回退存档仅适用于非竞技对局")
	}
	r.SupportsCheckpoint, r.Checkpoint = m.SupportsCheckpoint, nil
	r.Status = "playing"
	r.MatchID, r.SetupVersion, r.Rated = randomID(12), r.Version+1, !match.HasComputerPlayers && !match.Unrated
	r.RatingPolicy, r.RatingStarted, r.RatingUnratedReason = m.RatingPolicy, m.RatingPolicy != "", ""
	for _, seat := range r.Seats {
		if seat.Bot {
			r.Rated = false
		}
	}
	if err = s.setModule(r, match); err != nil {
		return err
	}
	return nil
}

func (s *Server) applyModule(r *Room, actor, version int, action json.RawMessage, now time.Time) error {
	return s.applyModuleContext(r, moduleContext(r, actor, version, now), action)
}

func (s *Server) applyModuleContext(r *Room, ctx gameapi.Context, action json.RawMessage) error {
	return applyModuleRules(r, s.moduleSnapshot(r.Kind), ctx, action)
}

func applyModuleRules(r *Room, module gameapi.Module, ctx gameapi.Context, action json.RawMessage) error {
	if len(r.SaveVotes) != 0 && module.SaveControl != nil {
		return errors.New("正在确认保存，请先同意或取消保存")
	}
	if r.Loading != nil || r.Module == nil || r.Module.Result != nil || !slices.Contains(r.Module.Actors, ctx.Actor) {
		return errors.New("当前不能执行游戏行动")
	}
	match, err := module.Apply(ctx, *r.Module, action)
	if err != nil {
		return err
	}
	// An accepted input may advance game physics, but must not postpone an
	// already scheduled room frame (and starve controlled seats indefinitely).
	if module.Realtime && match.Result == nil && r.Module.SystemDeadline > 0 && match.SystemDeadline > r.Module.SystemDeadline {
		match.SystemDeadline = r.Module.SystemDeadline
	}
	if err = module.ValidateMatch(match, len(r.Seats)); err != nil {
		return err
	}
	if err = r.stagePlayerWrites(&match); err != nil {
		return err
	}
	return setModuleResult(r, module, match)
}

func (s *Server) moduleView(r *Room, viewer int) (map[string]any, error) {
	// View callbacks receive a detached snapshot, just like action callbacks.
	match := cloneModuleMatch(*r.Module)
	data, err := s.moduleSnapshot(r.Kind).View(match, viewer)
	if err != nil {
		return nil, err
	}
	return moduleViewData(r, match, data), nil
}

func moduleViewData(r *Room, match gameapi.Match, data any) map[string]any {
	attention := match.Attention
	if attention == nil {
		attention = match.Actors
	}
	actors := match.Actors
	deadline := match.SystemDeadline
	if match.PrivateSystemDeadline {
		deadline = 0
	}
	if deadline > 0 {
		deadline += r.ClockOffsetMS
	}
	if r.Loading != nil || r.OfflineAtMS > 0 {
		actors = []int{}
		attention = []int{}
		deadline = 0
	}
	view := map[string]any{"kind": r.Kind, "data": data, "actors": actors, "attention": attention, "eliminated": match.Eliminated, "systemDeadline": deadline, "finished": match.Result != nil, "winners": r.Game.Winners, "log": r.Game.Log, "phase": "module", "turn": r.Game.Turn, "round": 1}
	if match.Restartable {
		view["restartable"] = true
	}
	if match.Paused {
		view["paused"] = true
		view["pauseExpiresAt"] = r.idleDeadline().UnixMilli()
	}
	if r.OfflineAtMS > 0 {
		view["paused"] = true
	}
	return view
}

// Called under s.mu, before player timeouts. System events neither enable
// autoplay nor renew player activity. A failed callback or commit is retryable
// from the unchanged persisted snapshot on the next tick.
func (s *Server) expireModuleTimers(now time.Time) {
	s.expireModuleTimersAtCadence(now, false)
}

func (s *Server) expireModuleTimersAtCadence(now time.Time, precise bool) {
	for _, room := range s.rooms {
		if s.modules[room.Kind].Realtime || s.modules[room.Kind].PreciseTimers != precise {
			continue // Realtime frames use the fast clock and include bot controls.
		}
		if room.Status != "playing" || room.Loading != nil || room.Module == nil || room.Module.Paused || room.Module.Result != nil || room.Module.SystemDeadline == 0 || room.Module.SystemDeadline > room.gameNow(now).UnixMilli() || precise && room.idleExpired(now) {
			continue
		}
		if err := s.runModuleTimer(room, now); err != nil {
			log.Printf("module timer room %s: %v", room.ID, err)
		}
	}
}

func (s *Server) runModuleTimer(room *Room, now time.Time) error {
	m := s.modules[room.Kind]
	if m.OnTimer == nil {
		return errors.New("missing system timer callback")
	}
	raw, err := json.Marshal(room)
	if err != nil {
		return err
	}
	var next Room
	if err = json.Unmarshal(raw, &next); err != nil {
		return err
	}
	due := next.Module.SystemDeadline
	match, err := m.OnTimer(moduleContext(&next, -1, next.Version, now), *next.Module)
	if err != nil {
		return err
	}
	if match.SystemDeadline != 0 && match.SystemDeadline <= next.gameNow(now).UnixMilli() {
		return errors.New("system timer must clear or advance its deadline")
	}
	if err = m.ValidateMatch(match, len(next.Seats)); err != nil {
		return err
	}
	if err = next.stagePlayerWrites(&match); err != nil {
		return err
	}
	if err = s.setModule(&next, match); err != nil {
		return err
	}
	next.Version++
	// A recurring system clock must not postpone an already scheduled bot.
	// The bot scheduler keeps its own pacing after an actual player decision.
	next.Updated = now.Unix()
	snapshot, err := json.Marshal(&next)
	if err != nil {
		return err
	}
	record, err := json.Marshal(map[string]any{"type": "system_timer", "deadline": due})
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = updateRoomSnapshot(tx, &next, snapshot); err != nil {
		return err
	}
	if err = archiveGame(tx, &next); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO actions VALUES(?,?,?,?,?,?)", next.ID, "", fmt.Sprintf("timer-%d", next.Version), next.Version, record, now.Unix()); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.rooms[next.ID] = &next
	s.broadcast()
	return nil
}

func (s *Server) runModuleBot(room *Room, now time.Time, expired bool) {
	m := s.modules[room.Kind]
	if room.Loading != nil || room.Module == nil || room.Module.Paused || m.BotAction == nil {
		return
	}
	raw, err := json.Marshal(room)
	if err != nil {
		return
	}
	var next Room
	if err = json.Unmarshal(raw, &next); err != nil {
		return
	}
	actors := next.Module.Actors
	if expired {
		actors = next.Module.TimeoutActors
		for _, actor := range actors {
			seat := &next.Seats[actor]
			if !seat.Bot && !seat.AutoPlay {
				seat.AutoPlay, seat.TimeoutAutoPlay = true, true
			}
		}
	}
	if m.BotSearch != nil {
		// Persist timeout control before starting work, so a returning player can
		// cancel it and Reclaim their expired window while search is pending.
		changed := false
		for i := range next.Seats {
			changed = changed || next.Seats[i].AutoPlay != room.Seats[i].AutoPlay
		}
		if expired && changed {
			next.Version++
			next.Updated = now.Unix()
			record := map[string]any{"type": "autoplay", "enabled": true, "timeout": true, "actors": actors}
			if err := s.persistModuleBotEvent(&next, actors[0], record, now); err != nil {
				log.Printf("save timeout bot control room %s: %v", room.ID, err)
				return
			}
		}
		if s.startModuleBotSearch(&next, now, expired) {
			return
		}
	}
	actor := -1
	var action json.RawMessage
	for _, candidate := range actors {
		if !next.Seats[candidate].computerControlled() {
			continue
		}
		proposal, err := m.BotAction(moduleContext(&next, candidate, next.Version, now), *next.Module)
		if err != nil {
			log.Printf("module bot room %s: %v", room.ID, err)
			return
		}
		if proposal == nil {
			continue
		}
		actor, action = candidate, proposal
		break
	}
	if actor < 0 {
		return
	}
	if err := s.commitModuleBotDecision(&next, actor, action, now); err != nil {
		log.Printf("module bot room %s: %v", room.ID, err)
	}
}

func (s *Server) commitModuleBotDecision(next *Room, actor int, action json.RawMessage, now time.Time) error {
	if next.Module == nil || next.Module.Paused {
		return errors.New("paused game cannot accept automatic decisions")
	}
	if err := s.applyModule(next, actor, next.Version, action, now); err != nil {
		return err
	}
	next.Version++
	next.Updated, next.BotAt = now.Unix(), now.Add(900*time.Millisecond).UnixMilli()
	record := map[string]any{"type": "action", "action": action, "bot": next.Seats[actor].Bot, "autoPlay": next.Seats[actor].AutoPlay}
	return s.persistModuleBotEvent(next, actor, record, now)
}

// Caller holds s.mu. Persist control and decisions through the same transactional
// journal, publication and archive path; idle search never reaches this function.
func (s *Server) persistModuleBotEvent(next *Room, actor int, event any, now time.Time) error {
	snapshot, err := json.Marshal(next)
	if err != nil {
		return err
	}
	// The caller can continue preparing another candidate (notably after a
	// timeout-control commit). Publish a detached copy of the committed bytes.
	var stored Room
	if err = json.Unmarshal(snapshot, &stored); err != nil {
		return err
	}
	record, err := json.Marshal(event)
	if err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	err = updateRoomSnapshot(tx, next, snapshot)
	if err == nil {
		err = archiveGame(tx, next)
	}
	if err == nil {
		_, err = tx.Exec("INSERT INTO actions VALUES(?,?,?,?,?,?)", next.ID, next.Seats[actor].ID, fmt.Sprintf("bot-%d", next.Version), next.Version, record, now.Unix())
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		return err
	}
	s.rooms[next.ID] = &stored
	s.broadcast()
	return nil
}
