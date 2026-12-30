package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"golang.org/x/crypto/bcrypt"
	"io/fs"
	"log"
	_ "modernc.org/sqlite"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

type Config struct {
	StudioURL, StudioToken, StudioOriginals      string
	StudioActions, StudioCatalog, StudioDispatch string
	// Enabled by the production entrypoint; embedders may retain the pre-barrier protocol.
	ClientLoading  bool
	RequireLibrary bool
	TrustedProxies string

	Modules                                             []gameapi.Module
	DataDir, InviteCode, Origin                         string
	AssetsBaseURL                                       string
	SecureCookie                                        bool
	AdminUsername, AdminPassword, AdminExistingUsername string
	OSSEndpoint, OSSBucket                              string
	OSSAccessKeyID, OSSAccessKeySecret                  string
	WishImageBaseURL, WishImagePrefix                   string
	WishAgentToken                                      string
	Version                                             string
}
type User struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type Seat struct {
	User
	Bot             bool `json:"bot,omitempty"`
	AutoPlay        bool `json:"autoPlay,omitempty"`
	TimeoutAutoPlay bool `json:"timeoutAutoPlay,omitempty"`
	Ready           bool `json:"ready"`
	Left            bool `json:"left"`
}
type Room struct {
	PlayerStorage       *playerStorage `json:"playerStorage,omitempty"`
	playerWrites        []pendingPlayerWrite
	SupportsCheckpoint  bool                 `json:"supportsCheckpoint,omitempty"`
	Checkpoint          *SavedCheckpoint     `json:"checkpoint,omitempty"`
	SupportsSave        bool                 `json:"supportsSave,omitempty"`
	SavedAt             int64                `json:"savedAt,omitempty"`
	SaveClock           int64                `json:"saveClock,omitempty"`
	SaveVotes           []string             `json:"saveVotes,omitempty"`
	ResumeJoined        []string             `json:"resumeJoined,omitempty"`
	RatingPolicy        gameapi.RatingPolicy `json:"ratingPolicy,omitempty"`
	RatingStarted       bool                 `json:"ratingStarted,omitempty"`
	RatingUnratedReason string               `json:"ratingUnratedReason,omitempty"`
	Loading             *ClientLoadBarrier   `json:"loading,omitempty"`
	ClockOffsetMS       int64                `json:"clockOffsetMs,omitempty"`
	OfflineAtMS         int64                `json:"offlineAtMs,omitempty"`
	LoadCompletedToken  string               `json:"loadCompletedToken,omitempty"`

	Options                json.RawMessage                `json:"options,omitempty"`
	Module                 *gameapi.Match                 `json:"module,omitempty"`
	CatanRiversWorldMap    *game.CatanRiversWorldMap      `json:"catanRiversWorldMap,omitempty"`
	CatanEvents            string                         `json:"catanEvents,omitempty"`
	CatanFishing           bool                           `json:"catanFishing,omitempty"`
	CatanFishingLakes      bool                           `json:"catanFishingLakes,omitempty"`
	CatanTwoRules          string                         `json:"catanTwoRules,omitempty"`
	CatanTwoScenario       string                         `json:"catanTwoScenario,omitempty"`
	CatanScenario          string                         `json:"catanScenario,omitempty"`
	CatanFriendlyRobber    *game.CatanFriendlyRobberSetup `json:"catanFriendlyRobber,omitempty"`
	CatanHarbors           *game.CatanHarborsSetup        `json:"catanHarbors,omitempty"`
	CatanCitiesKnights     *game.CatanCitiesKnightsSetup  `json:"catanCitiesKnights,omitempty"`
	CatanBaseConfiguration *game.CatanBaseConfiguration   `json:"catanBaseConfiguration,omitempty"`
	CatanSeafarers         *game.CatanSeafarersSetup      `json:"catanSeafarers,omitempty"`
	CatanTransportSea      *game.CatanTransportSeaSetup   `json:"catanTransportSea,omitempty"`
	CatanNewWorldMap       *game.CatanNewWorldMap         `json:"catanNewWorldMap,omitempty"`
	CatanTimeLeft          int64                          `json:"catanTimeLeft,omitempty"`
	CatanDiscardPaused     bool                           `json:"catanDiscardPaused,omitempty"`
	CatanOptions           game.CatanOptions              `json:"catanOptions,omitempty"`
	SplendorOptions        game.SplendorOptions           `json:"splendorOptions,omitempty"`
	SanguoshaOptions       game.SGOptions                 `json:"sanguoshaOptions,omitempty"`
	RailMap                string                         `json:"railMap,omitempty"`
	SGTimeLeft             int64                          `json:"sgTimeLeft,omitempty"`
	Rated                  bool                           `json:"rated,omitempty"`
	CatanPendingVersion    int                            `json:"catanPendingVersion,omitempty"`
	CatanTradeVersion      int                            `json:"catanTradeVersion,omitempty"`
	MatchID                string                         `json:"matchId,omitempty"`
	Spectators             []User                         `json:"spectators,omitempty"`
	Chat                   []ChatMessage                  `json:"chat,omitempty"`
	BotAt                  int64                          `json:"botAt,omitempty"`
	SetupVersion           int                            `json:"setupVersion,omitempty"`
	TurnDeadline           int64                          `json:"turnDeadline,omitempty"`
	ID                     string                         `json:"id"`
	Name                   string                         `json:"name"`
	Kind                   string                         `json:"kind"`
	Host                   string                         `json:"host"`
	Capacity               int                            `json:"capacity"`
	Seats                  []Seat                         `json:"seats"`
	Version                int                            `json:"version"`
	Status                 string                         `json:"status"`
	CloseReason            string                         `json:"closeReason,omitempty"`
	Password               string                         `json:"password,omitempty"`
	Game                   *game.State                    `json:"game,omitempty"`
	Updated                int64                          `json:"updated"`
	LastActive             int64                          `json:"lastActive"`
	LastActiveMS           int64                          `json:"lastActiveMs,omitempty"`
}

const turnLimit = 120 * time.Second

func sanguoshaPromptLimit(kind string) time.Duration {
	switch kind {
	case "general", "heg_generals", "sg_3v3_pile", "sg_3v3_first", "sg_3v3_pick", "sg_3v3_assign", "sg_3v3_first_side", "sg_3v3_side":
		return turnLimit
	default:
		return 20 * time.Second
	}
}

func (r *Room) startTurnClock(now time.Time) {
	if r.Status == "playing" && !r.Game.CatanExplorerSetupBlocked() {
		r.TurnDeadline = now.Add(turnLimit).UnixMilli()
		if r.Game != nil && r.Game.Sanguosha != nil {
			r.SGTimeLeft = turnLimit.Milliseconds()
			if q := r.Game.Sanguosha.Pending; q != nil {
				r.TurnDeadline = now.Add(sanguoshaPromptLimit(q.Kind)).UnixMilli()
			}
		}
	} else {
		r.TurnDeadline = 0
	}
}

type bucket struct {
	At    time.Time
	Count int
}
type Server struct {
	library             *gameLibrary
	workshop            *workshop
	moduleMu            sync.RWMutex
	sessionSQLReads     atomic.Int64
	authSessions        *verifiedSessions
	instance            string
	realtimeCheckpoints map[string]*realtimeCheckpoint
	inputMu             sync.Mutex
	inputWG             sync.WaitGroup
	inputQueues         map[string]*realtimeInputQueue
	inputClosing        bool
	inputBatchDelay     time.Duration
	deadlineFrames      map[string]bool
	deadlineRetries     map[string]int
	deadlineWG          sync.WaitGroup
	botContext          context.Context
	botWake             chan struct{}
	botSlots            chan struct{}
	botSearches         map[string]*moduleBotSearch
	botCursor           map[string]int
	modules             map[string]gameapi.Module
	gameKinds           []string
	gameNames           map[string]string
	newGame             func(string, int) (*game.State, error)
	cancel              context.CancelFunc
	done                chan struct{}
	mu                  sync.Mutex
	db                  *sql.DB
	cfg                 Config
	rooms               map[string]*Room
	watchers            map[chan struct{}]bool
	limits              map[string]bucket
	files               fs.FS
	hiddenGames         map[string]bool
	gameConfigs         map[string]gameBaseConfig
	presence            map[string]time.Time
	connections         map[chan struct{}]string
	connectionRequests  map[chan struct{}]*http.Request
	roomWorkMu          sync.Mutex
	roomWork            map[string]*sync.Mutex
	streamFrames        map[chan struct{}]chan streamFrameNotice
	streamNetworks      map[chan struct{}]chan struct{}
	networkSamples      map[chan struct{}]networkSample
}

func New(cfg Config, files fs.FS) (*Server, error) {
	if cfg.AssetsBaseURL != "" {
		u, err := url.Parse(cfg.AssetsBaseURL)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(cfg.AssetsBaseURL, "\r\n\"' ;") {
			return nil, errors.New("ASSETS_BASE_URL 必须是 HTTPS 素材目录地址")
		}
		cfg.AssetsBaseURL = strings.TrimRight(cfg.AssetsBaseURL, "/")
	}
	cfg.Version = strings.TrimSpace(cfg.Version)
	if cfg.Version == "" || len(cfg.Version) > 64 {
		cfg.Version = "dev"
	}
	for _, c := range cfg.Version {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '-' || c == '_' || c == '+') {
			cfg.Version = "dev"
			break
		}
	}
	if err := normalizeWishConfig(&cfg); err != nil {
		return nil, err
	}
	if cfg.Origin != "" {
		u, e := url.Parse(cfg.Origin)
		if e != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.Path != "" {
			return nil, errors.New("PUBLIC_ORIGIN 必须为完整源地址，例如 https://board.example.com，不带末尾斜杠")
		}
	}
	if err := os.MkdirAll(cfg.DataDir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(cfg.DataDir, "wire-board.db")
	authSessions := newVerifiedSessions()
	db := sql.OpenDB(newSessionConnector(path, authSessions))
	db.SetMaxOpenConns(1)
	_, e := db.Exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE NOT NULL,password TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,snapshot BLOB NOT NULL); CREATE TABLE IF NOT EXISTS match_history(id TEXT PRIMARY KEY,ended INTEGER NOT NULL,snapshot BLOB NOT NULL); CREATE TABLE IF NOT EXISTS match_members(match_id TEXT,user_id TEXT,PRIMARY KEY(match_id,user_id)); CREATE INDEX IF NOT EXISTS match_members_user ON match_members(user_id); CREATE TABLE IF NOT EXISTS friendships(a TEXT,b TEXT,requester TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(a,b)); CREATE TABLE IF NOT EXISTS rating_ledger(match_id TEXT NOT NULL,user_id TEXT NOT NULL,delta INTEGER NOT NULL,rank INTEGER NOT NULL,PRIMARY KEY(match_id,user_id)); CREATE INDEX IF NOT EXISTS rating_user ON rating_ledger(user_id); CREATE TABLE IF NOT EXISTS actions(room_id TEXT,user_id TEXT,nonce TEXT,version INTEGER,action BLOB,created INTEGER,PRIMARY KEY(room_id,user_id,nonce)); CREATE TABLE IF NOT EXISTS wishes(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_name TEXT NOT NULL,text TEXT NOT NULL,image_url TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','in_progress','implemented','rejected')),review_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT NOT NULL DEFAULT '',reviewed_by_name TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,reviewed_at INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS wishes_status ON wishes(status,created_at); CREATE INDEX IF NOT EXISTS wishes_user ON wishes(user_id,created_at); CREATE TABLE IF NOT EXISTS wish_questions(id INTEGER PRIMARY KEY AUTOINCREMENT,wish_id TEXT NOT NULL,question TEXT NOT NULL,answer TEXT NOT NULL DEFAULT '',asked_at INTEGER NOT NULL,answered_at INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS wish_questions_wish ON wish_questions(wish_id,id);`)
	if e != nil {
		db.Close()
		return nil, e
	}
	s := &Server{instance: randomID(16), newGame: game.New, db: db, authSessions: authSessions, cfg: cfg, rooms: map[string]*Room{}, watchers: map[chan struct{}]bool{}, limits: map[string]bucket{}, files: files, hiddenGames: map[string]bool{}, presence: map[string]time.Time{}, connections: map[chan struct{}]string{}}
	if e = s.initInvites(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.initWishEditing(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.initModules(); e != nil {
		db.Close()
		return nil, e
	}
	s.cfg.Modules = slices.Clone(cfg.Modules)
	if e = s.initStudio(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.initAdmin(); e != nil {
		db.Close()
		return nil, e
	}
	if e = s.initControllerProfiles(); e != nil {
		db.Close()
		return nil, e
	}
	rows, e := db.Query("SELECT snapshot FROM rooms")
	if e != nil {
		db.Close()
		return nil, e
	}
	defer rows.Close()
	var migrated []*Room
	for rows.Next() {
		var b []byte
		if e = rows.Scan(&b); e != nil {
			db.Close()
			return nil, e
		}
		var r Room
		if e = json.Unmarshal(b, &r); e != nil {
			db.Close()
			return nil, e
		}
		// Retired rooms remain byte-for-byte in SQLite for historical audit,
		// but are never admitted to the live room map or resumed by timers.
		legacyDota := r.Kind == "dota" && r.Module == nil && (r.Game != nil || len(r.Options) == 0)
		if legacyDota || r.Kind == "stoneage" || r.Kind == "spf2t" || r.Kind == "escape" {
			continue
		}
		moved, bindErr := s.restoreOriginalRoom(&r)
		if bindErr != nil {
			db.Close()
			return nil, bindErr
		}
		moduleMigrated, loadingErr := s.restoreClientLoading(&r)
		moduleMigrated = moduleMigrated || moved
		if loadingErr != nil {
			db.Close()
			return nil, loadingErr
		}
		if _, ok := s.modules[r.Kind]; r.Module != nil || len(r.Options) > 0 {
			if !ok {
				db.Close()
				return nil, fmt.Errorf("missing game module for saved room: %s", r.Kind)
			}
			if r.Module != nil {
				if e = s.modules[r.Kind].ValidateMatch(*r.Module, len(r.Seats)); e != nil {
					db.Close()
					return nil, e
				}
				module := s.modules[r.Kind]
				if r.Status == "playing" && module.Restore != nil {
					match, err := module.Restore(moduleContext(&r, -1, r.Version, time.Now()), *r.Module)
					if err == nil {
						err = module.ValidateMatch(match, len(r.Seats))
					}
					if err != nil {
						db.Close()
						return nil, err
					}
					if !reflect.DeepEqual(match, *r.Module) {
						votes := slices.Clone(r.SaveVotes)
						if err = s.setModule(&r, match); err != nil {
							db.Close()
							return nil, err
						}
						if module.SaveControl != nil && match.Paused {
							r.SaveVotes = votes
						}
						r.Version++
						moduleMigrated = true
					}
				}
			}
		}
		realtimeMigrated, err := s.migrateRealtimeControl(&r)
		if err != nil {
			db.Close()
			return nil, err
		}
		if r.Status == "waiting" && s.modules[r.Kind].MaxPlayers == 1 && len(r.Seats) == 1 && !r.Seats[0].Ready {
			r.Seats[0].Ready = true
			r.Version++
			moduleMigrated = true
		}
		if realtimeMigrated {
			r.Version++
			moduleMigrated = true
		}
		s.rooms[r.ID] = &r
		s.realtimeSaved(&r)
		changed := r.Game != nil && r.Game.UpgradeRailSetup()
		if changed {
			r.SetupVersion = r.Version
		}
		changed = moduleMigrated || changed
		if r.LastActive == 0 {
			r.LastActive = r.Updated
			if r.LastActive == 0 {
				r.recordPlayerActivity(time.Now())
			}
			changed = true
		}
		changed = r.resumeSanguoshaResponses(time.Now()) || changed
		if r.Status == "playing" && r.Loading == nil && r.Module == nil && r.TurnDeadline == 0 {
			r.startTurnClock(time.Now())
			changed = true
		}
		if changed || (r.Game != nil && (r.Status == "finished" || r.Status == "closed")) {
			migrated = append(migrated, &r)
		}
	}
	if e = rows.Err(); e != nil {
		db.Close()
		return nil, e
	}
	rows.Close()
	for _, r := range migrated {
		if e = s.save(r); e != nil {
			db.Close()
			return nil, e
		}
	}
	if e = s.initLibrary(); e != nil {
		db.Close()
		return nil, e
	}
	s.expireIdleRooms(time.Now())
	ctx, cancel := context.WithCancel(context.Background())
	if err := s.initializeOfflineRooms(time.Now()); err != nil {
		cancel()
		db.Close()
		return nil, err
	}
	s.cancel, s.done = cancel, make(chan struct{})
	s.botContext, s.botWake, s.botSlots = ctx, make(chan struct{}, 1), make(chan struct{}, 4)
	s.botSearches, s.botCursor = make(map[string]*moduleBotSearch), make(map[string]int)
	go s.runTimers(ctx)
	return s, nil
}
func (s *Server) Close() error {
	s.inputMu.Lock()
	s.inputClosing = true
	s.inputMu.Unlock()
	s.cancel()
	<-s.done
	s.inputWG.Wait()
	s.deadlineWG.Wait()
	s.mu.Lock()
	s.pauseOfflineRooms(time.Now(), true)
	err := s.flushRealtimeCheckpoints(time.Now())
	s.mu.Unlock()
	if err != nil {
		log.Printf("save realtime checkpoints on shutdown: %v", err)
	}
	s.workshop.previewMu.Lock()
	for code := range s.workshop.tests {
		s.workshop.endTest(code)
	}
	for _, preview := range s.workshop.previews {
		preview.runtime.Close()
	}
	s.workshop.previewMu.Unlock()
	for _, slot := range s.workshop.slots {
		slot.Close()
	}
	return errors.Join(err, s.db.Close())
}

func (s *Server) runTimers(ctx context.Context) {
	defer close(s.done)
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	// System deadlines include short animation nodes in turn-based modules.
	// Player timeouts, idle rooms and bot pacing keep their separate slow clock.
	systemClock := time.NewTicker(50 * time.Millisecond)
	defer systemClock.Stop()
	var deadlineClock <-chan time.Time
	s.mu.Lock()
	for _, module := range s.modules {
		if module.RealtimeDeadlineFrames {
			deadlines := time.NewTicker(5 * time.Millisecond)
			defer deadlines.Stop()
			deadlineClock = deadlines.C
			break
		}
	}
	s.mu.Unlock()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.botWake:
			s.mu.Lock()
			s.collectModuleBotSearches(time.Now())
			s.mu.Unlock()
		case <-systemClock.C:
			s.mu.Lock()
			// Ticker values describe their scheduled wakeup, which may be old
			// after waiting for another callback or the host lock. Rules and
			// input leases must observe the current clock once work can run.
			now := time.Now()
			s.scheduleRealtimeFrames(ctx, now, realtimeDefaultFrames)
			s.expireModuleTimersAtCadence(now, true)
			s.mu.Unlock()
		case <-deadlineClock:
			s.mu.Lock()
			s.scheduleDeadlineFrames(ctx, time.Now())
			s.mu.Unlock()
		case <-ticker.C:
			s.mu.Lock()
			now := time.Now()
			s.pauseOfflineRooms(now, false)
			s.expireIdleRooms(now)
			s.expireModuleTimers(now)
			s.expireSetups(now)
			s.collectModuleBotSearches(now)
			s.runBots(now)
			if err := s.flushScheduledRealtimeCheckpoints(now); err != nil {
				log.Printf("save realtime checkpoints: %v", err)
			}
			s.mu.Unlock()
		}
	}
}

// Called with s.mu held. Deadlines and takeovers do not need a connected browser.
func (s *Server) expireSetups(now time.Time) {
	for _, room := range s.rooms {
		if s.modules[room.Kind].Realtime {
			continue // Takeover and all controlled inputs commit with the next frame.
		}
		if room.Status != "playing" || room.Loading != nil || room.Game == nil || room.Game.Finished || room.TurnDeadline == 0 || room.TurnDeadline > now.UnixMilli() || room.Game.CatanExplorerSetupBlocked() || room.idleExpired(now) {
			continue
		}
		s.expireToAutoplay(room, now)
	}
}
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if e := s.db.PingContext(r.Context()); e != nil {
			http.Error(w, "unhealthy", 503)
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /api/register", s.auth)
	mux.HandleFunc("POST /api/login", s.auth)
	mux.HandleFunc("POST /api/logout", s.logout)
	mux.HandleFunc("POST /api/account/password", s.changePassword)
	mux.HandleFunc("GET /api/state", s.state)
	s.studioRoutes(mux)
	mux.HandleFunc("GET /api/store", s.storeCatalog)
	if s.library != nil {
		mux.HandleFunc("POST /api/library/purchase", s.purchase)
	}
	mux.HandleFunc("GET /api/games/{kind}/content", s.gameContentHandler())
	mux.HandleFunc("GET /api/saves", s.savedGames)
	mux.HandleFunc("POST /api/saves/{id}/resume", s.withActivity("resume_saved_game", s.resumeSavedGame))
	mux.HandleFunc("GET /api/rooms/{id}/sync", s.moduleSyncSnapshot)
	mux.HandleFunc("GET /api/version", s.version)
	mux.HandleFunc("GET /desktop/stable/{platform}/latest.json", s.desktopReleaseHandler("desktop"))
	mux.HandleFunc("GET /studio/stable/{platform}/latest.json", s.desktopReleaseHandler("studio"))
	mux.HandleFunc("GET /api/wishes", s.listWishes)
	mux.HandleFunc("POST /api/wishes", s.withActivity("wish", s.createWish))
	mux.HandleFunc("POST /api/wishes/{id}/answer", s.answerWish)
	mux.HandleFunc("GET /api/agent/wishes", s.agentWishes)
	mux.HandleFunc("POST /api/agent/wishes/{id}", s.agentWishStatus)
	mux.HandleFunc("POST /api/agent/wishes/{id}/questions", s.agentWishQuestion)
	mux.HandleFunc("GET /api/controllers", s.controllers)
	mux.HandleFunc("POST /api/controllers/{model}", s.saveController)
	mux.HandleFunc("GET /api/admin", s.adminOverview)
	mux.HandleFunc("GET /api/admin/audit", s.adminAudit)
	mux.HandleFunc("GET /api/admin/invites", s.adminInvites)
	mux.HandleFunc("POST /api/admin/invites", s.adminInvites)
	mux.HandleFunc("POST /api/admin/invites/{id}", s.adminManageInvite)
	mux.HandleFunc("GET /api/admin/users/{id}/activity", s.adminUserActivity)
	mux.HandleFunc("GET /api/admin/rooms/history", s.adminRoomHistory)
	mux.HandleFunc("POST /api/admin/games/{kind}", s.adminGame)
	mux.HandleFunc("POST /api/admin/games/{kind}/config", s.adminGameConfig)
	mux.HandleFunc("POST /api/admin/games/order", s.adminGameOrder)
	mux.HandleFunc("POST /api/admin/users/{id}", s.adminManageUser)
	mux.HandleFunc("POST /api/admin/rooms/{id}/close", s.adminCloseRoom)
	mux.HandleFunc("POST /api/admin/rooms/{id}/watch", s.adminWatch)
	mux.HandleFunc("POST /api/admin/wishes/{id}", s.adminWish)
	mux.HandleFunc("GET /api/players", s.players)
	mux.HandleFunc("GET /api/players/{id}", s.profile)
	mux.HandleFunc("GET /api/friends", s.friends)
	mux.HandleFunc("GET /api/leaderboard", s.leaderboard)
	mux.HandleFunc("POST /api/players/{id}/friend", s.withActivity("friend", s.friendship))
	mux.HandleFunc("GET /api/catalog", func(w http.ResponseWriter, r *http.Request) {
		catalog, ok := game.RailCatalog(r.URL.Query().Get("map"))
		if !ok {
			fail(w, 400, "未知铁路地图")
			return
		}
		respond(w, 200, catalog)
	})
	mux.HandleFunc("POST /api/rooms", s.withActivity("create_room", s.create))
	mux.HandleFunc("POST /api/rooms/{id}", s.withActivity("room", s.command))
	mux.HandleFunc("POST /api/rooms/{id}/chat", s.chat)
	mux.HandleFunc("POST /api/rooms/{id}/watch", s.withActivity("watch", s.watch))
	mux.HandleFunc("GET /api/ws", s.socket)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { fail(w, 404, "接口不存在") })
	mux.Handle("/", staticFiles(s.files))
	codeSource := ""
	if delivery, err := readDeliveredAssets(s.files); err == nil && delivery != nil {
		parsed, _ := url.Parse(delivery.AssetBase)
		codeSource = " " + parsed.Scheme + "://" + parsed.Host
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		assetSource := ""
		if s.cfg.AssetsBaseURL != "" {
			u, _ := url.Parse(s.cfg.AssetsBaseURL)
			assetSource = " " + u.Scheme + "://" + u.Host
		}
		if assetSource != codeSource {
			assetSource += codeSource
		}
		wishSource := ""
		if ossConfigured(s.cfg) {
			u, _ := url.Parse(s.cfg.WishImageBaseURL)
			wishSource = " " + u.Scheme + "://" + u.Host
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'"+codeSource+"; style-src 'self' 'unsafe-inline'"+codeSource+"; img-src 'self' data:"+assetSource+wishSource+"; connect-src 'self'"+assetSource+"; font-src 'self'"+codeSource+"; media-src 'self' data:"+assetSource+"; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/" || r.URL.Path == "/index.html" {
			w.Header().Set("Cache-Control", "no-store")
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			if !s.originOK(r) {
				fail(w, 403, "请求来源不匹配")
				return
			}
			limit := int64(32768)
			if r.Method == "POST" && (r.URL.Path == "/api/studio/check" || strings.HasPrefix(r.URL.Path, "/api/studio/submit/") || strings.HasPrefix(r.URL.Path, "/api/studio/queue/")) {
				limit = studioUploadLimit
			}
			if r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/api/studio/ci/result/") {
				limit = studioUploadLimit * 2
			}
			if r.Method == "POST" && r.URL.Path == "/api/wishes" {
				limit = wishBodyLimit
			}
			if r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/api/admin/wishes/") {
				// 10000 Unicode code points can exceed the default 32 KiB JSON body.
				limit = 128 << 10
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		mux.ServeHTTP(w, r)
	})
}
func (s *Server) originOK(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	if s.cfg.Origin != "" {
		return o == s.cfg.Origin
	}
	u, e := url.Parse(o)
	return e == nil && u.Host == r.Host && (u.Scheme == "http" || u.Scheme == "https")
}
func randomID(n int) string {
	b := make([]byte, n)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func digest(t string) string { b := sha256.Sum256([]byte(t)); return hex.EncodeToString(b[:]) }
func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) {
	respond(w, status, map[string]string{"error": msg})
}
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if e := d.Decode(v); e != nil {
		fail(w, 400, "请求格式不正确")
		return false
	}
	return true
}
func (s *Server) user(r *http.Request) (User, error) {
	c, err := r.Cookie("wb_session")
	if err != nil {
		return User{}, err
	}
	return s.verifiedSession(c.Value)
}
func (s *Server) needUser(w http.ResponseWriter, r *http.Request) (User, bool) {
	u, e := s.user(r)
	if e != nil {
		fail(w, 401, "请先登录")
		return u, false
	}
	return u, true
}
func (s *Server) auth(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	host := s.clientIP(r)
	now := time.Now()
	b := s.limits[host]
	if now.Sub(b.At) > time.Minute {
		b = bucket{At: now}
	}
	b.Count++
	s.limits[host] = b
	for k, v := range s.limits {
		if now.Sub(v.At) > 2*time.Minute {
			delete(s.limits, k)
		}
	}
	if b.Count > 20 {
		fail(w, 429, "尝试过于频繁，请一分钟后重试")
		return
	}
	var req struct {
		Name     string `json:"name"`
		Password string `json:"password"`
		Invite   string `json:"invite"`
	}
	if !decode(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if utf8.RuneCountInString(req.Name) < 2 || utf8.RuneCountInString(req.Name) > 20 || len(req.Password) < 8 || len(req.Password) > 72 {
		fail(w, 400, "昵称需 2–20 字，密码需 8–72 字节")
		return
	}
	if !validName(req.Name) {
		fail(w, 400, "昵称只允许文字、数字、下划线与短横线")
		return
	}
	var u User
	var hash string
	var inviteID string
	if r.URL.Path == "/api/register" {
		if err := s.db.QueryRow("SELECT id FROM invite_codes WHERE code=? AND enabled=1", req.Invite).Scan(&inviteID); err != nil {
			fail(w, 403, "邀请码不正确")
			return
		}
		h, e := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		if e != nil {
			fail(w, 500, "无法创建账号")
			return
		}
		u = User{randomID(12), req.Name}
		hash = string(h)
	} else {
		e := s.db.QueryRow("SELECT u.id,u.name,u.password FROM users u LEFT JOIN user_controls c ON c.user_id=u.id WHERE u.name=? AND COALESCE(c.disabled,0)=0", req.Name).Scan(&u.ID, &u.Name, &hash)
		if e != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)) != nil {
			fail(w, 401, "昵称或密码不正确")
			return
		}
	}
	token := randomID(32)
	expiry := time.Now().Add(30 * 24 * time.Hour)
	tx, err := s.db.Begin()
	if err != nil {
		fail(w, 500, "无法创建会话")
		return
	}
	defer tx.Rollback()
	if r.URL.Path == "/api/register" {
		var active bool
		if err = tx.QueryRow("SELECT enabled FROM invite_codes WHERE id=?", inviteID).Scan(&active); err != nil || !active {
			fail(w, 403, "邀请码不正确")
			return
		}
		if _, err = tx.Exec("INSERT INTO users(id,name,password) VALUES(?,?,?)", u.ID, u.Name, hash); err != nil {
			fail(w, 409, "昵称已被使用")
			return
		}
		if _, err = tx.Exec("INSERT INTO user_invites(user_id,invite_id) VALUES(?,?)", u.ID, inviteID); err != nil {
			fail(w, 500, "无法保存注册来源")
			return
		}
	}
	if _, err = tx.Exec(`INSERT INTO user_controls(user_id,created_at,last_login) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET last_login=excluded.last_login`, u.ID, now.Unix(), now.Unix()); err == nil {
		registered := ""
		if r.URL.Path == "/api/register" {
			registered = host
		}
		_, err = tx.Exec(`INSERT INTO user_access(user_id,registered_ip,last_login_ip) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET last_login_ip=excluded.last_login_ip`, u.ID, registered, host)
	}
	action := "login"
	if r.URL.Path == "/api/register" {
		action = "register"
	}
	if err == nil {
		err = activityInsert(tx, u.ID, action, "", host)
	}
	if err == nil {
		_, err = tx.Exec("INSERT INTO sessions VALUES(?,?,?)", digest(token), u.ID, expiry.Unix())
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		fail(w, 500, "无法保存登录记录")
		return
	}
	s.seen(u.ID)
	_, _ = s.db.Exec("DELETE FROM sessions WHERE expires<?", now.Unix())
	http.SetCookie(w, &http.Cookie{Name: "wb_session", Value: token, Path: "/", HttpOnly: true, Secure: s.cfg.SecureCookie, SameSite: http.SameSiteStrictMode, Expires: expiry, MaxAge: 30 * 86400})
	respond(w, 200, u)
}
func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u, err := s.user(r); err == nil {
		delete(s.presence, u.ID)
		s.recordActivity(u.ID, "logout", "", s.clientIP(r))
	}
	if c, e := r.Cookie("wb_session"); e == nil {
		_, _ = s.db.Exec("DELETE FROM sessions WHERE token=?", digest(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: "wb_session", Value: "", Path: "/", HttpOnly: true, Secure: s.cfg.SecureCookie, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	respond(w, 200, map[string]bool{"ok": true})
	s.broadcast()
}
func seatIndex(room *Room, id string) int {
	for i, p := range room.Seats {
		if p.ID == id && !p.Left {
			return i
		}
	}
	return -1
}
func (s *Server) current(id string) *Room {
	for _, r := range s.rooms {
		if r.Status == "saved" || r.Status == "restoring" && !slices.Contains(r.ResumeJoined, id) {
			continue
		}
		if seatIndex(r, id) >= 0 {
			return r
		}
	}
	return nil
}
func summary(r *Room) map[string]any {
	if len(r.Options) > 0 {
		return withCheckpointSummary(r, withChallengeSummary(r, map[string]any{"supportsSave": r.SupportsSave, "saveVotes": append([]string{}, r.SaveVotes...), "resumeJoined": append([]string{}, r.ResumeJoined...), "loading": r.loadingView(), "clockOffsetMs": r.ClockOffsetMS, "matchId": r.MatchID, "setupVersion": r.SetupVersion, "id": r.ID, "name": r.Name, "kind": r.Kind, "options": r.Options, "host": r.Host, "capacity": r.Capacity, "seats": r.Seats, "status": r.Status, "closeReason": r.CloseReason, "locked": r.Password != "", "version": r.Version, "updated": r.Updated, "spectatorCount": len(r.Spectators)}))
	}

	result := map[string]any{"loading": r.loadingView(), "clockOffsetMs": r.ClockOffsetMS, "matchId": r.MatchID, "catanRiversWorldMap": r.CatanRiversWorldMap, "id": r.ID, "name": r.Name, "kind": r.Kind, "railMap": r.RailMap, "sanguoshaOptions": r.SanguoshaOptions, "splendorOptions": r.SplendorOptions, "catanOptions": r.CatanOptions, "catanSeafarers": r.CatanSeafarers, "catanTransportSea": r.CatanTransportSea, "catanBaseConfiguration": r.CatanBaseConfiguration, "catanCitiesKnights": r.CatanCitiesKnights, "catanHarbors": r.CatanHarbors, "catanFriendlyRobber": r.CatanFriendlyRobber, "catanNewWorldMap": r.CatanNewWorldMap, "host": r.Host, "capacity": r.Capacity, "seats": r.Seats, "status": r.Status, "closeReason": r.CloseReason, "locked": r.Password != "", "version": r.Version, "updated": r.Updated, "spectatorCount": len(r.Spectators)}
	if r.CatanFishing {
		result["catanFishing"] = true
		if publicCatanExplorerScenario(r.CatanScenario) {
			result["catanFishingLakes"] = r.CatanFishingLakes
		}
	}
	if r.CatanEvents != "" {
		result["catanEvents"] = r.CatanEvents
	}
	if r.CatanScenario != "" {
		result["catanScenario"] = r.CatanScenario
	}
	if r.CatanTwoRules != "" {
		result["catanTwoRules"] = r.CatanTwoRules
		if r.CatanTwoScenario != "" {
			result["catanTwoScenario"] = r.CatanTwoScenario
		}
	}
	if r.Capacity > 4 && (r.publicCatanBaseAvailable() || (r.CatanBaseConfiguration != nil && r.Status == "waiting" && r.CatanSeafarers == nil && r.CatanNewWorldMap == nil)) {
		result["catanBaseLayouts"] = game.CatanBaseLayouts(max(3, r.Capacity))
	}
	if (r.CatanFriendlyRobber != nil || r.publicCatanFriendlyAvailable()) && r.Status == "waiting" {
		reason := ""
		if err := r.validateCatanFriendlyRobber(max(3, r.Capacity)); err != nil {
			reason = err.Error()
		}
		result["catanFriendlyRobberAvailability"] = map[string]any{"allowed": reason == "", "reason": reason, "minPlayers": r.catanFriendlyMinimumPlayers()}
	}
	if r.CatanSeafarers != nil && r.Status == "waiting" {
		choices := game.CatanSeafarersScenarios(max(3, r.Capacity))
		if r.twoCatanSeafarers() {
			choices = slices.DeleteFunc(game.CatanSeafarersScenarios(4), func(info game.CatanSeafarersScenario) bool { return !game.CatanTwoSeafarersScenario(info.ID) })
		}
		if publicCatanSeaScenario(r.CatanScenario) {
			choices = slices.DeleteFunc(choices, func(info game.CatanSeafarersScenario) bool {
				return !publicCatanSeaScenario(info.ID)
			})
		}
		if r.CatanFishing {
			choices = slices.DeleteFunc(choices, func(info game.CatanSeafarersScenario) bool {
				return !publicCatanFishingSea(info.ID) || (r.Capacity > 4 && !publicCatanFishingSeaExtended(info.ID))
			})
			for i := range choices {
				if choices[i].ID == "desert" || choices[i].ID == "tribe" {
					choices[i].Layouts = []string{"fixed"}
				}
			}
		}
		if r.CatanCitiesKnights != nil {
			choices = slices.DeleteFunc(choices, func(info game.CatanSeafarersScenario) bool {
				return !game.CatanCitiesKnightsSeafarersSupported(info.ID)
			})
			for i := range choices {
				choices[i].VictoryPoints += 2
			}
		}
		if r.CatanHarbors != nil && r.CatanHarbors.Enabled {
			for i := range choices {
				choices[i].VictoryPoints++
			}
		}
		if r.friendlyRobberEnabled() {
			choices = slices.DeleteFunc(choices, func(info game.CatanSeafarersScenario) bool {
				return !game.CatanFriendlySeafarersSupported(max(3, r.Capacity), info.ID)
			})
		}
		result["catanSeafarersChoices"] = choices
	}
	return withChallengeSummary(r, result)
}

// Independent and legacy room views expose the same frozen challenge metadata.
func withChallengeSummary(r *Room, result map[string]any) map[string]any {
	if r.RatingPolicy != "" {
		result["ratingPolicy"], result["ratingStarted"], result["ratingEligible"] = r.RatingPolicy, r.RatingStarted, r.Rated
	}
	return result
}

// Encode a detached response under the state lock, then perform network I/O
// after releasing it. A slow HTTP reader must not stall unrelated rooms.
func (s *Server) state(w http.ResponseWriter, r *http.Request) {
	status, raw := s.statePayload(r, nil)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}
func stateError(status int, message string) (int, []byte) {
	raw, _ := json.Marshal(map[string]string{"error": message})
	return status, raw
}
func (s *Server) statePayload(r *http.Request, cursor *streamConnectionCursor) (int, []byte) {
	if err := s.resumeOfflinePlayer(r); err != nil {
		return stateError(503, "无法恢复离线对局，请重试")
	}
	s.mu.Lock()
	locked := true
	defer func() {
		if locked {
			s.mu.Unlock()
		}
	}()
	u, err := s.user(r)
	if err != nil {
		return stateError(401, "请先登录")
	}
	s.seen(u.ID)
	rooms := []any{}
	for _, room := range s.rooms {
		if !s.hiddenGames[room.Kind] && (room.Status == "waiting" || room.Status == "playing") && (room.SavedAt == 0 || seatIndex(room, u.ID) >= 0) {
			rooms = append(rooms, summary(room))
		}
	}
	out := map[string]any{"serverInstance": s.instance, "user": map[string]any{"id": u.ID, "name": u.Name, "role": s.role(u.ID), "passwordChangeAllowed": s.passwordChangeAllowed(u)}, "availableGames": s.availableGames(), "rooms": rooms, "serverNow": time.Now().UnixMilli(), "assetsBaseURL": s.cfg.AssetsBaseURL, "version": s.cfg.Version, "railMaps": game.RailMapList()}
	if s.library != nil {
		out["library"] = s.ownedGames(u.ID)
	}
	out["modules"] = s.cfg.Modules
	if items := s.studioCatalog(); len(items) > 0 {
		out["studioGames"] = items
	}
	out["gameConfigs"] = s.gameConfigs
	out["saves"] = s.savedGamesFor(u.ID)
	out["network"] = s.networkFor(u.ID)
	room := s.current(u.ID)
	if room == nil {
		room = s.watching(u.ID)
	}
	var projectionRoom *Room
	projectionSeat := -1
	if room != nil {
		v := summary(room)
		v["seats"] = s.networkSeats(room.Seats)
		v["you"] = seatIndex(room, u.ID)
		v["spectating"] = seatIndex(room, u.ID) < 0
		v["turnDeadline"] = room.TurnDeadline
		v["chat"] = room.Chat
		if room.Game != nil {
			if room.Module != nil {
				var err error
				projectionRoom, err = cloneBotRoom(room)
				if err != nil {
					return stateError(500, "无法读取游戏视图")
				}
				projectionSeat = seatIndex(room, u.ID)
			} else {
				v["game"] = room.Game.View(seatIndex(room, u.ID))
			}
			if (room.Status == "finished" || room.Status == "closed") && room.MatchID != "" {
				var raw []byte
				if err := s.db.QueryRow("SELECT snapshot FROM match_history WHERE id=?", room.MatchID).Scan(&raw); err == nil {
					var result MatchRecord
					if json.Unmarshal(raw, &result) == nil {
						v["result"] = result
					}
				}
			}
		}
		out["room"] = v
	}
	raw, err := json.Marshal(out)
	s.mu.Unlock()
	locked = false
	if err != nil {
		return stateError(500, "无法读取游戏视图")
	}
	if projectionRoom != nil {
		view, err := s.stateModuleView(projectionRoom, projectionSeat, cursor)
		if err != nil {
			return stateError(500, "无法读取游戏视图")
		}
		var envelope, roomEnvelope map[string]json.RawMessage
		if json.Unmarshal(raw, &envelope) != nil || json.Unmarshal(envelope["room"], &roomEnvelope) != nil {
			return stateError(500, "无法读取游戏视图")
		}
		roomEnvelope["game"], err = json.Marshal(view)
		if err != nil {
			return stateError(500, "无法读取游戏视图")
		}
		envelope["room"], err = json.Marshal(roomEnvelope)
		if err != nil {
			return stateError(500, "无法读取游戏视图")
		}
		raw, err = json.Marshal(envelope)
		if err != nil {
			return stateError(500, "无法读取游戏视图")
		}
	} else if cursor != nil {
		*cursor = streamConnectionCursor{}
	}
	return http.StatusOK, raw
}
func (s *Server) save(r *Room) error {
	b, e := json.Marshal(r)
	if e != nil {
		return e
	}
	tx, e := s.db.Begin()
	if e != nil {
		return e
	}
	_, e = tx.Exec("INSERT INTO rooms(id,snapshot) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot", r.ID, b)
	if e == nil {
		e = archiveGame(tx, r)
	}
	if e != nil {
		_ = tx.Rollback()
		return e
	}
	if e = tx.Commit(); e != nil {
		return e
	}
	s.realtimeSaved(r)
	return nil
}
func (s *Server) create(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	if s.current(u.ID) != nil || s.watching(u.ID) != nil {
		fail(w, 409, "请先离开当前房间")
		return
	}
	var req struct {
		Options                json.RawMessage                `json:"options"`
		CatanTransportSea      *game.CatanTransportSeaSetup   `json:"catanTransportSea"`
		CatanEvents            string                         `json:"catanEvents"`
		CatanBaseConfiguration *game.CatanBaseConfiguration   `json:"catanBaseConfiguration"`
		CatanFriendlyRobber    *game.CatanFriendlyRobberSetup `json:"catanFriendlyRobber"`
		CatanHarbors           *game.CatanHarborsSetup        `json:"catanHarbors"`
		CatanFishing           bool                           `json:"catanFishing"`
		CatanFishingLakes      bool                           `json:"catanFishingLakes"`
		CatanCitiesKnights     *game.CatanCitiesKnightsSetup  `json:"catanCitiesKnights"`
		CatanOptions           game.CatanOptions              `json:"catanOptions"`
		CatanTwoScenario       string                         `json:"catanTwoScenario"`
		CatanScenario          string                         `json:"catanScenario"`
		SplendorOptions        game.SplendorOptions           `json:"splendorOptions"`
		SanguoshaOptions       game.SGOptions                 `json:"sanguoshaOptions"`
		Name                   string                         `json:"name"`
		Kind                   string                         `json:"kind"`
		RailMap                string                         `json:"railMap"`
		Capacity               int                            `json:"capacity"`
		Password               string                         `json:"password"`
	}
	if !decode(w, r, &req) {
		return
	}
	if s.hiddenGames[req.Kind] {
		fail(w, 403, "该桌游已下架，暂时不能创建牌桌")
		return
	}
	if !s.allowLaunch(w, r, u.ID, req.Kind) {
		return
	}
	if req.CatanTwoScenario != "" && (req.Kind != "catan" || req.Capacity != 2 || req.CatanScenario != "") {
		fail(w, 400, "双人剧本需要两人卡坦牌桌")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		name := []rune(u.Name)
		req.Name = string(name[:min(len(name), 37)]) + "的房间"
	}
	if req.Name == "" || utf8.RuneCountInString(req.Name) > 40 || len(req.Password) > 72 {
		fail(w, 400, "房间名需 1–40 字，密码最多 72 字节")
		return
	}
	if module, ok := s.modules[req.Kind]; ok {
		s.createModule(w, u, module, req.Name, req.Password, req.Capacity, req.Options)
		return
	}
	maxPlayers := 4
	minPlayers := 2
	if req.Kind == "sanguosha" {
		o, err := game.NormalizeSGOptions(req.SanguoshaOptions)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		req.SanguoshaOptions = o
		minPlayers = 4
		maxPlayers = 8
		if o.Mode == "3v3" {
			minPlayers, maxPlayers = 6, 6
		}
	} else if req.Kind == "rail" {
		info, ok := game.RailMapInfo(req.RailMap)
		if !ok {
			fail(w, 400, "未知铁路地图")
			return
		}
		req.RailMap = info.ID
		minPlayers, maxPlayers = info.MinPlayers, info.MaxPlayers
	} else if req.Kind == "carcassonne" {
		maxPlayers = 5
	} else if req.Kind == "catan" {
		options, err := game.NormalizeCatanOptions(req.CatanOptions)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		req.CatanOptions = options
		if publicCatanExplorerScenario(req.CatanScenario) && !validCatanExplorerOptions(options) {
			fail(w, 400, "探索者按实际人数启用扩充，请勿混用基础五六人选项")
			return
		}
		minPlayers = 3
		if publicCatanFlexibleScenario(req.CatanScenario) {
			minPlayers, maxPlayers = 2, 6
		} else if req.CatanScenario == "attack-shores" || req.CatanScenario == "barbarian-attack" || req.CatanScenario == "caravans-tribe" || req.CatanScenario == "caravans-desert" {
			maxPlayers = 6
		}
		if req.Capacity == 2 {
			if !game.CatanTwoHelpersOptions(req.CatanTwoScenario, options) && !((publicCatanExplorerScenario(req.CatanScenario) || publicCatanCaravanSea(req.CatanScenario)) && validCatanExplorerOptions(options)) {
				fail(w, 400, "此双人剧本不支持所选扩展，助手目前可与基础版或渔夫同开")
				return
			}
			minPlayers, maxPlayers = 2, 2
		}
		if options.FiveSix {
			minPlayers, maxPlayers = 5, 6
		}
	} else if req.Kind == "splendor" {
		options, err := game.NormalizeSplendorOptions(req.SplendorOptions)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		req.SplendorOptions = options
	} else {
		fail(w, 400, "未知游戏")
		return
	}
	if req.Capacity < minPlayers || req.Capacity > maxPlayers {
		fail(w, 400, "人数不符合游戏要求")
		return
	}
	hash := ""
	if req.Password != "" {
		h, _ := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		hash = string(h)
	}
	room := &Room{CatanFishing: req.CatanFishing, ID: randomID(4), Name: req.Name, Kind: req.Kind, RailMap: req.RailMap, SanguoshaOptions: req.SanguoshaOptions, SplendorOptions: req.SplendorOptions, CatanOptions: req.CatanOptions, Host: u.ID, Capacity: req.Capacity, Seats: []Seat{{User: u}}, Version: 1, Status: "waiting", Password: hash, Updated: time.Now().Unix()}
	if room.Kind == "catan" && room.Capacity == 2 && !publicCatanFlexibleScenario(req.CatanScenario) {
		if err := room.setCatanTwoScenario(req.CatanTwoScenario); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanScenario != "" {
		if err := room.setCatanScenario(req.CatanScenario); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanTransportSea != nil {
		if err := room.setCatanTransportSea(*req.CatanTransportSea); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanCitiesKnights != nil {
		if err := room.setPublicCatanCombinationKnights(req.CatanCitiesKnights); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanFishing {
		if err := room.setCatanFishing(true); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanFishingLakes {
		if err := room.setCatanFishingLakes(true); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanBaseConfiguration != nil {
		if !room.publicCatanBaseAvailable() {
			fail(w, 400, "基础布局选择需要基础卡坦岛地图")
			return
		}
		if err := room.setCatanBaseConfiguration(*req.CatanBaseConfiguration); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanHarbors != nil {
		if !room.publicCatanHarborsAvailable() {
			fail(w, 400, "此地图或人数尚未接通港口霸主")
			return
		}
		if err := room.setCatanHarbors(*req.CatanHarbors); err != nil {
			fail(w, 400, err.Error())
			return
		}
		if err := room.validateCatanScenario(); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if req.CatanFriendlyRobber != nil {
		if !room.publicCatanFriendlyAvailable() {
			fail(w, 400, "此地图或人数尚未接通友善强盗")
			return
		}
		if err := room.setCatanFriendlyRobber(*req.CatanFriendlyRobber); err != nil {
			fail(w, 400, err.Error())
			return
		}
		if err := room.validateCatanScenario(); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	room.CatanEvents = req.CatanEvents
	if err := room.validateCatanEvents(); err != nil {
		fail(w, 400, err.Error())
		return
	}
	room.recordPlayerActivity(time.Now())
	if e := s.save(room); e != nil {
		fail(w, 500, "无法保存房间")
		return
	}
	s.rooms[room.ID] = room
	s.broadcast()
	respond(w, 201, summary(room))
}
func (s *Server) command(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	locked := true
	defer func() {
		if locked {
			s.mu.Unlock()
		}
	}()
	at := time.Now()
	if room := s.rooms[r.PathValue("id")]; room != nil {
		if err := s.expireIdleRoom(room, at); err != nil {
			log.Printf("close inactive room %s: %v", room.ID, err)
			fail(w, 500, "保存失败，操作未生效，请重试")
			return
		}
		if !s.modules[room.Kind].Realtime {
			s.expireSetups(at)
		}
	}
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	room := s.rooms[r.PathValue("id")]
	if room == nil {
		fail(w, 404, "房间不存在")
		return
	}
	var req struct {
		Capacity               int                            `json:"capacity"`
		RoomPassword           *string                        `json:"roomPassword"`
		Options                json.RawMessage                `json:"options"`
		RawAction              json.RawMessage                `json:"action"`
		CatanRiversWorldMap    *game.CatanRiversWorldMap      `json:"catanRiversWorldMap"`
		CatanFriendlyRobber    *game.CatanFriendlyRobberSetup `json:"catanFriendlyRobber"`
		CatanHarbors           *game.CatanHarborsSetup        `json:"catanHarbors"`
		CatanCitiesKnights     *game.CatanCitiesKnightsSetup  `json:"catanCitiesKnights"`
		CatanNewWorldMap       *game.CatanNewWorldMap         `json:"catanNewWorldMap"`
		CatanSeafarers         *game.CatanSeafarersSetup      `json:"catanSeafarers"`
		CatanTransportSea      *game.CatanTransportSeaSetup   `json:"catanTransportSea"`
		CatanBaseConfiguration *game.CatanBaseConfiguration   `json:"catanBaseConfiguration"`
		CatanOptions           game.CatanOptions              `json:"catanOptions"`
		CatanTwoScenario       *string                        `json:"catanTwoScenario"`
		CatanScenario          *string                        `json:"catanScenario"`
		SplendorOptions        game.SplendorOptions           `json:"splendorOptions"`
		SanguoshaOptions       game.SGOptions                 `json:"sanguoshaOptions"`
		Type                   string                         `json:"type"`
		RailMap                string                         `json:"railMap"`
		Target                 string                         `json:"target,omitempty"`
		Password               string                         `json:"password"`
		Version                int                            `json:"version"`
		ServerInstance         string                         `json:"serverInstance"`
		Nonce                  string                         `json:"nonce"`
		LoadToken              string                         `json:"loadToken"`
		LoadBuild              string                         `json:"loadBuild"`
		LoadClient             string                         `json:"loadClient"`
		Action                 game.Action                    `json:"-"`
		Enabled                *bool                          `json:"enabled,omitempty"`
	}
	if !decode(w, r, &req) {
		return
	}
	if _, independent := s.modules[room.Kind]; !independent && len(req.RawAction) > 0 {
		if err := json.Unmarshal(req.RawAction, &req.Action); err != nil {
			fail(w, 400, "无效游戏行动")
			return
		}
	}
	switch req.Type {
	case "join", "ready", "start", "rematch", "restart":
		if !s.allowLaunch(w, r, u.ID, room.Kind) {
			return
		}
	}
	if s.hiddenGames[room.Kind] && (req.Type == "join" || req.Type == "start" || req.Type == "rematch") {
		fail(w, 403, "该桌游已下架，暂时不能加入或新开局")
		return
	}
	if len(req.Nonce) < 8 || len(req.Nonce) > 100 {
		fail(w, 400, "缺少有效操作编号")
		return
	}
	if room.Loading != nil && (req.Type == "action" || req.Type == "autoplay") {
		fail(w, 400, "请等待所有玩家加载完成")
		return
	}
	if req.Type == "load_ready" && room.Loading == nil && room.Status == "playing" && req.LoadToken != "" && req.LoadToken == room.LoadCompletedToken && seatIndex(room, u.ID) >= 0 {
		respond(w, 200, map[string]int{"version": room.Version})
		return
	}
	if len(room.SaveVotes) != 0 && s.modules[room.Kind].SaveControl != nil && req.Type != "save" && req.Type != "save_cancel" && req.Type != "close" {
		fail(w, 400, "正在确认保存，请先同意或取消保存")
		return
	}
	if req.Type == "action" && room.Module != nil && s.modules[room.Kind].Realtime {
		// Release the host lock while the room collects concurrent inputs. The
		// batch revalidates session, seat, control, epoch/sequence and version.
		input := streamInput{ServerInstance: req.ServerInstance, Type: "input", RoomID: room.ID, Version: req.Version, Nonce: req.Nonce, Action: req.RawAction}
		locked = false
		s.mu.Unlock()
		receivedAt, _ := r.Context().Value(realtimeReceivedKey{}).(time.Time)
		reply := s.enqueueRealtimeInput(r, u.ID, input, receivedAt)
		if stream, ok := w.(*bufferedResponse); ok {
			stream.pending = reply
			return
		}
		var ack streamAck
		select {
		case ack = <-reply:
		case <-r.Context().Done():
			fail(w, 499, "连接已中断，请重新同步")
			return
		}
		if ack.Status == 200 {
			respond(w, 200, map[string]any{"version": ack.Version, "durable": ack.Durable})
		} else {
			fail(w, ack.Status, ack.Error)
		}
		return
	}
	var prior int
	if e := s.db.QueryRow("SELECT version FROM actions WHERE room_id=? AND user_id=? AND nonce=?", room.ID, u.ID, req.Nonce).Scan(&prior); e == nil {
		respond(w, 200, map[string]int{"version": prior})
		return
	}
	if room.Status == "saved" || room.Status == "restoring" && req.Type != "leave" {
		fail(w, 400, "请从存档入口确认继续游戏")
		return
	}
	parallelSetup := req.Type == "action" && req.Action.Type == "keep" && room.Status == "playing" && room.Game.Rail != nil && room.Game.Rail.Setup && room.SetupVersion > 0 && req.Version >= room.SetupVersion && req.Version <= room.Version
	parallelCatan := false
	if req.Type == "action" && room.Status == "playing" && room.Game.Catan != nil {
		g := room.Game.Catan
		parallelCatan = (req.Action.Type == "catan_discard" && room.Game.Phase == "catan_discard" && room.CatanPendingVersion > 0 && req.Version >= room.CatanPendingVersion && req.Version <= room.Version) || ((req.Action.Type == "catan_trade_accept" || req.Action.Type == "catan_trade_reject") && g.Trade != nil && req.Action.Offer == g.Trade.ID && room.CatanTradeVersion > 0 && req.Version >= room.CatanTradeVersion && req.Version <= room.Version)
	}
	parallelSG := req.Type == "action" && room.Game != nil && room.Game.Sanguosha != nil && room.Game.Sanguosha.Pending != nil && room.Game.Sanguosha.Pending.Kind == "nullification" && req.Action.Prompt == room.Game.Sanguosha.Pending.ID && req.Version <= room.Version
	// Control of one's own seat is independent of board versions. In particular,
	// a returning player must be able to cancel while the bot is taking actions.
	seatControl := req.Type == "autoplay" && req.Version >= max(1, room.SetupVersion) && req.Version <= room.Version
	// Continuous frames must not prevent a host from closing the current race
	// or an eliminated seat from leaving. The match's start revision excludes
	// delayed requests from waiting rooms or a previous race; permissions and
	// elimination are still checked by the ordinary command handlers below.
	realtimeControl := (req.Type == "close" || req.Type == "leave" || req.Type == "save" || req.Type == "save_cancel" || req.Type == "load_checkpoint" || req.Type == "restart") && room.Status == "playing" && room.Module != nil && s.modules[room.Kind].Realtime && room.SetupVersion > 0 && req.Version >= room.SetupVersion && req.Version <= room.Version
	parallelModule := false
	if room.Module != nil && req.Type == "action" && req.Version >= room.SetupVersion && req.Version < room.Version && room.Status == "playing" {
		actor := seatIndex(room, u.ID)
		if module := s.modules[room.Kind]; actor >= 0 && (!room.Seats[actor].AutoPlay || s.moduleInputReleaseAllowed(room, actor, req.Version, req.RawAction, time.Now())) && module.AcceptStale != nil {
			match := cloneModuleMatch(*room.Module)
			parallelModule = module.AcceptStale(moduleContext(room, actor, req.Version, time.Now()), match, req.RawAction)
		}
	}
	parallelLoad := (req.Type == "load_begin" || req.Type == "load_ready") && room.Loading != nil && room.Loading.Token == req.LoadToken && req.Version >= room.SetupVersion && req.Version <= room.Version
	if req.Version != room.Version && !parallelLoad && !parallelModule && !parallelSetup && !parallelCatan && !parallelSG && !seatControl && !realtimeControl {
		fail(w, 409, "局面已更新，请根据最新画面重试")
		return
	}
	b, _ := json.Marshal(room)
	var next Room
	_ = json.Unmarshal(b, &next)
	idx := seatIndex(&next, u.ID)
	if idx < 0 && req.Type != "join" {
		fail(w, 400, "只有牌桌玩家可以操作游戏")
		return
	}
	now := time.Now()
	var err error
	switch req.Type {
	case "room_settings":
		if next.Host != u.ID || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前修改房间设置")
			break
		}
		err = s.configureRoomSettings(&next, req.Capacity, req.Options, req.RoomPassword)
	case "save", "save_cancel":
		err = s.voteSaveGame(&next, idx, req.Type == "save", now)
	case "load_checkpoint":
		err = s.loadCheckpoint(&next, idx, now)
	case "restart":
		err = s.restartCheckpointJourney(&next, idx, now)
	case "load_begin", "load_ready":
		err = s.clientLoadCommand(&next, idx, req.Type, req.LoadToken, req.LoadBuild, req.LoadClient, now)
	case "prepare":
		err = s.prepareModule(&next, idx, req.RawAction)
	case "options":
		module, ok := s.modules[next.Kind]
		if !ok || next.Host != u.ID || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前修改游戏设置")
			break
		}
		next.Options, err = module.Configure(next.Capacity, req.Options)
		if err == nil && (!json.Valid(next.Options) || string(next.Options) == "null") {
			err = errors.New("无效游戏设置")
		}
	case "join":
		if idx >= 0 {
			break
		}
		if s.current(u.ID) != nil || s.watching(u.ID) != nil {
			err = errors.New("请先离开当前房间")
			break
		}
		if next.Status != "waiting" || len(next.Seats) >= next.Capacity {
			err = errors.New("房间已开局或已满")
			break
		}
		if next.Password != "" && bcrypt.CompareHashAndPassword([]byte(next.Password), []byte(req.Password)) != nil {
			err = errors.New("房间密码不正确")
			break
		}
		next.Seats = append(next.Seats, Seat{User: u})
	case "leave":
		if idx < 0 {
			err = errors.New("你不在此房间")
			break
		}
		if next.Status == "restoring" {
			next.ResumeJoined = slices.DeleteFunc(next.ResumeJoined, func(id string) bool { return id == u.ID })
			next.Seats[idx].Ready = false
			if len(next.ResumeJoined) == 0 {
				next.Status = "saved"
			}
			break
		}
		if next.Status == "playing" && (next.Module == nil || !slices.Contains(next.Module.Eliminated, idx)) {
			err = errors.New("游戏进行中会保留座位；房主可以结束牌桌")
			break
		}
		if next.Game != nil {
			next.Seats[idx].Left = true
			next.Seats[idx].AutoPlay, next.Seats[idx].TimeoutAutoPlay = false, false
		} else {
			next.Seats = append(next.Seats[:idx], next.Seats[idx+1:]...)
		}
		active := 0
		for _, seat := range next.Seats {
			if !seat.Left && !seat.Bot {
				active++
				if next.Host == u.ID {
					next.Host = seat.ID
				}
			}
		}
		if active == 0 {
			if next.Status == "playing" && next.Module != nil {
				// Preserve the original roster while the remaining bots finish.
				next.Host = ""
			} else {
				next.Seats = nil
			}
		}
	case "add_bot":
		if module, ok := s.modules[next.Kind]; ok && module.BotAction == nil {
			err = errors.New("此游戏不支持电脑玩家")
			break
		}
		if idx < 0 || next.Host != u.ID || next.Status != "waiting" || len(next.Seats) >= next.Capacity {
			err = errors.New("只有房主能在未满的等待房间添加电脑玩家")
			break
		}
		name := ""
		for number := 1; name == ""; number++ {
			candidate := fmt.Sprintf("电脑 %d", number)
			used := false
			for _, seat := range next.Seats {
				used = used || seat.Name == candidate
			}
			if !used {
				name = candidate
			}
		}
		next.Seats = append(next.Seats, Seat{User: User{ID: "bot-" + randomID(12), Name: name}, Bot: true, Ready: true})
	case "remove_bot":
		target := seatIndex(&next, req.Target)
		if idx < 0 || next.Host != u.ID || next.Status != "waiting" || target < 0 || !next.Seats[target].Bot {
			err = errors.New("只有房主能在开局前移除电脑玩家")
			break
		}
		next.Seats = append(next.Seats[:target], next.Seats[target+1:]...)
	case "catan_explorer_reset":
		if next.Host != u.ID || next.Status != "playing" || next.Game == nil || next.Seats[idx].Left {
			err = errors.New("只有房主能重新布置卡住的开局")
			break
		}
		err = next.Game.ResetCatanExplorerSetup()
		if err == nil {
			next.CatanTimeLeft, next.CatanPendingVersion, next.CatanTradeVersion = 0, 0, 0
			next.CatanDiscardPaused = false
			next.startTurnClock(now)
		}
	case "catan_friendly_robber":
		if next.Host != u.ID || req.CatanFriendlyRobber == nil || ((next.CatanFriendlyRobber == nil || req.CatanFriendlyRobber.Enabled) && !next.publicCatanFriendlyAvailable()) {
			err = errors.New("只有房主能在支持的卡坦等待房间调整友善强盗")
			break
		}
		err = next.setCatanFriendlyRobber(*req.CatanFriendlyRobber)
	case "catan_harbors":
		if next.Host != u.ID || req.CatanHarbors == nil || ((next.CatanHarbors == nil || req.CatanHarbors.Enabled) && !next.publicCatanHarborsAvailable()) {
			err = errors.New("只有房主能在支持的卡坦等待房间调整港口霸主")
			break
		}
		err = next.setCatanHarbors(*req.CatanHarbors)
	case "catan_events":
		if next.Host != u.ID || req.Enabled == nil {
			err = errors.New("只有房主能在开局前切换事件牌")
			break
		}
		err = next.setCatanEvents(*req.Enabled)
	case "catan_cities_knights":
		if next.Host == u.ID && (publicCatanTransportSea(next.CatanScenario) || publicCatanSeaScenario(next.CatanScenario) || next.CatanScenario == "fishing" || publicCatanExplorerScenario(next.CatanScenario) || next.twoCatanSeafarers() || next.catanCaravanRecipe() || next.catanRiverRecipe() || next.CatanScenario == "transport" || (publicCatanTradersCombination(next.CatanScenario)) || next.catanAttackRecipe()) {
			err = next.setPublicCatanCombinationKnights(req.CatanCitiesKnights)
			break
		}
		if next.Host != u.ID || next.CatanCitiesKnights == nil || req.CatanCitiesKnights == nil {
			err = errors.New("只有房主能在已启用城市与骑士的房间调整设置")
			break
		}
		err = next.setCatanCitiesKnights(*req.CatanCitiesKnights)
	case "catan_base_configuration":
		if next.Host != u.ID || (next.CatanBaseConfiguration == nil && !next.publicCatanBaseAvailable()) || req.CatanBaseConfiguration == nil {
			err = errors.New("只有房主能在支持布局选择的等待房间调整基础地图")
			break
		}
		err = next.setCatanBaseConfiguration(*req.CatanBaseConfiguration)
	case "catan_seafarers":
		// A public scenario or an explicit internal recipe must provision this.
		if next.Host != u.ID || next.Kind != "catan" || next.Status != "waiting" || next.CatanSeafarers == nil || req.CatanSeafarers == nil {
			err = errors.New("只有房主能在航海家开局前选择剧本")
			break
		}
		err = next.setCatanSeafarers(*req.CatanSeafarers)
	case "catan_rivers_world_map", "catan_rivers_world_shuffle", "catan_rivers_world_default":
		if next.Host != u.ID || next.Kind != "catan" || next.Status != "waiting" || next.CatanScenario != "rivers-new-world" {
			err = errors.New("只有房主能在河流新世界开局前确认地图")
			break
		}
		layout := req.CatanRiversWorldMap
		n := next.Capacity
		if n == 2 {
			n = 4
		}
		if req.Type == "catan_rivers_world_shuffle" {
			layout, err = game.GenerateCatanRiversWorldMap(n)
		}
		if err == nil && req.Type != "catan_rivers_world_default" {
			err = game.ValidateCatanRiversWorldMap(n, layout)
		}
		if err == nil {
			next.CatanRiversWorldMap = layout
			if req.Type == "catan_rivers_world_default" {
				next.CatanRiversWorldMap = nil
			}
		}
	case "catan_world_map", "catan_world_map_shuffle":
		// A public New World selection or internal combination provisions the map.
		if next.Host != u.ID || next.Kind != "catan" || next.Status != "waiting" || next.CatanNewWorldMap == nil || (next.CatanCitiesKnights != nil && next.validateCatanCitiesKnightsMap() != nil) {
			err = errors.New("只有房主能在新世界开局前调整地图")
			break
		}
		layout := req.CatanNewWorldMap
		if req.Type == "catan_world_map_shuffle" {
			layout, err = next.generateCatanWorldMap()
		}
		if err == nil {
			mapPlayers := max(3, next.Capacity)
			if next.twoCatanSeafarers() {
				mapPlayers = 4
			}
			if next.CatanScenario == "caravans-new-world" {
				err = game.ValidateCatanCaravansWorldMap(next.Capacity, layout)
			} else {
				err = game.ValidateCatanNewWorldMap(mapPlayers, layout)
			}
		}
		if err == nil && next.CatanFishing {
			if next.twoCatanSeafarers() {
				_, err = game.NewCatanTwoFishingSeafarers(2, next.CatanOptions, *next.CatanSeafarers, layout)
			} else {
				_, err = game.NewCatanFishingNewWorld(max(3, next.Capacity), next.CatanOptions, layout)
			}
		}
		if err == nil && !slices.Equal(next.CatanNewWorldMap.Hexes, layout.Hexes) {
			next.CatanNewWorldMap = layout
		}
	case "catan_fishing":
		if next.Host != u.ID || req.Enabled == nil {
			err = errors.New("只有房主能在开局前选择渔夫组合")
			break
		}
		err = next.setCatanFishing(*req.Enabled)
	case "catan_fishing_lakes":
		if next.Host != u.ID || req.Enabled == nil {
			err = errors.New("只有房主能在开局前选择捕鱼湖泊")
			break
		}
		err = next.setCatanFishingLakes(*req.Enabled)
	case "catan_scenario":
		if next.Host != u.ID || req.CatanScenario == nil {
			err = errors.New("只有房主能在开局前选择卡坦剧本")
			break
		}
		err = next.setCatanScenario(*req.CatanScenario)
	case "catan_two_scenario":
		if next.Host != u.ID || next.Kind != "catan" || next.Status != "waiting" || (next.CatanTwoRules != game.CatanTwoRules && !(next.Capacity == 2 && publicCatanFlexibleScenario(next.CatanScenario))) || req.CatanTwoScenario == nil {
			err = errors.New("只有房主能在双人卡坦开局前选择剧本")
			break
		}
		err = next.setCatanTwoScenario(*req.CatanTwoScenario)
	case "catan_transport_sea":
		if next.Host != u.ID || req.CatanTransportSea == nil {
			err = errors.New("只有房主能选择运输海图布局")
			break
		}
		err = next.setCatanTransportSea(*req.CatanTransportSea)
	case "catan_options":
		if next.Host != u.ID || next.Kind != "catan" || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前选择卡坦岛扩展")
			break
		}
		options, optionErr := game.NormalizeCatanOptions(req.CatanOptions)
		err = optionErr
		if err == nil && options == next.CatanOptions {
			break
		}
		if next.CatanTwoRules != "" {
			if err == nil {
				next.CatanOptions = options
				err = next.validateCatanTwoSetup()
			}
			break
		}
		if publicCatanExplorerScenario(next.CatanScenario) || publicCatanCaravanSea(next.CatanScenario) || publicCatanFlexibleScenario(next.CatanScenario) && next.catanTradersHelpersAvailable() {
			if err == nil && !validCatanExplorerOptions(options) {
				err = errors.New("探索者按实际人数启用扩充，只能在此选择助手")
			}
			if err == nil {
				next.CatanOptions = options
				err = next.validateCatanScenario()
			}
			break
		}
		if err == nil && next.friendlyRobberEnabled() && options.FiveSix && !next.CatanOptions.FiveSix && !next.isCatanBaseRecipe() && !next.isCatanStandaloneKnightsRecipe() && next.CatanScenario != "fishing" && !publicCatanSeaScenario(next.CatanScenario) && !next.catanTradersVariantsAvailable() {
			err = errors.New("友善强盗的五六人公开组合需要基础、城市骑士、渔夫或已核验的航海地图")
		}
		if err == nil && next.CatanHarbors != nil && next.CatanHarbors.Enabled && options.FiveSix && !next.CatanOptions.FiveSix && !next.isCatanBaseRecipe() && !next.isCatanStandaloneKnightsRecipe() && next.CatanScenario != "fishing" && !publicCatanSeaScenario(next.CatanScenario) && !next.catanTradersVariantsAvailable() {
			err = errors.New("港口霸主的五六人公开组合需要基础、城市骑士、渔夫或航海地图")
		}
		if err == nil && next.CatanCitiesKnights != nil {
			if mapErr := next.validateCatanCitiesKnightsMap(); mapErr != nil {
				err = mapErr
			}
			if err == nil && options.FiveSix != next.CatanOptions.FiveSix {
				n := 4
				if options.FiveSix {
					n = 6
				}
				setup := *next.CatanCitiesKnights
				setup.Rules = ""
				setup, err = game.NormalizeCatanCitiesKnightsSetup(n, setup)
				if err == nil {
					next.CatanCitiesKnights = &setup
				}
			}
		}
		if err == nil && !options.FiveSix && len(next.Seats) > 4 {
			err = errors.New("基础版最多四人，请先移除多余座位")
		}
		if err == nil && next.CatanSeafarers != nil && options.FiveSix != next.CatanOptions.FiveSix {
			// Changing the extension also changes the official recipe. Resolve its
			n := 4
			if options.FiveSix {
				n = 6
			}
			setup := *next.CatanSeafarers
			setup.Layout = ""
			setup, err = game.NormalizeCatanSeafarersSetup(n, setup)
			if err == nil {
				next.CatanSeafarers = &setup
			}
		}
		if err == nil && next.CatanBaseConfiguration != nil && options.FiveSix != next.CatanOptions.FiveSix {
			n := 4
			if options.FiveSix {
				n = 6
			}
			setup := *next.CatanBaseConfiguration
			setup.Rules = ""
			if !options.FiveSix {
				setup.Layout = "variable"
			}
			setup, err = game.NormalizeCatanBaseConfiguration(n, setup)
			if err == nil {
				next.CatanBaseConfiguration = &setup
			}
		}
		if err == nil {
			if options.FiveSix {
				next.Capacity = max(5, next.Capacity)
			} else {
				next.Capacity = min(4, next.Capacity)
			}
			if next.CatanNewWorldMap != nil && options.FiveSix != next.CatanOptions.FiveSix {
				next.CatanNewWorldMap, err = next.generateCatanWorldMap()
			}
			next.CatanOptions = options
			if err == nil && next.friendlyRobberEnabled() {
				err = next.validateCatanFriendlyRobber(max(3, next.Capacity))
			}
		}
	case "splendor_options":
		if next.Host != u.ID || next.Kind != "splendor" || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前选择璀璨宝石扩展")
			break
		}
		next.SplendorOptions, err = game.NormalizeSplendorOptions(req.SplendorOptions)
	case "sanguosha_options":
		if next.Host != u.ID || next.Kind != "sanguosha" || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前选择三国杀规则")
			break
		}
		next.SanguoshaOptions, err = game.NormalizeSGOptions(req.SanguoshaOptions)
		if err == nil && next.SanguoshaOptions.Mode == "3v3" {
			if len(next.Seats) > 6 {
				err = errors.New("3v3 需要 6 个席位，请先将玩家人数调整至 6 人以内")
			} else {
				next.Capacity = 6
			}
		}
	case "rail_map":
		info, ok := game.RailMapInfo(req.RailMap)
		if next.Host != u.ID || next.Kind != "rail" || next.Status != "waiting" {
			err = errors.New("只有房主能在开局前选择地图")
			break
		}
		if !ok {
			err = errors.New("未知铁路地图")
			break
		}
		if len(next.Seats) > info.MaxPlayers {
			err = fmt.Errorf("%s地图最多 %d 人，请先调整座位", info.Name, info.MaxPlayers)
			break
		}
		if next.RailMap != info.ID {
			previous, _ := game.RailMapInfo(next.RailMap)
			if next.Capacity == previous.MaxPlayers {
				next.Capacity = info.MaxPlayers
			} else {
				next.Capacity = min(next.Capacity, info.MaxPlayers)
			}
			next.RailMap = info.ID
		}
	case "ready":
		if idx < 0 || next.Status != "waiting" {
			err = errors.New("无法设置准备状态")
			break
		}
		if len(req.Options) > 0 && string(req.Options) != "null" {
			module, ok := s.modules[next.Kind]
			if !ok || next.Host != u.ID {
				err = errors.New("只有房主能保存游戏设置并准备")
				break
			}
			var options json.RawMessage
			options, err = module.Configure(next.Capacity, req.Options)
			if err != nil {
				break
			}
			if !json.Valid(options) || string(options) == "null" {
				err = errors.New("无效游戏设置")
				break
			}
			if string(options) != string(next.Options) {
				next.Options = options
			}
			next.Seats[idx].Ready = true
			break
		}
		next.Seats[idx].Ready = s.modules[next.Kind].MaxPlayers == 1 || !next.Seats[idx].Ready
	case "start":
		if next.Host != u.ID || next.Status != "waiting" {
			err = errors.New("只有房主能开始游戏")
			break
		}
		next.ClockOffsetMS = 0
		next.Loading = nil
		next.LoadCompletedToken = ""
		for _, p := range next.Seats {
			if !p.Ready {
				err = errors.New("请等待所有玩家准备")
			}
		}
		if _, ok := s.modules[next.Kind]; ok {
			if err == nil {
				err = s.startModule(&next, idx, now, req.Options)
			}
			break
		}
		if err == nil {
			err = next.validateCatanScenario()
		}
		if err == nil && next.Kind == "catan" && next.friendlyRobberEnabled() {
			err = next.validateCatanFriendlyRobber(len(next.Seats))
		}
		if err == nil {
			if next.Kind == "rail" && next.RailMap != "" && next.RailMap != "usa" {
				next.Game, err = game.NewRailMap(next.RailMap, len(next.Seats))
			} else if next.Kind == "splendor" && next.SplendorOptions != (game.SplendorOptions{}) {
				next.Game, err = game.NewSplendor(len(next.Seats), next.SplendorOptions)
			} else if next.Kind == "catan" {
				constructionOptions := next.CatanOptions
				if next.catanTradersHelpersAvailable() {
					constructionOptions.Helpers, constructionOptions.AllHelpers = false, false
					constructionOptions, _ = game.NormalizeCatanOptions(constructionOptions)
				}
				if publicCatanTransportSea(next.CatanScenario) {
					scenario := "shores"
					if next.CatanScenario == "transport-desert" {
						scenario = "desert"
					}
					setup := transportSeaRoomSetup(&next)
					setup.Scenario = scenario
					next.Game, err = game.NewCatanTransportSea(len(next.Seats), setup, next.CatanCitiesKnights != nil, next.CatanFishing)
				} else if scene, ok := publicCatanAttackSeaSetup(next.CatanScenario); ok {
					if next.CatanFishing && next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanFishingAttackSeaCitiesKnights(len(next.Seats), scene)
					} else if next.CatanFishing {
						next.Game, err = game.NewCatanFishingAttackSea(len(next.Seats), scene)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanAttackSeaCitiesKnights(len(next.Seats), scene)
					} else {
						next.Game, err = game.NewCatanAttackSea(len(next.Seats), scene)
					}
				} else if scene, ok := publicCatanCaravansSeaSetup(next.CatanScenario); ok {
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingCaravansSea(len(next.Seats), scene, next.CatanNewWorldMap, next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanCaravansSeaCitiesKnights(len(next.Seats), scene, next.CatanNewWorldMap)
					} else {
						next.Game, err = game.NewCatanCaravansSea(len(next.Seats), scene, next.CatanNewWorldMap)
					}
				} else if setup, ok := publicCatanRiversSeaSetup(next.CatanScenario); ok {
					if next.CatanRiversWorldMap != nil {
						setup.Layout = "prepared"
					}
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingRiversSea(len(next.Seats), setup, next.CatanRiversWorldMap, next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanRiversSeaCitiesKnights(len(next.Seats), setup, next.CatanRiversWorldMap)
					} else {
						next.Game, err = game.NewCatanRiversSeafarers(len(next.Seats), setup, next.CatanRiversWorldMap)
					}
				} else if next.CatanTwoRules != "" || next.CatanTwoScenario != "" {
					err = next.validateCatanTwoSetup()
					if err == nil {
						if next.twoCatanSeafarers() {
							if next.CatanCitiesKnights != nil {
								next.Game, err = game.NewCatanTwoSeafarersCitiesKnights(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap, next.CatanFishing)
							} else if next.CatanFishing {
								next.Game, err = game.NewCatanTwoFishingSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap)
							} else {
								next.Game, err = game.NewCatanTwoSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap)
							}
						} else if next.CatanTwoScenario == "barbarian-attack" {
							if next.CatanFishing {
								next.Game, err = game.NewCatanFishingAttack(len(next.Seats), next.CatanCitiesKnights != nil)
							} else if next.CatanCitiesKnights != nil {
								next.Game, err = game.NewCatanTwoAttackCitiesKnights(len(next.Seats), constructionOptions)
							} else {
								next.Game, err = game.NewCatanTwoAttack(len(next.Seats), constructionOptions)
							}
						} else if next.CatanTwoScenario == "caravans" {
							if next.CatanFishing {
								next.Game, err = game.NewCatanFishingCaravans(len(next.Seats), constructionOptions, next.CatanCitiesKnights != nil)
							} else if next.CatanCitiesKnights != nil {
								next.Game, err = game.NewCatanCaravansCitiesKnights(len(next.Seats), constructionOptions)
							} else {
								next.Game, err = game.NewCatanTwoCaravans(len(next.Seats), constructionOptions)
							}
						} else if next.CatanTwoScenario == "cities-knights" {
							if next.CatanFishing {
								next.Game, err = game.NewCatanTwoFishingCitiesKnights(len(next.Seats), constructionOptions)
							} else {
								next.Game, err = game.NewCatanTwoCitiesKnights(len(next.Seats), constructionOptions)
							}
						} else if next.CatanTwoScenario == "fishing" {
							next.Game, err = game.NewCatanTwoFishing(len(next.Seats), constructionOptions)
						} else if next.CatanTwoScenario == "rivers" {
							if next.CatanFishing {
								next.Game, err = game.NewCatanFishingRivers(len(next.Seats), constructionOptions, next.CatanCitiesKnights != nil)
							} else if next.CatanCitiesKnights != nil {
								next.Game, err = game.NewCatanRiversCitiesKnights(len(next.Seats), constructionOptions)
							} else {
								next.Game, err = game.NewCatanTwoRivers(len(next.Seats), constructionOptions)
							}
						} else {
							next.Game, err = game.NewCatanTwo(len(next.Seats), constructionOptions)
						}
					}
				} else if publicCatanExplorerScenario(next.CatanScenario) && next.CatanFishing {
					next.Game, err = game.NewCatanExplorerFishing(len(next.Seats), next.CatanScenario, next.CatanCitiesKnights != nil, next.CatanFishingLakes)
				} else if publicCatanExplorerScenario(next.CatanScenario) && next.CatanCitiesKnights != nil {
					next.Game, err = game.NewCatanExplorerCitiesKnights(len(next.Seats), next.CatanScenario)
				} else if next.CatanScenario == "spices-for-catan" {
					next.Game, err = game.NewCatanExplorerSpices(len(next.Seats))
				} else if publicCatanExplorerExtended(next.CatanScenario) {
					next.Game, err = game.NewCatanExplorerMission(len(next.Seats), next.CatanScenario)
				} else if next.CatanScenario == "land-ho" {
					next.Game, err = game.NewCatanExplorerLandHo(len(next.Seats))
				} else if next.CatanScenario == "barbarian-attack" {
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingAttack(len(next.Seats), next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanAttackCitiesKnights(len(next.Seats))
					} else {
						next.Game, err = game.NewCatanAttack(len(next.Seats))
					}
				} else if next.CatanScenario == "attack-transport" {
					next.Game, err = game.NewCatanAttackTransport(len(next.Seats), next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "caravans-transport" {
					next.Game, err = game.NewCatanCaravansTransport(len(next.Seats), next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "caravans-attack" {
					next.Game, err = game.NewCatanCaravansAttack(len(next.Seats), next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "rivers-transport" {
					next.Game, err = game.NewCatanRiversTransport(len(next.Seats), next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "rivers-attack" {
					next.Game, err = game.NewCatanRiversAttack(len(next.Seats), next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "rivers-caravans" {
					next.Game, err = game.NewCatanRiversCaravans(len(next.Seats), game.CatanOptions{FiveSix: len(next.Seats) > 4}, next.CatanCitiesKnights != nil)
				} else if next.CatanScenario == "transport" {
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingTransport(len(next.Seats), next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanTransportCitiesKnights(len(next.Seats))
					} else {
						next.Game, err = game.NewCatanTransport(len(next.Seats))
					}
				} else if next.CatanScenario == "fishing" {
					if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanFishingCitiesKnights(len(next.Seats), constructionOptions)
					} else {
						next.Game, err = game.NewCatanFishing(len(next.Seats), constructionOptions)
					}
				} else if next.CatanScenario == "rivers" {
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingRivers(len(next.Seats), constructionOptions, next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanRiversCitiesKnights(len(next.Seats), constructionOptions)
					} else {
						next.Game, err = game.NewCatanRivers(len(next.Seats), constructionOptions)
					}
				} else if next.CatanScenario == "caravans" {
					if next.CatanFishing {
						next.Game, err = game.NewCatanFishingCaravans(len(next.Seats), constructionOptions, next.CatanCitiesKnights != nil)
					} else if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanCaravansCitiesKnights(len(next.Seats), constructionOptions)
					} else {
						next.Game, err = game.NewCatanCaravans(len(next.Seats), constructionOptions)
					}
				} else if next.CatanFishing {
					if next.CatanCitiesKnights != nil {
						next.Game, err = game.NewCatanFishingCitiesKnightsSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap)
					} else if next.CatanScenario == "new_world" {
						next.Game, err = game.NewCatanFishingNewWorld(len(next.Seats), constructionOptions, next.CatanNewWorldMap)
					} else {
						next.Game, err = game.NewCatanFishingSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, nil)
					}
				} else if next.CatanCitiesKnights != nil {
					err = next.validateCatanCitiesKnightsMap()
					if err == nil {
						_, err = game.NormalizeCatanCitiesKnightsSetup(len(next.Seats), *next.CatanCitiesKnights)
					}
					if err == nil && next.CatanSeafarers != nil {
						next.Game, err = game.NewCatanCitiesKnightsSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap)
					} else if err == nil {
						next.Game, err = game.NewCatanCitiesKnightsConfigured(len(next.Seats), constructionOptions, *next.CatanCitiesKnights)
					}
				} else if next.CatanBaseConfiguration != nil && (next.CatanSeafarers != nil || next.CatanNewWorldMap != nil) {
					err = errors.New("基础布局不能与航海家剧本混用")
				} else if next.CatanBaseConfiguration != nil {
					next.Game, err = game.NewCatanConfigured(len(next.Seats), constructionOptions, *next.CatanBaseConfiguration)
				} else if next.CatanSeafarers != nil {
					next.Game, err = game.NewCatanSeafarers(len(next.Seats), constructionOptions, *next.CatanSeafarers, next.CatanNewWorldMap)
				} else if next.CatanNewWorldMap != nil {
					next.Game, err = game.NewCatanNewWorldWithMap(len(next.Seats), constructionOptions, next.CatanNewWorldMap)
				} else {
					next.Game, err = game.NewCatan(len(next.Seats), constructionOptions)
				}
				if err == nil && next.CatanFriendlyRobber != nil {
					err = next.Game.ConfigureCatanFriendlyRobber(*next.CatanFriendlyRobber)
				}
				if err == nil && next.CatanHarbors != nil {
					err = next.Game.ConfigureCatanHarbors(*next.CatanHarbors)
				}
			} else if next.Kind == "sanguosha" {
				next.Game, err = game.NewSanguosha(len(next.Seats), next.SanguoshaOptions)
			} else {
				next.Game, err = s.newGame(next.Kind, len(next.Seats))
			}
			if err == nil && next.catanTradersHelpersAvailable() && next.CatanOptions.Helpers {
				err = next.Game.EnableCatanTradersHelpers(next.CatanOptions.AllHelpers)
			}
			if err == nil && next.Kind == "catan" && publicCatanExplorerScenario(next.CatanScenario) && next.CatanOptions.Helpers {
				err = next.Game.EnableCatanExplorerHelpers(next.CatanOptions.AllHelpers)
			}
			if err == nil && next.CatanEvents != "" {
				err = next.Game.EnableCatanEvents(next.CatanEvents)
			}
			if err == nil {
				next.Status = "playing"
				next.MatchID = randomID(12)
				next.Rated = true
				for _, seat := range next.Seats {
					if seat.Bot {
						next.Rated = false
					}
				}
				next.SetupVersion = next.Version + 1
				next.startTurnClock(now)
			}
		}
	case "autoplay":
		if next.Status != "playing" || next.Game == nil || next.Game.Finished || next.Seats[idx].Bot || req.Target != "" || req.Enabled == nil {
			err = errors.New("只能在对局中开启或取消自己的托管")
			break
		}
		if next.Module != nil {
			module := s.controlModule(&next)
			if slices.Contains(next.Module.Eliminated, idx) {
				err = errors.New("已出局的玩家无需托管")
				break
			}
			if module.BotAction == nil {
				err = errors.New("此游戏不支持托管")
				break
			}
			if !*req.Enabled && next.Seats[idx].AutoPlay && (module.Realtime || module.ReclaimOnCancel || (next.Module.Deadline > 0 && next.Module.Deadline <= next.gameNow(now).UnixMilli() && slices.Contains(next.Module.TimeoutActors, idx))) {
				var match gameapi.Match
				match, err = module.Reclaim(moduleContext(&next, idx, req.Version, now), *next.Module)
				if err == nil {
					err = module.ValidateMatch(match, len(next.Seats))
				}
				if err == nil {
					err = s.setModule(&next, match)
				}
				if err != nil {
					break
				}
			}
			next.Seats[idx].TimeoutAutoPlay = false
			changed := next.Seats[idx].AutoPlay != *req.Enabled
			next.Seats[idx].AutoPlay = *req.Enabled
			if changed && module.OnAutomationChange != nil {
				var match gameapi.Match
				match, err = module.OnAutomationChange(moduleContext(&next, idx, req.Version, now), *next.Module)
				if err == nil {
					err = s.setModule(&next, match)
				}
			}
			break
		}
		if g := next.Game.Sanguosha; g != nil && g.Players[idx].Dead {
			err = errors.New("已阵亡的角色无需托管")
			break
		}
		next.Seats[idx].TimeoutAutoPlay = false
		if !*req.Enabled && next.Seats[idx].AutoPlay && next.TurnDeadline <= now.UnixMilli() && slices.Contains(next.timeoutActors(), idx) {
			// Let a returning player actually act instead of being taken over
			// again on the very next timer tick. Live windows are unchanged.
			pausedSGTime := next.SGTimeLeft
			next.startTurnClock(now)
			if next.Game.Sanguosha != nil && next.Game.Sanguosha.Pending != nil {
				// Reclaiming a response gives that responder a new window,
				// without replenishing the paused turn owner's action budget.
				next.SGTimeLeft = pausedSGTime
			}
		}
		if !*req.Enabled && next.Seats[idx].AutoPlay && next.Game.Turn == idx {
			// A timed-out turn can be paused while another player responds.
			// Reclaim the exhausted owner's budget too, otherwise completing
			// that response would immediately take the owner over again.
			// Never extend the other responder's deadline or a positive budget.
			if next.Game.Sanguosha != nil && next.Game.Sanguosha.Pending != nil && next.SGTimeLeft == 0 {
				next.SGTimeLeft = turnLimit.Milliseconds()
			}
			if next.Game.Catan != nil && (next.Game.CatanPendingActor() >= 0 || next.Game.Phase == "catan_discard") && next.CatanTimeLeft == 0 {
				next.CatanTimeLeft = turnLimit.Milliseconds()
			}
		}
		if next.Seats[idx].AutoPlay != *req.Enabled {
			next.Seats[idx].AutoPlay = *req.Enabled
			message := "取消了托管，恢复手动操作"
			if *req.Enabled {
				message = "开启了托管，由电脑代为行动"
			}
			next.Game.Log = append(next.Game.Log, fmt.Sprintf("玩家 %d %s", idx+1, message))
			if len(next.Game.Log) > 80 {
				next.Game.Log = next.Game.Log[len(next.Game.Log)-80:]
			}
		}
	case "action":
		if idx < 0 || next.Status != "playing" {
			err = errors.New("无法执行游戏行动")
			break
		}
		if next.Seats[idx].AutoPlay && !s.moduleInputReleaseAllowed(&next, idx, req.Version, req.RawAction, now) {
			err = errors.New("当前由电脑托管，请先取消托管再手动操作")
			break
		}
		if next.Module != nil {
			err = s.applyModule(&next, idx, req.Version, req.RawAction, now)
		} else {
			err = next.applyGameAction(idx, req.Action, now)
		}
	case "kick_timeout":
		if s.modules[next.Kind].Realtime {
			err = errors.New("实时游戏不使用超时托管，可手动开启或取消托管")
		} else {
			err = errors.New("超时会自动开启电脑托管，玩家保留席位并可随时取消托管")
		}
	case "rematch":
		if next.Host != u.ID || (next.Status != "finished" && next.Status != "closed") {
			err = errors.New("只有房主能在结束后再开一局")
			break
		}
		next.Game = nil
		next.Module = nil
		next.PlayerStorage = nil
		next.RatingPolicy, next.RatingStarted, next.RatingUnratedReason = "", false, ""
		next.TurnDeadline = 0
		active := []Seat{}
		for _, seat := range next.Seats {
			if !seat.Left {
				active = append(active, seat)
			}
		}
		next.Seats = active
		next.Status = "waiting"
		next.CloseReason = ""
		for i := range next.Seats {
			next.Seats[i].AutoPlay = false
			next.Seats[i].TimeoutAutoPlay = false
		}
	case "close":
		if next.Host != u.ID || next.Status != "playing" {
			err = errors.New("只有房主能结束正在进行的牌桌")
			break
		}
		next.Status = "closed"
		if next.RatingPolicy == gameapi.RatingCoopCampaignV1 {
			next.CloseReason = "abandoned"
		}
		next.TurnDeadline = 0
	default:
		err = errors.New("未知房间操作")
	}
	if err == nil && next.Status == "waiting" && req.Type != "prepare" {
		err = s.reconcileSeats(room, &next)
	}
	if err == nil && room.Status == "waiting" && next.Status == "waiting" && req.Type != "ready" {
		ready := make(map[string]bool, len(room.Seats))
		for _, seat := range room.Seats {
			ready[seat.ID] = seat.Ready
		}
		for i := range next.Seats {
			if value, ok := ready[next.Seats[i].ID]; ok {
				next.Seats[i].Ready = value
			}
		}
	}
	if err == nil && req.Type == "start" {
		s.beginClientLoading(&next, now)
	}
	if err == nil && next.Loading != nil {
		if next.Status != "playing" {
			next.Loading = nil
		} else if req.Type == "leave" {
			next.releaseClientLoading(now)
		}
	}
	if err == nil && next.Status == "waiting" {
		err = next.validateCatanTwoSetup()
		if err == nil {
			err = next.validateCatanScenario()
		}
	}
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if req.Type != "save" && req.Type != "save_cancel" && next.Status == "playing" {
		next.SaveVotes = nil
	}
	next.Version++
	next.BotAt = now.Add(900 * time.Millisecond).UnixMilli()
	updated := time.Now()
	next.Updated = updated.Unix()
	if room.playerCommand(&next, req.Type, idx) {
		next.recordPlayerActivity(updated)
	}
	snapshot, _ := json.Marshal(next)
	req.Password = ""
	req.RoomPassword = nil
	action, _ := json.Marshal(req)
	tx, e := s.db.Begin()
	if e == nil {
		if len(next.Seats) == 0 {
			_, e = tx.Exec("DELETE FROM rooms WHERE id=?", next.ID)
		} else {
			e = updateRoomSnapshot(tx, &next, snapshot)
		}
		if e == nil {
			e = archiveGame(tx, room)
		}
		if e == nil {
			e = archiveGame(tx, &next)
		}
		if e == nil {
			_, e = tx.Exec("INSERT INTO actions VALUES(?,?,?,?,?,?)", next.ID, u.ID, req.Nonce, next.Version, action, time.Now().Unix())
		}
		if e == nil {
			e = tx.Commit()
		} else {
			_ = tx.Rollback()
		}
	}
	if errors.Is(e, errPlayerDataConflict) {
		fail(w, http.StatusConflict, e.Error())
		return
	}
	if e != nil {
		log.Printf("save action: %v", e)
		fail(w, 500, "保存失败，操作未生效，请重试")
		return
	}
	if len(next.Seats) == 0 {
		delete(s.rooms, next.ID)
		delete(s.realtimeCheckpoints, next.ID)
	} else {
		s.rooms[next.ID] = &next
		s.realtimeSaved(&next)
	}
	if req.Type == "action" {
		s.broadcastGameChange(&next)
	} else {
		s.broadcast()
	}
	respond(w, 200, map[string]int{"version": next.Version})
}

// Called under s.mu after committing a game change. Realtime controls and
// frames only wake participants who need the high-frequency snapshot. Lifecycle
// changes and results still refresh the lobby and all other visible history.
func (s *Server) broadcastGameChange(room *Room) {
	if room.Status != "playing" || !s.modules[room.Kind].Realtime {
		s.broadcast()
		return
	}
	s.cancelStaleBotSearches()
	for connection, userID := range s.connections {
		actor := seatIndex(room, userID)
		seated := actor >= 0 && !room.Seats[actor].Left
		if !seated && spectatorIndex(room, userID) < 0 {
			continue
		}
		if frames := s.streamFrames[connection]; frames != nil {
			select {
			case frames <- streamFrameNotice{immediate: s.modules[room.Kind].RealtimeDeadlineFrames}:
			default:
			}
			continue
		}
		select {
		case connection <- struct{}{}:
		default:
		}
	}
}

func (s *Server) broadcast() {
	s.cancelStaleBotSearches()
	for c := range s.watchers {
		select {
		case c <- struct{}{}:
		default:
		}
	}
}
func (s *Server) socket(w http.ResponseWriter, r *http.Request) {
	if !s.originOK(r) {
		fail(w, 403, "请求来源不匹配")
		return
	}
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	if r.URL.Query().Get("stream") == "1" {
		s.streamSocket(w, r, u)
		return
	}
	conn, e := websocket.Accept(w, r, &websocket.AcceptOptions{})
	if e != nil {
		return
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(r.Context())
	ch := make(chan struct{}, 1)
	s.mu.Lock()
	s.watchers[ch] = true
	s.connections[ch] = u.ID
	s.trackPlayerConnection(ch, r.WithContext(ctx))
	s.seen(u.ID)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.watchers, ch)
		delete(s.connections, ch)
		s.untrackPlayerConnection(ch, u.ID, time.Now())
		s.mu.Unlock()
	}()
	if err := s.resumeOfflinePlayer(r.WithContext(ctx)); err != nil {
		return
	}
	ch <- struct{}{}
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ch:
			if _, e := s.user(r); e != nil {
				_ = conn.Close(websocket.StatusPolicyViolation, "session expired")
				return
			}
			c, cancel := context.WithTimeout(ctx, 5*time.Second)
			e = conn.Write(c, websocket.MessageText, []byte(`{"type":"changed"}`))
			cancel()
			if e != nil {
				return
			}
		case <-ticker.C:
			if _, e := s.user(r); e != nil {
				return
			}
			c, cancel := context.WithTimeout(ctx, 5*time.Second)
			e = conn.Ping(c)
			cancel()
			if e != nil {
				return
			}
			s.mu.Lock()
			if _, err := s.user(r); err == nil {
				s.seen(u.ID)
			}
			s.mu.Unlock()
		}
	}
}
func (s *Server) String() string { return fmt.Sprintf("wire-board (%d rooms)", len(s.rooms)) }
