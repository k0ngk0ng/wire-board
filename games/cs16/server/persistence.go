package cs16

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type historyWorld struct {
	engine.State
	History json.RawMessage `json:"history"`
}

type storedMatchState struct {
	Schema        int          `json:"schema"`
	Epoch         string       `json:"epoch"`
	BaseAt        int64        `json:"baseAt"`
	ObservedAt    int64        `json:"observedAt"`
	RulesSHA256   string       `json:"rulesSHA256"`
	World         historyWorld `json:"world"`
	HistoryPacked []byte       `json:"historyPacked,omitempty"`
	HistoryBytes  int          `json:"historyBytes,omitempty"`
}

type viewStoredPlayer struct {
	Seat             int                  `json:"seat"`
	Team             string               `json:"team"`
	Character        string               `json:"character"`
	X                int                  `json:"x"`
	Y                int                  `json:"y"`
	Z                int                  `json:"z"`
	VX               int                  `json:"vx"`
	VY               int                  `json:"vy"`
	VZ               int                  `json:"vz"`
	Yaw              int                  `json:"yaw"`
	Pitch            int                  `json:"pitch"`
	Alive            bool                 `json:"alive"`
	Life             int                  `json:"life"`
	Health           int                  `json:"health"`
	Armor            int                  `json:"armor"`
	ArmorRemainder   int                  `json:"armorRemainder,omitempty"`
	Helmet           bool                 `json:"helmet"`
	Defuser          bool                 `json:"defuser"`
	Money            int                  `json:"money"`
	Weapon           string               `json:"weapon"`
	Ammo             int                  `json:"ammo"`
	Reserve          int                  `json:"reserve"`
	Inventory        []engine.WeaponState `json:"inventory"`
	Kills            int                  `json:"kills"`
	Deaths           int                  `json:"deaths"`
	Crouch           bool                 `json:"crouch"`
	Grounded         bool                 `json:"grounded"`
	WaterLevel       int                  `json:"waterLevel"`
	Stamina          int                  `json:"stamina,omitempty"`
	VelocityModifier int                  `json:"velocityModifier,omitempty"`
	DeathAt          int64                `json:"deathAt,omitempty"`
	DeathHitgroup    int                  `json:"deathHitgroup,omitempty"`
	DeathVX          int                  `json:"deathVX,omitempty"`
	DeathVY          int                  `json:"deathVY,omitempty"`
	DeathVZ          int                  `json:"deathVZ,omitempty"`
	Flashlight       bool                 `json:"flashlight,omitempty"`
	FlashlightCharge int                  `json:"flashlightCharge,omitempty"`
	NightVisionOwned bool                 `json:"nightVisionOwned,omitempty"`
	NightVision      bool                 `json:"nightVision,omitempty"`
	ReceivedSeq      int64                `json:"receivedSeq"`
	AppliedSeq       int64                `json:"appliedSeq"`
	Input            engine.Input         `json:"input"`
	Previous         engine.Input         `json:"previous"`
	NextAttack       int64                `json:"nextAttack"`
	RecoilYaw        int                  `json:"recoilYaw"`
	RecoilPitch      int                  `json:"recoilPitch"`
	FlashUntil       int64                `json:"flashUntil"`
	FlashStrength    int                  `json:"flashStrength"`
	ActionSince      int64                `json:"actionSince"`
	Action           string               `json:"action,omitempty"`
	RemX             int                  `json:"remX"`
	RemY             int                  `json:"remY"`
	RemZ             int                  `json:"remZ"`
}

type viewStoredWorld struct {
	Options     engine.Options      `json:"options"`
	Frame       int64               `json:"frame"`
	MapID       string              `json:"mapId"`
	Players     []viewStoredPlayer  `json:"players"`
	Events      []engine.Event      `json:"events"`
	EventID     int64               `json:"eventId"`
	Round       int                 `json:"round"`
	Phase       string              `json:"phase"`
	PhaseEndsAt int64               `json:"phaseEndsAt"`
	BuyEndsAt   int64               `json:"buyEndsAt"`
	TeamScores  [2]int              `json:"teamScores"`
	Bomb        engine.Bomb         `json:"bomb"`
	Hostages    []engine.Hostage    `json:"hostages"`
	Grenades    []engine.Grenade    `json:"grenades"`
	Drops       []engine.Drop       `json:"drops"`
	Brushes     []engine.BrushState `json:"brushes"`
	History     json.RawMessage     `json:"history"`
	Finished    bool                `json:"finished"`
}

type viewStoredMatchState struct {
	Schema        int             `json:"schema"`
	Epoch         string          `json:"epoch"`
	BaseAt        int64           `json:"baseAt"`
	ObservedAt    int64           `json:"observedAt"`
	RulesSHA256   string          `json:"rulesSHA256"`
	World         viewStoredWorld `json:"world"`
	HistoryPacked json.RawMessage `json:"historyPacked,omitempty"`
	HistoryBytes  int             `json:"historyBytes,omitempty"`
}

func (state *matchState) UnmarshalJSON(raw []byte) error {
	var stored storedMatchState
	if err := json.Unmarshal(raw, &stored); err != nil {
		return err
	}
	if stored.Schema == 2 {
		if len(stored.HistoryPacked) == 0 || len(stored.HistoryPacked) > maxHistoryBytes || stored.HistoryBytes <= 0 || stored.HistoryBytes > maxHistoryBytes || len(stored.World.History) != 0 && !bytes.Equal(bytes.TrimSpace(stored.World.History), []byte("null")) {
			return errors.New("历史检查点封装无效")
		}
	} else if len(stored.HistoryPacked) != 0 || stored.HistoryBytes != 0 {
		return errors.New("历史检查点版本无效")
	}
	state.Schema, state.Epoch, state.BaseAt, state.ObservedAt, state.RulesSHA256 = stored.Schema, stored.Epoch, stored.BaseAt, stored.ObservedAt, stored.RulesSHA256
	state.World = stored.World.State
	state.history = stored.World.History
	state.historyPacked, state.historyBytes = stored.HistoryPacked, stored.HistoryBytes
	return nil
}

func (state *matchState) MarshalJSON() ([]byte, error) {
	packed, size := state.historyPacked, state.historyBytes
	if state.World.History != nil || len(packed) == 0 {
		history := state.history
		var err error
		if state.World.History != nil || len(history) == 0 {
			history, err = json.Marshal(state.World.History)
			if err != nil {
				return nil, err
			}
		}
		packed, err = compressHistory(history)
		if err != nil {
			return nil, err
		}
		size = len(history)
	}
	return json.Marshal(storedMatchState{Schema: 2, Epoch: state.Epoch, BaseAt: state.BaseAt, ObservedAt: state.ObservedAt, RulesSHA256: state.RulesSHA256, World: historyWorld{State: state.World}, HistoryPacked: packed, HistoryBytes: size})
}

func decodeViewState(match gameapi.Match) (*matchState, error) {
	var stored viewStoredMatchState
	if err := json.Unmarshal(match.Data, &stored); err != nil {
		return nil, errors.New("反恐精英状态无法恢复")
	}
	packed := bytes.TrimSpace(stored.HistoryPacked)
	hasPacked := len(packed) > 0 && !bytes.Equal(packed, []byte("null")) && !bytes.Equal(packed, []byte(`""`))
	if stored.Schema == 2 {
		if !hasPacked || len(packed) < 2 || packed[0] != '"' || stored.HistoryBytes <= 0 || stored.HistoryBytes > maxHistoryBytes || len(stored.World.History) != 0 && !bytes.Equal(bytes.TrimSpace(stored.World.History), []byte("null")) {
			return nil, errors.New("反恐精英状态无法恢复")
		}
	} else if hasPacked || stored.HistoryBytes != 0 {
		return nil, errors.New("反恐精英状态无法恢复")
	}
	if !validStoredSchema(stored.Schema) || len(stored.Epoch) != 24 || stored.BaseAt <= 0 || stored.World.Frame < 0 || len(stored.World.Players) < 2 || len(stored.World.Players) > 10 {
		return nil, errors.New("反恐精英状态无法恢复")
	}
	worldMap := engine.MapByID(stored.World.MapID)
	if worldMap.ID == "" || stored.World.Options.Map != stored.World.MapID || len(stored.RulesSHA256) != 64 || stored.RulesSHA256 != rulesIdentities[stored.World.MapID] {
		return nil, errors.New("反恐精英地图版本无效")
	}
	players := make([]engine.Player, len(stored.World.Players))
	for i, src := range stored.World.Players {
		players[i] = engine.Player{
			Seat:             src.Seat,
			Team:             src.Team,
			Character:        src.Character,
			X:                src.X,
			Y:                src.Y,
			Z:                src.Z,
			VX:               src.VX,
			VY:               src.VY,
			VZ:               src.VZ,
			Yaw:              src.Yaw,
			Pitch:            src.Pitch,
			Alive:            src.Alive,
			Life:             src.Life,
			Health:           src.Health,
			Armor:            src.Armor,
			ArmorRemainder:   src.ArmorRemainder,
			Helmet:           src.Helmet,
			Defuser:          src.Defuser,
			Money:            src.Money,
			Weapon:           src.Weapon,
			Ammo:             src.Ammo,
			Reserve:          src.Reserve,
			Inventory:        src.Inventory,
			Kills:            src.Kills,
			Deaths:           src.Deaths,
			Crouch:           src.Crouch,
			Grounded:         src.Grounded,
			WaterLevel:       src.WaterLevel,
			Stamina:          src.Stamina,
			VelocityModifier: src.VelocityModifier,
			DeathAt:          src.DeathAt,
			DeathHitgroup:    src.DeathHitgroup,
			DeathVX:          src.DeathVX,
			DeathVY:          src.DeathVY,
			DeathVZ:          src.DeathVZ,
			Flashlight:       src.Flashlight,
			FlashlightCharge: src.FlashlightCharge,
			NightVisionOwned: src.NightVisionOwned,
			NightVision:      src.NightVision,
			ReceivedSeq:      src.ReceivedSeq,
			AppliedSeq:       src.AppliedSeq,
			Input:            src.Input,
			Previous:         src.Previous,
			NextAttack:       src.NextAttack,
			RecoilYaw:        src.RecoilYaw,
			RecoilPitch:      src.RecoilPitch,
			FlashUntil:       src.FlashUntil,
			FlashStrength:    src.FlashStrength,
			ActionSince:      src.ActionSince,
			Action:           src.Action,
			RemX:             src.RemX,
			RemY:             src.RemY,
			RemZ:             src.RemZ,
		}
	}
	return &matchState{
		Schema:      stored.Schema,
		Epoch:       stored.Epoch,
		BaseAt:      stored.BaseAt,
		ObservedAt:  stored.ObservedAt,
		RulesSHA256: stored.RulesSHA256,
		World: engine.State{
			Options:     stored.World.Options,
			Frame:       stored.World.Frame,
			MapID:       stored.World.MapID,
			World:       worldMap,
			Players:     players,
			Events:      stored.World.Events,
			EventID:     stored.World.EventID,
			Round:       stored.World.Round,
			Phase:       stored.World.Phase,
			PhaseEndsAt: stored.World.PhaseEndsAt,
			BuyEndsAt:   stored.World.BuyEndsAt,
			TeamScores:  stored.World.TeamScores,
			Bomb:        stored.World.Bomb,
			Hostages:    stored.World.Hostages,
			Grenades:    stored.World.Grenades,
			Drops:       stored.World.Drops,
			Brushes:     stored.World.Brushes,
			Finished:    stored.World.Finished,
		},
	}, nil
}

func hashBrushes(brushes []engine.BrushState) [32]byte {
	hasher := sha256.New()
	var buf [48]byte
	binary.LittleEndian.PutUint64(buf[0:8], uint64(len(brushes)))
	hasher.Write(buf[:8])
	for _, b := range brushes {
		binary.LittleEndian.PutUint64(buf[0:8], uint64(b.ID))
		binary.LittleEndian.PutUint64(buf[8:16], uint64(b.Health))
		binary.LittleEndian.PutUint64(buf[16:24], uint64(b.Progress))
		binary.LittleEndian.PutUint64(buf[24:32], uint64(b.OpenedAt))
		binary.LittleEndian.PutUint64(buf[32:40], uint64(b.Direction))
		flags := byte(0)
		if b.Open {
			flags |= 1
		}
		if b.Opening {
			flags |= 2
		}
		buf[40] = flags
		hasher.Write(buf[:41])
	}
	var out [32]byte
	hasher.Sum(out[:0])
	return out
}

func loadHistory(state *matchState) error {
	if state.World.History != nil {
		return nil
	}
	history := state.history
	if len(state.historyPacked) != 0 {
		var err error
		history, err = expandHistory(state.historyPacked, state.historyBytes)
		if err != nil {
			return err
		}
	}
	if len(history) == 0 {
		return nil
	}
	if err := json.Unmarshal(history, &state.World.History); err != nil {
		return errors.New("历史检查点无法恢复")
	}
	if len(state.World.History) > engine.MaxHistory {
		return errors.New("历史检查点超出窗口")
	}
	previous := int64(-1)
	for _, frame := range state.World.History {
		if frame.Frame <= previous || frame.Frame > state.World.Frame || len(frame.Players) != len(state.World.Players) {
			return errors.New("历史检查点时钟或席位无效")
		}
		previous = frame.Frame
	}
	return nil
}

func projectionHeader(epoch string, frame, eventID int64, round int, brushes []engine.BrushState, canAct, catchingUp bool, seat int) string {
	canActBit, catchingUpBit := 0, 0
	if canAct {
		canActBit = 1
	}
	if catchingUp {
		catchingUpBit = 1
	}
	return fmt.Sprintf("%s:%d:%d:%d:%x:%d:%d:%d", epoch, frame, eventID, round, hashBrushes(brushes), canActBit, catchingUpBit, seat)
}

func unchangedProjection(match gameapi.Match, seat int, cursor string) (bool, error) {
	if cursor == "" {
		return false, nil
	}
	var header struct {
		Schema      int    `json:"schema"`
		Epoch       string `json:"epoch"`
		BaseAt      int64  `json:"baseAt"`
		ObservedAt  int64  `json:"observedAt"`
		RulesSHA256 string `json:"rulesSHA256"`
		World       struct {
			Frame    int64  `json:"frame"`
			EventID  int64  `json:"eventId"`
			Round    int    `json:"round"`
			Finished bool   `json:"finished"`
			MapID    string `json:"mapId"`
			Options  struct {
				Map string `json:"map"`
			} `json:"options"`
			Players []struct {
				Alive bool `json:"alive"`
			} `json:"players"`
			Brushes []engine.BrushState `json:"brushes"`
		} `json:"world"`
	}
	if err := json.Unmarshal(match.Data, &header); err != nil {
		return false, err
	}
	if !validStoredSchema(header.Schema) || len(header.Epoch) != 24 || header.BaseAt <= 0 || header.World.Frame < 0 || len(header.World.Players) < 2 || len(header.World.Players) > 10 || header.World.Options.Map != header.World.MapID || len(header.RulesSHA256) != 64 || header.RulesSHA256 != rulesIdentities[header.World.MapID] {
		return false, errors.New("实时投影身份无效")
	}
	catchingUp := header.ObservedAt-header.BaseAt-header.World.Frame*1000/engine.FPS > 200
	canAct := seat >= 0 && seat < len(header.World.Players) && header.World.Players[seat].Alive && !header.World.Finished && !catchingUp
	expected := projectionHeader(header.Epoch, header.World.Frame, header.World.EventID, header.World.Round, header.World.Brushes, canAct, catchingUp, seat)
	return cursor == expected, nil
}

func decodeInputState(match gameapi.Match, actor int) (*matchState, error) {
	if archive, ok := readInputArchiveState(match, actor, false); ok {
		return archive.state, nil
	}
	var header struct {
		Schema      int    `json:"schema"`
		Epoch       string `json:"epoch"`
		BaseAt      int64  `json:"baseAt"`
		RulesSHA256 string `json:"rulesSHA256"`
		World       struct {
			Frame    int64  `json:"frame"`
			Finished bool   `json:"finished"`
			MapID    string `json:"mapId"`
			Options  struct {
				Map string `json:"map"`
			} `json:"options"`
			Players []struct {
				Alive       bool  `json:"alive"`
				Life        int   `json:"life"`
				ReceivedSeq int64 `json:"receivedSeq"`
			} `json:"players"`
		} `json:"world"`
	}
	if err := json.Unmarshal(match.Data, &header); err != nil {
		return nil, err
	}
	if !validStoredSchema(header.Schema) || len(header.Epoch) != 24 || header.BaseAt <= 0 || header.World.Frame < 0 || len(header.World.Players) < 2 || len(header.World.Players) > 10 || header.World.MapID != header.World.Options.Map || len(header.RulesSHA256) != 64 || header.RulesSHA256 != rulesIdentities[header.World.MapID] {
		return nil, errors.New("实时输入身份无效")
	}
	state := &matchState{Schema: header.Schema, Epoch: header.Epoch, BaseAt: header.BaseAt, RulesSHA256: header.RulesSHA256, World: engine.State{Frame: header.World.Frame, Finished: header.World.Finished, Players: make([]engine.Player, len(header.World.Players))}}
	if actor >= 0 && actor < len(header.World.Players) {
		player := header.World.Players[actor]
		state.World.Players[actor] = engine.Player{Alive: player.Alive, Life: player.Life, ReceivedSeq: player.ReceivedSeq}
	}
	return state, nil
}
