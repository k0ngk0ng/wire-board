package engine

import (
	"encoding/json"
	"errors"
	"fmt"
)

// ChuWorldMatch owns the shared match configuration and counters. Round is
// the start/bracket round at A07e; RoundIndex is the distinct A06a label index.
// Controller selection codes are 1..4 for humans and 0 for the original AI.
type ChuWorldMatch struct {
	Arena, Rule, Layout, Round, RoundPair              uint16
	RoundIndex                                         int16
	Grouping                                           uint16
	Characters, Controllers, Colors, BaseTeams         [4]uint8
	Options                                            [3]uint8
	ModeFlag, Disabled, OptionA097                     uint8
	EligibleChannels, TeamResult                       uint8
	OpeningTicks, ResultTicks, AttributeMask, Selected uint16
	WinnerCode                                         int16
	TeamTitles                                         [2]uint16
}

// ChuWorldState is the single rule world. Component views are built at each
// callback and merged immediately, rather than kept as independent worlds.
// Cells covers E600..EC00: fighter HUD = [1:513], arena rows = [256:768].
// LossesByCharacter[60:64] is also the recording end-marker storage.
// Stream owns both recording/playback bytes and the two PanRows views.
type ChuWorldState struct {
	Yomi                                              YomiState `json:",omitzero"`
	Objects                                           WorldObjects
	Clock                                             WorldClockState
	Controllers                                       [8]ControllerFrame
	RandomSeed                                        uint32
	Palette                                           ArenaPaletteState
	Camera                                            DefaultArenaCamera
	Cells                                             [768]uint16
	Buffers                                           [4]AnimationShapeBuffer
	Throws                                            ThrowContactBuffer
	Registration                                      FighterRegistrationState
	PendingSound                                      uint8
	SoundQueue                                        [4]uint8
	SlowGate                                          uint8
	SlowTicks                                         uint16
	EffectCursor                                      uint16
	DragonBankCursor                                  uint16                `json:",omitempty"`
	DragonHistory                                     Fighter4DragonHistory `json:",omitzero"`
	EffectTileCursor                                  uint8
	OccupiedLanes                                     uint8
	ComboFlags                                        uint8
	Stream                                            []byte
	Stopped                                           uint8
	HeadToHead                                        [16]uint8
	WinsByCharacter, LossesByCharacter                [64]uint8
	Difficulty                                        uint16
	ResetEnabled                                      uint8
	VideoMode, SceneMode, SceneRequest, InterruptMode uint16
	ScrollMode                                        uint8
	Vertical                                          [2]int16
	ScrollSources                                     [2]int32
	ResourceList                                      uint32
	ResourceBusy                                      uint8
	Match                                             ChuWorldMatch
	MatchComplete                                     bool
	BackdropColor                                     uint8 `json:",omitempty"`
}

type ChuWorldView struct {
	StreamBase uint32
}

type ChuWorldLibrary struct {
	Fighters            FighterSpecLibrary
	MovementSources     map[uint32]FighterMovementSpec
	Commands            CommandLibrary
	Animations          AnimationLibrary
	Attachments         ChuAttachmentLibrary
	Effects             EffectMotionLibrary
	AttachedEffects     AttachedEffectLibrary
	MatchStart          MatchStartLibrary
	Arena               ArenaRuntimeLibrary
	ArenaScenes         ArenaSceneLibrary
	ArenaResources      map[uint16]ChuSessionResource
	Fighter0Projectiles Fighter0ProjectileLibrary
	Fighter4Dragon      Fighter4DragonLibrary
}

type FighterGround struct {
	X, Y        int16
	Lift, Depth uint16
}

// Events follow callback address order. A callback records its entry header
// and saved stride; draw/HUD/start events are semantic renderer operations.
// Physical sprite caches, VDP commands and F518 DMA cursors are not rules.
type ChuWorldEvent struct {
	YomiDraw       uint16   `json:"-"`
	YomiCast       YomiCast `json:"-"`
	Kind           string
	ObjectID       uint16
	Header         MatchObjectHeader
	Stride         uint16
	ClearedBytes   uint16
	HUD            FighterBarTransfer
	Start          MatchStartEvent
	Draw           *WorldDraw    `json:",omitempty"`
	RawArenaSprite *ArenaASprite `json:",omitempty"`
	Ground         FighterGround `json:"-"`
}

// StepChuWorldObjects recovers one ready-match 3592 pass. A future slot created
// by a preceding callback executes immediately in this pass. On any failure,
// the entire caller state and event list are preserved atomically.
func StepChuWorldObjects(state ChuWorldState, view ChuWorldView, library ChuWorldLibrary) (ChuWorldState, []ChuWorldEvent, error) {
	return StepChuWorldObjectsObserved(state, view, library, nil)
}

// StepChuWorldObjectsObserved exposes only actual enqueue operations, not CPU time.
func StepChuWorldObjectsObserved(state ChuWorldState, view ChuWorldView, library ChuWorldLibrary, hook WorldSoundHook) (ChuWorldState, []ChuWorldEvent, error) {
	return StepChuWorldObjectsWithHooks(state, view, library, ChuWorldHooks{Sound: hook})
}

// StepChuWorldObjectsWithHooks observes actual producers and currently priced
// default-arena work. It does not assign zero cost to unobserved world work.
func StepChuWorldObjectsWithHooks(state ChuWorldState, view ChuWorldView, library ChuWorldLibrary, hooks ChuWorldHooks) (ChuWorldState, []ChuWorldEvent, error) {
	original := state
	if state.MatchComplete {
		return state, nil, nil
	}
	for id := range state.Objects {
		if _, err := LookupWorldObject(state.Objects, id); err != nil {
			return original, nil, err
		}
	}
	state.Objects = cloneWorldObjects(state.Objects)
	state.Stream = append([]byte(nil), state.Stream...)
	state.Throws.Records = append([]ThrowContactRecord(nil), state.Throws.Records...)
	state.Registration.Owners = append([]uint16(nil), state.Registration.Owners...)
	if hooks.Owners != nil {
		if err := hooks.Owners(&state); err != nil {
			return original, nil, err
		}
	}
	port := &worldSoundPort{owners: WorldSoundOwners{Queue: &state.SoundQueue, AudioPause: &state.Clock.AudioPause}, hook: hooks.Sound}
	var events []ChuWorldEvent
	var hudCursor uint16 // Logical per-pass transfer cursor, not a physical DMA address.
	for address := uint32(0x8000); address < 0xa000; {
		id := uint16(address)
		object, err := LookupWorldObject(state.Objects, id)
		if err != nil {
			return original, nil, err
		}
		if object.Header.Behavior == 0 {
			address += 64
			continue
		}
		stride := object.Header.Size
		if stride == 0 || stride&63 != 0 || stride > 256 || address+uint32(stride) > 0xa000 {
			return original, nil, fmt.Errorf("invalid object stride %d at %04x", stride, id)
		}
		events = append(events, ChuWorldEvent{Kind: "callback", ObjectID: id, Header: object.Header, Stride: stride})
		port.objectID = id
		more, err := stepChuWorldObjectWithSound(&state, object, view, library, &hudCursor, port, hooks.Work)
		if port.err != nil {
			return original, nil, fmt.Errorf("object %04x sound producer: %w", id, port.err)
		}
		if err != nil {
			return original, nil, fmt.Errorf("object %04x callback %x stage %d: %w", id, object.Header.Behavior, object.Header.Stage, err)
		}
		for i := range more {
			if more[i].Kind == "draw" {
				request := state.Objects[more[i].ObjectID].DrawRequest()
				more[i].Draw = &request
				if state.Yomi.Slots != 0 {
					more[i].YomiDraw = state.yomiDraw(more[i].ObjectID)
					if more[i].YomiDraw&0x1000 != 0 {
						cast := state.Yomi.Casts[(id-0x8400)/0x400]
						cast.X -= state.Camera.X
						cast.Y += int16(state.Clock.ScreenShake) - state.Camera.Y - 104
						more[i].YomiCast = cast
					}
				}
			}
		}
		events = append(events, more...)
		if state.MatchComplete {
			break
		}
		address += uint32(stride)
	}
	return state, events, nil
}

func stepChuWorldObject(state *ChuWorldState, object WorldObject, view ChuWorldView, library ChuWorldLibrary, hudCursor *uint16) ([]ChuWorldEvent, error) {
	return stepChuWorldObjectWithSound(state, object, view, library, hudCursor, nil, nil)
}

func stepChuWorldObjectWithSound(state *ChuWorldState, object WorldObject, view ChuWorldView, library ChuWorldLibrary, hudCursor *uint16, soundPort *worldSoundPort, work WorldWorkHook) ([]ChuWorldEvent, error) {
	id := object.ObjectID
	switch object.Header.Behavior {
	case 0x9ad0, 0xa01e:
		manager, err := LookupWorldObject(state.Objects, 0x8040)
		stage := uint16(20)
		if object.Header.Behavior == 0xa01e {
			stage = 32 // The original practice wait at a1c6 matches9c70 byte-for-byte.
		}
		if err != nil || id != 0x8000 || object.Header.Stage != stage || manager.Header.Behavior != 0xf2a4 {
			return nil, errors.New("main container is outside the proven ready-match wait boundary")
		}
		return nil, nil
	case 0xf2a4:
		if id != 0x8040 {
			return nil, errors.New("match manager identity is unavailable")
		}
		if object.Header.Stage < 4 {
			return stepChuWorldStartWithSound(state, object, library.MatchStart, soundPort)
		}
		return stepChuWorldMatch(state, object, soundPort)
	case 0x1edac:
		return nil, stepChuWorldCollision(state, soundPort)
	case 0x20918:
		return nil, stepChuWorldArenaWithWork(state, object, library.Arena, work)
	case 0x20ae0, 0x20cb2, 0x20e28, 0x20fb4, 0x21126, 0x212f8, 0x21412:
		return nil, stepChuWorldArenaScene(state, object, library.ArenaScenes)
	case 0x21258:
		return stepChuWorldArenaAChild(state, object)
	case 0x12668:
		return stepChuWorldFighter(state, object, view, library, hudCursor, soundPort)
	case 0x1313e:
		return stepChuWorldProjectileWithSound(state, object, library.Animations, soundPort)
	case 0x12c96, 0x134c2:
		return stepFighter0WorldProjectileWithSound(state, object, library.Fighter0Projectiles, soundPort)
	case 0x12dd4:
		return stepFighter2WorldProjectile(state, object, library.Animations, soundPort)
	case 0x147ae:
		return stepFighter8WorldProjectile(state, object, library.Animations, soundPort)
	case 0x12ee8:
		return stepFighter1WorldLinear(state, object, library.Animations, soundPort)
	case 0x1300c:
		return stepFighter1WorldWave(state, object, library.Animations, library.Arena.WaveX, soundPort)
	case 0x13bb6:
		return stepFighter4WorldDragonHead(state, object, library.Fighter4Dragon, soundPort)
	case 0x13e9a:
		return stepFighter4WorldDragonTrail(state, object)
	case 0x13fc8:
		return stepFighter4WorldBoost(state, object, library.Animations, soundPort)
	case 0x1414e, 0x143e4, 0x146ba:
		return stepFighter5WorldProjectile(state, object, library.Animations, soundPort)
	case 0x136e6:
		return stepFighter7WorldFirstChild(state, object, library.Animations, soundPort)
	case 0x1391e:
		return stepFighter7WorldSecondChild(state, object, library.Animations, soundPort)
	case 0x15094:
		return stepFighter7WorldPan(state, object)
	case 0x132de, 0x1361e:
		return stepChuWorldAttachmentWithSound(state, object, library.Attachments, soundPort)
	case 0x149ac:
		return stepChuWorldEffect(state, object, library.Effects, soundPort)
	case 0x14930, 0x14ec6:
		return stepChuWorldAttachedEffect(state, object, library.AttachedEffects)
	case 0x14882:
		return stepChuWorldShadow(state, object)
	case 0x150ca, 0x1525e, 0x15330:
		return stepChuWorldSky(state, object, library.Arena)
	case 0xff74:
		return nil, stepChuWorldTraining(state)
	case 0xfe78, 0xfeb2, 0x10088, 0x10116, 0x10172, 0x101f2, 0x10330, 0x10436, 0x104ac, 0x10522, 0x10616, 0x106e8:
		return stepChuWorldOverlay(state, object, soundPort)
	default:
		return nil, errors.New("object callback is not recovered")
	}
}

func chuWorldPresentation(id uint16, draw bool, cleared uint16) []ChuWorldEvent {
	var events []ChuWorldEvent
	if cleared != 0 {
		events = append(events, ChuWorldEvent{Kind: "clear", ObjectID: id, ClearedBytes: cleared})
	}
	if draw {
		events = append(events, ChuWorldEvent{Kind: "draw", ObjectID: id})
	}
	return events
}

func stepChuWorldOverlay(state *ChuWorldState, object WorldObject, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	s := MatchOverlayState{ObjectID: object.ObjectID, Object: object.AsMatchOverlay(), ModeFlag: state.Match.ModeFlag, SlowFlag: state.Clock.SlowFlag, SoundQueue: state.SoundQueue}
	if object.Header.Behavior == 0x101f2 {
		for i := range s.Children {
			child, err := LookupWorldObject(state.Objects, object.ObjectID+uint16(i+1)*64)
			if err != nil {
				return nil, err
			}
			s.Children[i] = child.AsMatchOverlay()
		}
	}
	next, out, err := stepMatchOverlayWithSound(s, MatchOverlayEnvironment{PauseFlags: state.Clock.PauseFlags, WinnerCode: state.Match.WinnerCode, Characters: state.Match.Characters, TeamTitles: state.Match.TeamTitles, RoundIndex: uint16(state.Match.RoundIndex), Blink: uint8(state.Clock.Frame)}, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object.MergeMatchOverlay(next.Object)
	if s.Object.Header.Behavior == 0x101f2 {
		for i, child := range next.Children {
			id := object.ObjectID + uint16(i+1)*64
			old, _ := LookupWorldObject(state.Objects, id)
			state.Objects[id] = old.MergeMatchOverlay(child)
		}
	}
	state.SoundQueue, state.Match.ModeFlag, state.Clock.SlowFlag = worldSoundQueueView(next.SoundQueue, soundPort), next.ModeFlag, next.SlowFlag
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldMatch(state *ChuWorldState, object WorldObject, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	m := &state.Match
	s := MatchLifecycleState{Manager: object.Header, PauseFlags: state.Clock.PauseFlags, PauseMask: state.Clock.PauseMask, ModeFlag: m.ModeFlag, Disabled: m.Disabled,
		EligibleChannels: m.EligibleChannels, PendingSound: state.PendingSound, SoundQueue: state.SoundQueue, OpeningTicks: m.OpeningTicks, ResultTicks: m.ResultTicks,
		WinnerCode: m.WinnerCode, Rule: m.Rule, RoundIndex: m.RoundIndex, Grouping: m.Grouping, TeamResult: m.TeamResult, OptionFF14: m.Options[0], OptionFF16: m.Options[2], OptionA097: m.OptionA097,
		Characters: m.Characters, Controllers: m.Controllers, PaletteFlags: state.Palette.Flags, PaletteStatus: state.Palette.Status, PaletteMode: state.Palette.Mode, PaletteStep: state.Palette.Step, PaletteTarget: state.Palette.Target,
		VideoMode: state.VideoMode, CurrentColors: state.Palette.Current, SecondaryColors: state.Palette.Secondary, HeadToHead: state.HeadToHead, WinsByCharacter: state.WinsByCharacter, LossesByCharacter: state.LossesByCharacter}
	for i := range s.Pressed {
		s.Pressed[i] = uint8(state.Controllers[i].Pressed)
		f, _ := LookupWorldObject(state.Objects, uint16(0x8400+i*0x400))
		s.Fighters[i] = MatchFighter{Behavior: f.Header.Behavior, Health: f.Body.Health, BaseTeam: f.Body.BaseTeam}
	}
	for i := range s.Presentation {
		p, _ := LookupWorldObject(state.Objects, uint16(0x8300+i*64))
		s.Presentation[i] = p.Header
	}
	next, out, err := stepMatchLifecycleWithSound(s, soundPort)
	if err != nil {
		return nil, err
	}
	object.Header = next.Manager
	state.Objects[object.ObjectID] = object
	state.Clock.PauseFlags, state.Clock.PauseMask = next.PauseFlags, next.PauseMask
	m.ModeFlag, m.Disabled, m.EligibleChannels = next.ModeFlag, next.Disabled, next.EligibleChannels
	m.OpeningTicks, m.ResultTicks, m.WinnerCode, m.TeamResult = next.OpeningTicks, next.ResultTicks, next.WinnerCode, next.TeamResult
	state.PendingSound, state.SoundQueue = next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	state.Palette.Flags, state.Palette.Status, state.Palette.Mode, state.Palette.Step, state.Palette.Target = next.PaletteFlags, next.PaletteStatus, next.PaletteMode, next.PaletteStep, next.PaletteTarget
	state.Palette.Current, state.Palette.Secondary, state.VideoMode = next.CurrentColors, next.SecondaryColors, next.VideoMode
	state.HeadToHead, state.WinsByCharacter, state.LossesByCharacter = next.HeadToHead, next.WinsByCharacter, next.LossesByCharacter
	for i, header := range next.Presentation {
		id := uint16(0x8300 + i*64)
		p, _ := LookupWorldObject(state.Objects, id)
		p.Header = header
		state.Objects[id] = p
	}
	if out.ClearWorldFrom != 0 {
		for id := range state.Objects {
			if id >= out.ClearWorldFrom {
				state.Objects[id] = WorldObject{ObjectID: id}
			}
		}
		state.MatchComplete = true
		return []ChuWorldEvent{{Kind: "clear-world", ObjectID: out.ClearWorldFrom}}, nil
	}
	return nil, nil
}

func stepChuWorldCollision(state *ChuWorldState, soundPort *worldSoundPort) error {
	pool, err := BuildWorldEffectPool(state.Objects, state.EffectCursor)
	if err != nil {
		return err
	}
	s := CollisionManagerState{Actors: make(map[uint16]CollisionActor), Buffers: state.Buffers, Throws: state.Throws, Effects: pool,
		PendingSound: state.PendingSound, SoundQueue: state.SoundQueue, PauseFlags: state.Clock.PauseFlags, SlowTicks: state.SlowTicks, SlowFlag: state.Clock.SlowFlag,
		ComboFlags: state.ComboFlags, ArenaLeft: state.Camera.Left, ArenaRight: state.Camera.Right}
	for id := uint16(0x8400); id < 0x9400; id += 256 {
		o, err := LookupWorldObject(state.Objects, id)
		if err != nil {
			return err
		}
		actor := o.AsCollisionActor()
		if state.Yomi.Slots != 0 {
			state.yomiContact(o, &actor)
		}
		s.Actors[id] = actor
	}
	for i := range s.EffectParameters {
		o, _ := LookupWorldObject(state.Objects, uint16(0x9400+i*128))
		s.EffectParameters[i] = o.GraphicParameter
	}
	next, err := resolveCollisionManagerWithSound(s, soundPort)
	if err != nil {
		return err
	}
	for id, actor := range next.Actors {
		o, _ := LookupWorldObject(state.Objects, id)
		if actor.Absorbed {
			state.Yomi.Charged |= yomiBit(id)
		}
		if actor.Countered && actor.ActionKind == YomiListen {
			cast := &state.Yomi.Casts[(id-0x8400)/0x400]
			cast.Tick, cast.Countered = 12, true
		}
		state.Objects[id] = o.MergeCollisionActor(actor)
	}
	state.Objects, err = MergeWorldEffectPool(state.Objects, next.Effects)
	if err != nil {
		return err
	}
	for i, parameter := range next.EffectParameters {
		id := uint16(0x9400 + i*128)
		o := state.Objects[id]
		o.GraphicParameter = parameter
		state.Objects[id] = o
	}
	state.EffectCursor, state.Buffers, state.Throws = next.Effects.Cursor, next.Buffers, next.Throws
	state.PendingSound, state.SoundQueue = next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	state.SlowTicks, state.Clock.SlowFlag, state.ComboFlags = next.SlowTicks, next.SlowFlag, next.ComboFlags
	return nil
}

func stepChuWorldArena(state *ChuWorldState, object WorldObject, library ArenaRuntimeLibrary) error {
	return stepChuWorldArenaWithWork(state, object, library, nil)
}
func stepChuWorldArenaWithWork(state *ChuWorldState, object WorldObject, library ArenaRuntimeLibrary, work WorldWorkHook) error {
	s := DefaultArenaState{Stage: object.Header.Stage, Offsets: [3]int16{object.ScreenX, object.ScreenY, int16(object.Body.VelocityX >> 16)},
		Drifts: [2]int32{object.Body.VerticalVelocity, object.Aux18}, Phases: [2]uint16{uint16(object.TilesBase >> 16), uint16(object.TilesBase)},
		Camera: state.Camera, Mode: state.ScrollMode, Vertical: state.Vertical, PanA: state.PanRows(0), PanB: state.PanRows(1), SourceA: state.ScrollSources[0], SourceB: state.ScrollSources[1]}
	v := DefaultArenaView{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, FrameCounter: uint8(state.Clock.LogicFrame), Shake: int16(state.Clock.ScreenShake), Pan: int16(state.Clock.PanOffset)}
	for i := range s.RowsA {
		s.RowsA[i], s.RowsB[i], v.HUDPrefix[i] = int16(state.Cells[256+i]), int16(state.Cells[512+i]), int16(state.Cells[i])
	}
	var hook ArenaWorkHook
	if work != nil {
		hook = func(op ArenaWorkOperation) error {
			return work(WorldWorkOperation{ObjectID: object.ObjectID, Work: op}, WorldSoundOwners{Queue: &state.SoundQueue, AudioPause: &state.Clock.AudioPause})
		}
	}
	next, err := StepDefaultArenaObserved(s, v, library, hook)
	if err != nil {
		return err
	}
	if v.Pan != 0 && v.PauseFlags&128 == 0 && v.SlowFlag == 0 {
		if err := state.storePanRows(next.PanA, next.PanB); err != nil {
			return err
		}
	}
	object.Header.Stage, object.ScreenX, object.ScreenY = next.Stage, next.Offsets[0], next.Offsets[1]
	object.Body.VelocityX = worldObjectHighWord(object.Body.VelocityX, uint16(next.Offsets[2]))
	object.Body.VerticalVelocity, object.Aux18 = next.Drifts[0], next.Drifts[1]
	object.TilesBase = uint32(next.Phases[0])<<16 | uint32(next.Phases[1])
	state.Objects[object.ObjectID] = object
	state.Camera, state.ScrollMode, state.Vertical = next.Camera, next.Mode, next.Vertical
	state.ScrollSources = [2]int32{next.SourceA, next.SourceB}
	for i := range next.RowsA {
		state.Cells[256+i], state.Cells[512+i] = uint16(next.RowsA[i]), uint16(next.RowsB[i])
	}
	return nil
}

func stepChuWorldArenaScene(state *ChuWorldState, object WorldObject, library ArenaSceneLibrary) error {
	scene := ArenaSceneState{Object: object, Camera: state.Camera, Mode: state.ScrollMode, BackdropColor: state.BackdropColor,
		Vertical: state.Vertical, PanA: state.PanRows(0), PanB: state.PanRows(1), SourceA: state.ScrollSources[0], SourceB: state.ScrollSources[1]}
	view := DefaultArenaView{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, FrameCounter: uint8(state.Clock.LogicFrame), Shake: int16(state.Clock.ScreenShake), Pan: int16(state.Clock.PanOffset)}
	for i := range scene.RowsA {
		scene.RowsA[i], scene.RowsB[i], view.HUDPrefix[i] = int16(state.Cells[256+i]), int16(state.Cells[512+i]), int16(state.Cells[i])
	}
	var err error
	switch object.Header.Behavior {
	case 0x20ae0:
		scene, err = StepArena2(scene, view, library)
	case 0x20cb2:
		var palette ArenaPaletteState
		scene, palette, err = StepArena4(scene, view, state.Palette, library)
		if err == nil {
			copy(state.Palette.Primary[9:12], palette.Primary[9:12])
		}
	case 0x20e28:
		scene, err = StepArena6(scene, view, library)
	case 0x20fb4:
		scene, err = StepArena8(scene, view, library)
	case 0x21126:
		child, lookupErr := LookupWorldObject(state.Objects, 0x9e00)
		if lookupErr != nil {
			return lookupErr
		}
		scene, child, err = StepArenaA(scene, child, view, library)
		if err == nil {
			state.Objects[child.ObjectID] = child
		}
	case 0x212f8:
		scene, err = StepArenaC(scene, view, library)
	case 0x21412:
		scene, err = StepArenaE(scene, view, library)
	}
	if err != nil {
		return err
	}
	if view.Pan != 0 && view.PauseFlags&128 == 0 && view.SlowFlag == 0 {
		if err := state.storePanRows(scene.PanA, scene.PanB); err != nil {
			return err
		}
	}
	state.Objects[object.ObjectID] = scene.Object
	state.Camera, state.ScrollMode, state.BackdropColor, state.Vertical = scene.Camera, scene.Mode, scene.BackdropColor, scene.Vertical
	state.ScrollSources = [2]int32{scene.SourceA, scene.SourceB}
	for i := range scene.RowsA {
		state.Cells[256+i], state.Cells[512+i] = uint16(scene.RowsA[i]), uint16(scene.RowsB[i])
	}
	return nil
}

func stepChuWorldArenaAChild(state *ChuWorldState, object WorldObject) ([]ChuWorldEvent, error) {
	parent, err := LookupWorldObject(state.Objects, uint16(object.Aux18))
	if err != nil {
		return nil, err
	}
	next, sprites, err := StepArenaAChild(object, parent, ArenaAChildView{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag,
		CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake), Pan: int16(state.Clock.PanOffset)})
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = next
	events := make([]ChuWorldEvent, len(sprites))
	for i := range sprites {
		events[i] = ChuWorldEvent{Kind: "arena-sprite", ObjectID: object.ObjectID, RawArenaSprite: &sprites[i]}
	}
	return events, nil
}

func stepChuWorldFighter(state *ChuWorldState, object WorldObject, view ChuWorldView, library ChuWorldLibrary, hudCursor *uint16, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	if _, ok := chuAIIndex(object.ObjectID); !ok || object.Tag > 10 {
		return nil, errors.New("complete fighter action source is not recovered")
	}
	switch object.Header.Stage {
	case 0:
		next, err := InitializeFighter(object.AsFighterInitialization(), state.Match.AttributeMask, library.Fighters)
		if err != nil {
			return nil, err
		}
		object = object.MergeFighterInitialization(next)
		object.Header.Stage += 2
		state.Objects[object.ObjectID] = object
		return nil, nil
	case 4:
		count := object.Header.Size >> 4 << 4
		cleared, err := ApplyObjectClearPrefix(object, count)
		if err != nil {
			return nil, err
		}
		state.Objects[object.ObjectID] = cleared
		return chuWorldPresentation(object.ObjectID, false, count), nil
	case 2:
	default:
		return nil, errors.New("fighter callback stage is unavailable")
	}
	fighter, err := BuildChuActorFighter(state.Objects, object.ObjectID)
	if err != nil {
		return nil, err
	}
	pool, err := BuildWorldEffectPool(state.Objects, state.EffectCursor)
	if err != nil {
		return nil, err
	}
	w := ChuActorWorld{Pool: pool, OtherEnergy: make(map[uint16]int16), OtherHitStopTicks: make(map[uint16]uint8), OccupiedLanes: state.OccupiedLanes, Buffers: state.Buffers, Throws: state.Throws, DragonBankCursor: state.DragonBankCursor,
		PendingSound: state.PendingSound, SoundQueue: state.SoundQueue, RandomSeed: state.RandomSeed, GlobalF568: state.Clock.DurationRequest, GlobalF56A: state.Clock.AmplitudeRequest,
		Stream: state.Stream, Stopped: state.Stopped, Registration: state.Registration, SampleUsed: state.Camera.Used, SamplesX: state.Camera.SamplesX, SamplesY: state.Camera.SamplesY,
		HUDCells: state.Cells[1:513], HUDCursor: *hudCursor}
	copy(w.EndMarkers[:], state.LossesByCharacter[60:64])
	for i := range w.EffectExtras {
		o, _ := LookupWorldObject(state.Objects, uint16(0x9400+i*128))
		w.EffectExtras[i] = o.AsReactionExtra()
	}
	spec, ok := library.Fighters[object.Tag]
	if !ok || spec.CharacterID != object.Tag {
		return nil, errors.New("fighter movement specification is unavailable")
	}
	v := ChuActorView{Pause: state.Clock.PauseFlags, Slow: state.Clock.SlowFlag, Disabled: state.Match.Disabled, Blink: uint8(state.Clock.Frame), Difficulty: state.Difficulty,
		CameraX: state.Camera.X, CameraY: state.Camera.Y, CameraShake: int16(state.Clock.ScreenShake), StreamBase: view.StreamBase, Controllers: state.Controllers,
		ArenaLeft: state.Camera.Left, ArenaRight: state.Camera.Right, BattleState: int16(state.Match.ResultTicks),
		Parameters: ChuActionParameters{ChuTailParameters: ChuTailParameters{JumpParameters: spec.Movement.JumpParameters, BurstSpeed: spec.Movement.BurstSpeed, EnergyDrain: spec.Movement.EnergyDrain}, WalkSpeed: spec.Movement.WalkSpeed, MovementSources: library.MovementSources}}
	for i := range v.Fighters {
		id := uint16(0x8400 + i*0x400)
		o, _ := LookupWorldObject(state.Objects, id)
		child, _ := LookupWorldObject(state.Objects, id+256)
		v.Fighters[i] = ChuAIFighter{Size: o.Header.Size, Team: o.Body.Team, Health: o.Body.Health, X: int16(o.Body.X >> 16), Y: int16(o.Body.Y >> 16), Ground: int16(o.Body.Ground >> 16),
			FrameFlags: o.Body.Clock.Flags, AttackFlags: o.Body.Auxiliary64, ChildX: int16(child.Body.X >> 16), ChildY: int16(child.Body.Y >> 16), ChildGround: int16(child.Body.Ground >> 16), ChildAttackFlags: child.Body.Auxiliary64, ChildAttackValue: child.AttackValue}
		if id != object.ObjectID {
			w.OtherEnergy[id] = int16(o.Energy >> 16)
			w.OtherHitStopTicks[id] = o.HitStopTicks
		}
	}
	if state.Yomi.Slots&yomiBit(object.ObjectID) != 0 {
		v.Parameters.yomi = state.yomiContext(object)
	}
	next, out, err := stepFighterActorWithSound(ChuActorState{Fighter: fighter, World: w}, object.Tag, v, library.Commands, library.Animations, soundPort)
	if err != nil {
		return nil, err
	}
	if ctx := v.Parameters.yomi; ctx != nil {
		bit := yomiBit(object.ObjectID)
		if !ctx.charged {
			state.Yomi.Charged &^= bit
		}
		if !IsYomiTechnique(next.Fighter.Body.ActionKind) {
			ctx.cast = YomiCast{}
		}
		state.Yomi.Casts[(object.ObjectID-0x8400)/0x400] = ctx.cast
	}
	state.Objects, err = MergeWorldChuActor(state.Objects, next.Fighter)
	if err != nil {
		return nil, err
	}
	w = next.World
	state.Objects, err = MergeWorldEffectPool(state.Objects, w.Pool)
	if err != nil {
		return nil, err
	}
	for i, extra := range w.EffectExtras {
		id := uint16(0x9400 + i*128)
		state.Objects[id] = state.Objects[id].MergeReactionExtra(extra)
	}
	for id, energy := range w.OtherEnergy {
		o, _ := LookupWorldObject(state.Objects, id)
		o.Energy = worldObjectHighWord(o.Energy, uint16(energy))
		state.Objects[id] = o
	}
	for id, stop := range w.OtherHitStopTicks {
		o, _ := LookupWorldObject(state.Objects, id)
		o.HitStopTicks = stop
		state.Objects[id] = o
	}
	state.EffectCursor, state.OccupiedLanes, state.Buffers, state.Throws = w.Pool.Cursor, w.OccupiedLanes, w.Buffers, w.Throws
	state.DragonBankCursor = w.DragonBankCursor
	state.PendingSound, state.SoundQueue, state.RandomSeed = w.PendingSound, worldSoundQueueView(w.SoundQueue, soundPort), w.RandomSeed
	state.Clock.DurationRequest, state.Clock.AmplitudeRequest = w.GlobalF568, w.GlobalF56A
	state.Stream, state.Stopped, state.Registration = w.Stream, w.Stopped, w.Registration
	copy(state.LossesByCharacter[60:64], w.EndMarkers[:])
	state.Camera.Used, state.Camera.SamplesX, state.Camera.SamplesY = w.SampleUsed, w.SamplesX, w.SamplesY
	copy(state.Cells[1:513], w.HUDCells)
	*hudCursor = w.HUDCursor
	events := make([]ChuWorldEvent, 0, len(out.HUDTransfers)+1)
	for _, transfer := range out.HUDTransfers {
		events = append(events, ChuWorldEvent{Kind: "hud", ObjectID: object.ObjectID, HUD: transfer})
	}
	if out.DrawRequested {
		body := next.Fighter.Body
		floor := ProjectFighter(ProjectionState{WorldX: body.X, WorldY: body.Ground, CameraX: v.CameraX, CameraY: v.CameraY, Shake: v.CameraShake})
		ground := FighterGround{
			X: floor.ScreenX - 128, Y: floor.ScreenY - 128,
			Lift: uint16(max(0, (body.Ground>>16)-(body.Y>>16))), Depth: body.Depth,
		}
		events = append(events, ChuWorldEvent{Kind: "draw", ObjectID: object.ObjectID, Ground: ground})
	}
	return events, nil
}

func stepChuWorldProjectile(state *ChuWorldState, object WorldObject, library AnimationLibrary) ([]ChuWorldEvent, error) {
	return stepChuWorldProjectileWithSound(state, object, library, nil)
}

func stepChuWorldProjectileWithSound(state *ChuWorldState, object WorldObject, library AnimationLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	return stepWorldProjectile(state, object, func(projectile ChuProjectileState, environment ChuProjectileEnvironment) (ChuProjectileState, ChuProjectileOutcome, error) {
		return stepChuProjectileWithSound(projectile, environment, library, soundPort)
	}, soundPort)
}

func stepFighter0WorldProjectile(state *ChuWorldState, object WorldObject, library Fighter0ProjectileLibrary) ([]ChuWorldEvent, error) {
	return stepFighter0WorldProjectileWithSound(state, object, library, nil)
}

func stepFighter0WorldProjectileWithSound(state *ChuWorldState, object WorldObject, library Fighter0ProjectileLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	kind := Fighter0ScatterProjectile
	if object.Header.Behavior == 0x134c2 {
		kind = Fighter0ReleaseLight
	}
	return stepWorldProjectile(state, object, func(projectile ChuProjectileState, environment ChuProjectileEnvironment) (ChuProjectileState, ChuProjectileOutcome, error) {
		next, out, err := stepFighter0ProjectileWithSound(Fighter0ProjectileState{Kind: kind, Projectile: projectile}, environment, library, soundPort)
		return next.Projectile, out, err
	}, soundPort)
}

func stepFighter2WorldProjectile(state *ChuWorldState, object WorldObject, library AnimationLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	hitStop := object.HitStopTicks
	events, err := stepWorldProjectile(state, object, func(projectile ChuProjectileState, environment ChuProjectileEnvironment) (ChuProjectileState, ChuProjectileOutcome, error) {
		next, out, err := stepFighter2ProjectileWithSound(Fighter2ProjectileState{Projectile: projectile, HitStopTicks: hitStop}, environment, library, soundPort)
		hitStop = next.HitStopTicks
		return next.Projectile, out, err
	}, soundPort)
	if err != nil {
		return nil, err
	}
	// +69 remains owned by the world object, including on partial deletion.
	merged := state.Objects[object.ObjectID]
	merged.HitStopTicks = hitStop
	state.Objects[object.ObjectID] = merged
	return events, nil
}

func stepFighter8WorldProjectile(state *ChuWorldState, object WorldObject, library AnimationLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	view := Fighter8ProjectileState{Header: object.Header, Animation: object.AsAnimation(), GraphicsSet: object.GraphicsSet, TilesBase: object.TilesBase,
		GraphicCache: object.GraphicCache, Health: object.Body.Health, Shake: object.Shake, ScreenX: object.ScreenX, ScreenY: object.ScreenY,
		ScreenOffsetX: object.ScreenOffsetX, ScreenOffsetY: object.ScreenOffsetY, Buffers: state.Buffers, PendingSound: state.PendingSound, SoundQueue: state.SoundQueue}
	next, out, err := stepFighter8ProjectileWithSound(view, ChuAttachmentWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag,
		AttributeMask: state.Match.AttributeMask, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, library, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeAnimation(next.Animation)
	if err != nil {
		return nil, err
	}
	object.Header, object.GraphicsSet, object.TilesBase, object.GraphicCache = next.Header, next.GraphicsSet, next.TilesBase, next.GraphicCache
	object.Body.Health, object.Shake = next.Health, next.Shake
	object.ScreenX, object.ScreenY, object.ScreenOffsetX, object.ScreenOffsetY = next.ScreenX, next.ScreenY, next.ScreenOffsetX, next.ScreenOffsetY
	state.Objects[object.ObjectID] = object
	state.Buffers, state.PendingSound, state.SoundQueue = next.Buffers, next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func fighter1WorldVisual(state *ChuWorldState, object WorldObject) Fighter8ProjectileState {
	return Fighter8ProjectileState{Header: object.Header, Animation: object.AsAnimation(), GraphicsSet: object.GraphicsSet, TilesBase: object.TilesBase,
		GraphicCache: object.GraphicCache, Health: object.Body.Health, Shake: object.Shake, ScreenX: object.ScreenX, ScreenY: object.ScreenY,
		ScreenOffsetX: object.ScreenOffsetX, ScreenOffsetY: object.ScreenOffsetY, Buffers: state.Buffers, PendingSound: state.PendingSound, SoundQueue: state.SoundQueue}
}

func mergeFighter1WorldVisual(object WorldObject, visual Fighter8ProjectileState, cleared uint16) (WorldObject, error) {
	object, err := ApplyObjectClearPrefix(object, cleared)
	if err != nil {
		return object, err
	}
	object, err = object.MergeAnimation(visual.Animation)
	if err != nil {
		return object, err
	}
	object.Header, object.GraphicsSet, object.TilesBase, object.GraphicCache = visual.Header, visual.GraphicsSet, visual.TilesBase, visual.GraphicCache
	object.Body.Health, object.Shake = visual.Health, visual.Shake
	object.ScreenX, object.ScreenY, object.ScreenOffsetX, object.ScreenOffsetY = visual.ScreenX, visual.ScreenY, visual.ScreenOffsetX, visual.ScreenOffsetY
	return object, nil
}

func stepFighter1WorldLinear(state *ChuWorldState, object WorldObject, library AnimationLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	view := Fighter1LinearProjectileState{Visual: fighter1WorldVisual(state, object), VelocityX: object.Body.VelocityX,
		VelocityY: object.Body.VerticalVelocity, Ground: object.Body.Ground, ContactFlags: object.ContactFlags}
	next, out, err := stepFighter1LinearProjectileWithSound(view, ChuProjectileEnvironment{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag,
		PaletteAttributes: state.Match.AttributeMask, ArenaLeft: state.Camera.Left, ArenaRight: state.Camera.Right,
		CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, library, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = mergeFighter1WorldVisual(object, next.Visual, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object.Body.VelocityX, object.Body.VerticalVelocity, object.Body.Ground, object.ContactFlags = next.VelocityX, next.VelocityY, next.Ground, next.ContactFlags
	state.Objects[object.ObjectID] = object
	state.Buffers, state.PendingSound, state.SoundQueue = next.Visual.Buffers, next.Visual.PendingSound, worldSoundQueueView(next.Visual.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepFighter1WorldWave(state *ChuWorldState, object WorldObject, library AnimationLibrary, wave []int8, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	view := Fighter1WaveProjectileState{Visual: fighter1WorldVisual(state, object), OriginX: object.Body.VelocityX, VelocityY: object.Body.VerticalVelocity,
		Phase: uint16(uint32(object.Aux48) >> 16), Remaining: uint16(uint32(object.Body.Gravity) >> 16), ContactFlags: object.ContactFlags}
	next, out, err := stepFighter1WaveProjectileWithSound(view, ChuAttachmentWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag,
		AttributeMask: state.Match.AttributeMask, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, library, wave, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = mergeFighter1WorldVisual(object, next.Visual, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object.Body.VelocityX, object.Body.VerticalVelocity, object.ContactFlags = next.OriginX, next.VelocityY, next.ContactFlags
	// Merge word aliases into the already-cleared canonical longs. Their low
	// words survive only when the original prefix did not cover them.
	object.Aux48 = worldObjectHighWord(object.Aux48, next.Phase)
	object.Body.Gravity = worldObjectHighWord(object.Body.Gravity, next.Remaining)
	state.Objects[object.ObjectID] = object
	state.Buffers, state.PendingSound, state.SoundQueue = next.Visual.Buffers, next.Visual.PendingSound, worldSoundQueueView(next.Visual.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepWorldProjectile(state *ChuWorldState, object WorldObject, step func(ChuProjectileState, ChuProjectileEnvironment) (ChuProjectileState, ChuProjectileOutcome, error), soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	s := object.AsChuProjectile()
	var err error
	s.Pool, err = BuildWorldEffectPool(state.Objects, state.EffectCursor)
	if err != nil {
		return nil, err
	}
	s.Buffers, s.PendingSound, s.SoundQueue = state.Buffers, state.PendingSound, state.SoundQueue
	next, out, err := step(s, ChuProjectileEnvironment{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, PaletteAttributes: state.Match.AttributeMask,
		ArenaLeft: state.Camera.Left, ArenaRight: state.Camera.Right, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)})
	if err != nil {
		return nil, err
	}
	state.Objects, err = MergeWorldEffectPool(state.Objects, next.Pool)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeChuProjectile(next)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object
	state.EffectCursor, state.Buffers, state.PendingSound, state.SoundQueue = next.Pool.Cursor, next.Buffers, next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldAttachment(state *ChuWorldState, object WorldObject, library ChuAttachmentLibrary) ([]ChuWorldEvent, error) {
	return stepChuWorldAttachmentWithSound(state, object, library, nil)
}

func stepChuWorldAttachmentWithSound(state *ChuWorldState, object WorldObject, library ChuAttachmentLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	kind, offset := ChuChargeAttachment, uint16(0x200)
	if object.Header.Behavior == 0x1361e {
		kind, offset = ChuReleaseAttachment, 0x300
	}
	parentID := object.ObjectID - offset
	if _, ok := chuAIIndex(parentID); !ok {
		return nil, errors.New("attachment parent identity is unavailable")
	}
	parent, err := LookupWorldObject(state.Objects, parentID)
	if err != nil {
		return nil, err
	}
	s := object.AsChuAttachment(kind)
	s.Buffers, s.PendingSound, s.SoundQueue = state.Buffers, state.PendingSound, state.SoundQueue
	next, out, err := stepChuAttachmentWithSound(s, ChuAttachmentParent{CharacterID: parent.Tag, FrameIndex: parent.Body.Clock.FrameIndex, Pose: parent.Body.Pose, X: parent.Body.X, Y: parent.Body.Y, Power: parent.Power},
		ChuAttachmentWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, AttributeMask: state.Match.AttributeMask, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, library, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeChuAttachment(next)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object
	state.Buffers, state.PendingSound, state.SoundQueue = next.Buffers, next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldEffect(state *ChuWorldState, object WorldObject, library EffectMotionLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	owners := make(map[uint16]EffectMotionOwner, len(state.Objects))
	for id, o := range state.Objects {
		owners[id] = EffectMotionOwner{X: o.Body.X, Y: o.Body.Y}
	}
	next, world, out, err := stepEffectMotionWithSound(object.AsEffectMotion(), EffectMotionWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag,
		PaletteAttributes: state.Match.AttributeMask, TileCursor: state.EffectTileCursor, SoundQueue: state.SoundQueue, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, owners, library, soundPort)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeEffectMotion(next)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object
	state.EffectTileCursor, state.SoundQueue = world.TileCursor, worldSoundQueueView(world.SoundQueue, soundPort)
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldAttachedEffect(state *ChuWorldState, object WorldObject, library AttachedEffectLibrary) ([]ChuWorldEvent, error) {
	kind := AttachedComboNumber
	var parent AttachedEffectParent
	if object.Header.Behavior == 0x14ec6 {
		kind = AttachedStunEffect
		id := uint16(uint32(object.Aux48) >> 16)
		o, err := LookupWorldObject(state.Objects, id)
		if err != nil {
			return nil, err
		}
		parent = AttachedEffectParent{ObjectID: id, CharacterID: o.Tag, FrameIndex: o.Body.Clock.FrameIndex, Ticks: o.Body.Clock.Ticks, ActionKind: o.Body.ActionKind, X: o.Body.X, Y: o.Body.Y, StunTicks: o.StunTicks}
	}
	next, out, err := StepAttachedEffect(object.AsAttachedEffect(kind), parent, AttachedEffectWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, AttributeMask: state.Match.AttributeMask,
		CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, library)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeAttachedEffect(next)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldShadow(state *ChuWorldState, object WorldObject) ([]ChuWorldEvent, error) {
	owners := make(map[uint16]MatchShadowOwner, len(state.Objects))
	for id, o := range state.Objects {
		owners[id] = MatchShadowOwner{Depth: o.Body.Depth, X: o.Body.X, Ground: o.Body.Ground}
	}
	s := object.AsMatchShadow()
	s.Registration = state.Registration
	next, out, err := StepMatchShadow(s, MatchShadowEnvironment{AttributeMask: state.Match.AttributeMask, CameraX: state.Camera.X, CameraY: state.Camera.Y, Shake: int16(state.Clock.ScreenShake)}, owners)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object.MergeMatchShadow(next)
	state.Registration = next.Registration
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldSky(state *ChuWorldState, object WorldObject, library ArenaRuntimeLibrary) ([]ChuWorldEvent, error) {
	kind := ArenaSun
	if object.Header.Behavior == 0x1525e {
		kind = ArenaMoon
	} else if object.Header.Behavior == 0x15330 {
		kind = ArenaSpark
	}
	world := ArenaSkyWorld{PauseFlags: state.Clock.PauseFlags, SlowFlag: state.Clock.SlowFlag, CameraY: state.Camera.Y, Pan: int16(state.Clock.PanOffset), PaletteStatus: state.Palette.Status, Primary: state.Palette.Primary, RandomSeed: state.RandomSeed}
	if kind == ArenaMoon {
		next, err := LookupWorldObject(state.Objects, object.ObjectID+128)
		if err != nil {
			return nil, err
		}
		world.Next = next.Header
	}
	next, world, out, err := StepArenaSky(object.AsArenaSky(kind), world, library)
	if err != nil {
		return nil, err
	}
	object, err = ApplyObjectClearPrefix(object, out.ClearedBytes)
	if err != nil {
		return nil, err
	}
	object, err = object.MergeArenaSky(next)
	if err != nil {
		return nil, err
	}
	state.Objects[object.ObjectID] = object
	if kind == ArenaMoon {
		id := object.ObjectID + 128
		o, _ := LookupWorldObject(state.Objects, id)
		o.Header = world.Next
		state.Objects[id] = o
	}
	state.Palette.Primary, state.RandomSeed = world.Primary, world.RandomSeed
	return chuWorldPresentation(object.ObjectID, out.Draw, out.ClearedBytes), nil
}

func stepChuWorldTraining(state *ChuWorldState) error {
	var s MatchTrainingState
	var held, extended [4]uint8
	for i := range s.Targets {
		o, err := LookupWorldObject(state.Objects, uint16(0x8400+i*0x400))
		if err != nil {
			return err
		}
		s.Targets[i] = MatchHealthTarget{Behavior: o.Header.Behavior, Health: o.Body.Health}
		held[i], extended[i] = uint8(state.Controllers[i].Current), uint8(state.Controllers[i].Current>>8)
	}
	next := StepMatchTraining(s, state.Clock.PauseFlags, held, extended)
	for i, target := range next.Targets {
		id := uint16(0x8400 + i*0x400)
		o, _ := LookupWorldObject(state.Objects, id)
		o.Header.Behavior, o.Body.Health = target.Behavior, target.Health
		state.Objects[id] = o
	}
	return nil
}

func stepChuWorldStart(state *ChuWorldState, object WorldObject, library MatchStartLibrary) ([]ChuWorldEvent, error) {
	return stepChuWorldStartWithSound(state, object, library, nil)
}

func stepChuWorldStartWithSound(state *ChuWorldState, object WorldObject, library MatchStartLibrary, soundPort *worldSoundPort) ([]ChuWorldEvent, error) {
	m := &state.Match
	s := MatchStartState{Manager: object.Header, PauseFlags: state.Clock.PauseFlags, ModeFlag: m.ModeFlag, ResourceBusy: state.ResourceBusy, ResourceList: state.ResourceList, VideoMode: state.VideoMode,
		Arena: m.Arena, Rule: m.Rule, Layout: m.Layout, Round: m.Round, RoundPair: m.RoundPair, Characters: m.Characters, Controllers: m.Controllers, Colors: m.Colors, BaseTeams: m.BaseTeams,
		Options: m.Options, OptionA097: m.OptionA097, Disabled: m.Disabled, SlowGate: state.SlowGate, SlowFlag: state.Clock.SlowFlag, SlowTicks: state.SlowTicks,
		PendingSound: state.PendingSound, SoundQueue: state.SoundQueue, OpeningTicks: m.OpeningTicks, ResultTicks: m.ResultTicks, WinnerCode: uint16(m.WinnerCode), AttributeMask: m.AttributeMask, Selected: m.Selected,
		Camera: [4]int16{state.Camera.X, state.Camera.Y, state.Camera.TargetX, state.Camera.TargetY}, Bounds: [2]int16{state.Camera.Left, state.Camera.Right}, PrimaryColors: state.Palette.Primary,
		Feedback:      [7]uint16{state.Clock.ScreenShake, state.Clock.DurationRequest, state.Clock.AmplitudeRequest, state.Clock.Amplitude, state.Clock.Decay, state.Clock.PanAmplitude, state.Clock.PanOffset},
		ScrollSources: [2]uint32{uint32(state.ScrollSources[0]), uint32(state.ScrollSources[1])}, ResetWords: [4]uint16{state.Cells[256], state.Cells[512], uint16(state.Vertical[0]), uint16(state.Vertical[1])}}
	ids := [10]uint16{0x8100, 0x8140, 0x8180, 0x81c0, 0x8200, 0x8240, 0x8280, 0x9c00, 0x9c80, 0x9d00}
	for i, id := range ids {
		o, err := LookupWorldObject(state.Objects, id)
		if err != nil {
			return nil, err
		}
		s.Objects[i] = MatchStartObject{Header: o.Header, Parameter: uint16(uint32(o.Aux18) >> 16)}
	}
	for i := range s.Fighters {
		o, err := LookupWorldObject(state.Objects, uint16(0x8400+i*0x400))
		if err != nil {
			return nil, err
		}
		s.Fighters[i] = MatchStartFighter{Header: o.Header, TargetBit: o.TargetBit, Attributes: o.Body.Attributes, X: o.Body.X, Ground: o.Body.Ground, Depth: o.Body.Depth,
			Facing: o.Body.Facing, Layer: o.Body.Layer, CharacterID: o.Tag, Channel: o.InputChannel, BaseTeam: o.Body.BaseTeam, InputMode: uint8(o.InputMode), StreamPosition: o.StreamPosition, HUDOffset: o.HUDOffset}
	}
	next, out, err := stepMatchStartWithSound(s, library, soundPort)
	if err != nil {
		return nil, err
	}
	cells := state.Cells
	cells[256], cells[512] = next.ResetWords[0], next.ResetWords[1]
	cells, err = matchStartCells(cells, out.Events)
	if err != nil {
		return nil, err
	}
	object.Header = next.Manager
	state.Objects[object.ObjectID] = object
	for i, id := range ids {
		o, _ := LookupWorldObject(state.Objects, id)
		o.Header = next.Objects[i].Header
		o.Aux18 = worldObjectHighWord(o.Aux18, next.Objects[i].Parameter)
		state.Objects[id] = o
	}
	for i, f := range next.Fighters {
		id := uint16(0x8400 + i*0x400)
		o, _ := LookupWorldObject(state.Objects, id)
		o.Header, o.TargetBit, o.Body.Attributes, o.Body.X, o.Body.Ground, o.Body.Depth = f.Header, f.TargetBit, f.Attributes, f.X, f.Ground, f.Depth
		o.Body.Facing, o.Body.Layer, o.Tag, o.InputChannel, o.Body.BaseTeam = f.Facing, f.Layer, f.CharacterID, f.Channel, f.BaseTeam
		o.InputMode, o.StreamPosition, o.HUDOffset = int8(f.InputMode), f.StreamPosition, f.HUDOffset
		state.Objects[id] = o
	}
	state.Clock.PauseFlags, state.Match.ModeFlag, state.VideoMode = next.PauseFlags, next.ModeFlag, next.VideoMode
	state.ResourceBusy, state.ResourceList = next.ResourceBusy, next.ResourceList
	m.Disabled, state.SlowGate, state.Clock.SlowFlag, state.SlowTicks = next.Disabled, next.SlowGate, next.SlowFlag, next.SlowTicks
	state.PendingSound, state.SoundQueue = next.PendingSound, worldSoundQueueView(next.SoundQueue, soundPort)
	m.OpeningTicks, m.ResultTicks, m.WinnerCode, m.AttributeMask, m.Selected = next.OpeningTicks, next.ResultTicks, int16(next.WinnerCode), next.AttributeMask, next.Selected
	state.Camera.X, state.Camera.Y, state.Camera.TargetX, state.Camera.TargetY, state.Camera.Left, state.Camera.Right = next.Camera[0], next.Camera[1], next.Camera[2], next.Camera[3], next.Bounds[0], next.Bounds[1]
	state.Palette.Primary = next.PrimaryColors
	state.Clock.ScreenShake, state.Clock.DurationRequest, state.Clock.AmplitudeRequest, state.Clock.Amplitude, state.Clock.Decay, state.Clock.PanAmplitude, state.Clock.PanOffset = next.Feedback[0], next.Feedback[1], next.Feedback[2], next.Feedback[3], next.Feedback[4], next.Feedback[5], next.Feedback[6]
	state.ScrollSources = [2]int32{int32(next.ScrollSources[0]), int32(next.ScrollSources[1])}
	state.Cells = cells
	state.Vertical[0], state.Vertical[1] = int16(next.ResetWords[2]), int16(next.ResetWords[3])
	events := make([]ChuWorldEvent, 0, len(out.Events))
	for _, event := range out.Events {
		events = append(events, ChuWorldEvent{Kind: "start", ObjectID: object.ObjectID, Start: event})
	}
	return events, nil
}

// FE68 writes words at E600+byteOffset. This is the shared cells base,
// distinct from the later fighter HUD view that starts at E602.
func matchStartCells(cells [768]uint16, events []MatchStartEvent) ([768]uint16, error) {
	original := cells
	for _, event := range events {
		if event.Kind != "words" {
			continue
		}
		start := int(event.Offset) / 2
		if event.Offset&1 != 0 || start > len(cells) || len(event.Words) > len(cells)-start {
			return original, errors.New("match-start words exceed the shared cell range")
		}
		copy(cells[start:], event.Words)
	}
	return cells, nil
}

type chuWorldAnimationRule struct {
	Key  AnimationFrameKey   `json:"key"`
	Data AnimationRecordData `json:"data"`
}

type chuWorldRules struct {
	Schema             int                     `json:"schema"`
	Fighters           []FighterSpec           `json:"fighters"`
	Commands           CommandLibrary          `json:"commands"`
	Animations         []chuWorldAnimationRule `json:"animations"`
	AlternateMovements []struct {
		Source   uint32              `json:"source"`
		Movement FighterMovementSpec `json:"movement"`
	} `json:"alternate_movements"`
	Fighter4Dragon struct {
		Curve Fighter4DragonCurve `json:"curve"`
	} `json:"fighter4_dragon"`
	Attachments struct {
		Sequences []struct {
			ID     uint32               `json:"id"`
			Frames []ChuAttachmentFrame `json:"frames"`
		} `json:"sequences"`
		Animations []chuWorldAnimationRule `json:"animations"`
	} `json:"attachments"`
	Effects         EffectMotionLibrary `json:"effects"`
	AttachedEffects struct {
		Sequences []struct {
			ID     uint32                `json:"id"`
			Frames []AttachedEffectFrame `json:"frames"`
		} `json:"sequences"`
		OrbitX  [1024]int8 `json:"orbit_x"`
		OrbitY  [1024]int8 `json:"orbit_y"`
		OffsetY [11]int16  `json:"offset_y"`
	} `json:"attached_effects"`
	MatchStart          MatchStartLibrary   `json:"match_start"`
	Arena               ArenaRuntimeLibrary `json:"arena"`
	ArenaScenes         json.RawMessage     `json:"arena_scenes"`
	ArenaResources      json.RawMessage     `json:"arena_resources"`
	Fighter0Projectiles struct {
		Sequences []struct {
			Identity uint32               `json:"identity"`
			Frames   []ChuAttachmentFrame `json:"frames"`
		} `json:"sequences"`
	} `json:"fighter0_projectiles"`
}

// DecodeChuWorldRules loads immutable semantic data once, before simulation.
// The bundle contains no CPU cases, mutable RAM images or client media.
func DecodeChuWorldRules(raw []byte) (ChuWorldLibrary, error) {
	var rules chuWorldRules
	var empty ChuWorldLibrary
	if err := json.Unmarshal(raw, &rules); err != nil {
		return empty, err
	}
	if (rules.Schema < 1 || rules.Schema > 3) || len(rules.Fighters) != 11 || len(rules.Animations) == 0 || len(rules.Commands) == 0 || len(rules.Effects.Types) != 37 || len(rules.Attachments.Sequences) != 8 || len(rules.Attachments.Animations) == 0 || len(rules.AttachedEffects.Sequences) != 3 || len(rules.Arena.WaveX) != 1024 || len(rules.Arena.WaveY) != 1024 || len(rules.Arena.Tails) == 0 || rules.MatchStart.ArenaBehaviors[0] != 0x20918 {
		return empty, errors.New("incomplete or unsupported Chu world rules")
	}
	library := ChuWorldLibrary{Fighters: make(FighterSpecLibrary), MovementSources: make(map[uint32]FighterMovementSpec), Commands: rules.Commands, Animations: make(AnimationLibrary), Effects: rules.Effects, MatchStart: rules.MatchStart, Arena: rules.Arena,
		Attachments:     ChuAttachmentLibrary{Sequences: make(map[uint32][]ChuAttachmentFrame), Animations: make(AnimationLibrary)},
		AttachedEffects: AttachedEffectLibrary{Sequences: make(map[uint32][]AttachedEffectFrame), OrbitX: rules.AttachedEffects.OrbitX, OrbitY: rules.AttachedEffects.OrbitY, OffsetY: rules.AttachedEffects.OffsetY}}
	for _, fighter := range rules.Fighters {
		if fighter.CharacterID >= 11 {
			return empty, errors.New("invalid world fighter identity")
		}
		if _, found := library.Fighters[fighter.CharacterID]; found {
			return empty, errors.New("duplicate world fighter identity")
		}
		library.Fighters[fighter.CharacterID] = fighter
		if previous, found := library.MovementSources[fighter.MovementSource]; found && previous != fighter.Movement {
			return empty, errors.New("conflicting default movement source")
		}
		library.MovementSources[fighter.MovementSource] = fighter.Movement
	}
	if rules.Schema == 3 {
		if len(rules.AlternateMovements) != 1 || rules.AlternateMovements[0].Source != 0x15946 || rules.Fighter4Dragon.Curve.FirstIndex != -32 || len(rules.Fighter4Dragon.Curve.Values) != 1344 {
			return empty, errors.New("source4 movement or dragon curve data is unavailable")
		}
		movement := rules.AlternateMovements[0]
		if _, found := library.MovementSources[movement.Source]; found {
			return empty, errors.New("alternate movement source conflicts with a default")
		}
		library.MovementSources[movement.Source] = movement.Movement
		library.Fighter4Dragon = Fighter4DragonLibrary{Animations: library.Animations, Curve: rules.Fighter4Dragon.Curve}
	}
	for _, animation := range rules.Animations {
		if _, found := library.Animations[animation.Key]; found {
			return empty, errors.New("duplicate world animation identity")
		}
		library.Animations[animation.Key] = animation.Data
	}
	if rules.Schema >= 2 {
		if len(rules.Fighter0Projectiles.Sequences) != 8 {
			return empty, errors.New("source0 release sequences are unavailable")
		}
		library.Fighter0Projectiles = Fighter0ProjectileLibrary{Animations: library.Animations, Sequences: make(map[uint32][]ChuAttachmentFrame)}
		for _, sequence := range rules.Fighter0Projectiles.Sequences {
			if sequence.Identity < 0x135ee || sequence.Identity > 0x13618 || (sequence.Identity-0x135ee)%6 != 0 || len(sequence.Frames) != 3 || sequence.Frames[2] != (ChuAttachmentFrame{}) {
				return empty, errors.New("invalid source0 release sequence identity or termination")
			}
			if _, exists := library.Fighter0Projectiles.Sequences[sequence.Identity]; exists {
				return empty, errors.New("duplicate source0 release sequence")
			}
			for _, frame := range sequence.Frames[:2] {
				if frame.Duration == 0 || frame.Parameter&1 != 0 || frame.Parameter > 510 {
					return empty, errors.New("invalid source0 release frame")
				}
			}
			library.Fighter0Projectiles.Sequences[sequence.Identity] = sequence.Frames
		}
	}
	for _, animation := range rules.Attachments.Animations {
		if _, found := library.Attachments.Animations[animation.Key]; found {
			return empty, errors.New("duplicate attachment animation identity")
		}
		library.Attachments.Animations[animation.Key] = animation.Data
	}
	for _, sequence := range rules.Attachments.Sequences {
		if _, found := library.Attachments.Sequences[sequence.ID]; found {
			return empty, errors.New("duplicate attachment sequence identity")
		}
		library.Attachments.Sequences[sequence.ID] = sequence.Frames
	}
	for _, sequence := range rules.AttachedEffects.Sequences {
		if _, found := library.AttachedEffects.Sequences[sequence.ID]; found {
			return empty, errors.New("duplicate status sequence identity")
		}
		library.AttachedEffects.Sequences[sequence.ID] = sequence.Frames
	}
	var err error
	library.ArenaScenes, library.ArenaResources, err = decodeChuArenaExtension(rules.ArenaScenes, rules.ArenaResources, library.Arena, library.MatchStart)
	if err != nil {
		return empty, err
	}
	if library.ArenaScenes.LinearRows != nil {
		// The default callback consumes a slice of the same immutable rows.
		// Discard the redundant decoded tail allocations after checking them.
		for x, row := range library.ArenaScenes.LinearRows {
			library.Arena.Tails[x] = row[40:96]
		}
	}
	return library, nil
}

func decodeChuArenaExtension(scenesRaw, resourcesRaw json.RawMessage, base ArenaRuntimeLibrary, start MatchStartLibrary) (ArenaSceneLibrary, map[uint16]ChuSessionResource, error) {
	var empty ArenaSceneLibrary
	if len(scenesRaw) == 0 && len(resourcesRaw) == 0 {
		return empty, nil, nil
	}
	var scenes struct {
		WaveX        []int8            `json:"wave_x"`
		LinearRows   map[int16][]int16 `json:"linear_rows"`
		Arena4Rows   map[uint8][]int16 `json:"arena4_rows"`
		Arena4Colors [][]uint16        `json:"arena4_colors"`
	}
	var resources []struct {
		Arena    uint16   `json:"arena"`
		Source   uint32   `json:"source"`
		Palette0 []uint16 `json:"palette_0"`
	}
	if len(scenesRaw) == 0 || len(resourcesRaw) == 0 || json.Unmarshal(scenesRaw, &scenes) != nil || json.Unmarshal(resourcesRaw, &resources) != nil ||
		len(scenes.LinearRows) != 241 || len(scenes.Arena4Rows) != 64 || len(scenes.Arena4Colors) != 4 || len(resources) != 8 {
		return empty, nil, errors.New("incomplete Chu arena scene/resource extension")
	}
	if scenes.WaveX != nil {
		if len(scenes.WaveX) != len(base.WaveX) {
			return empty, nil, errors.New("arena waveform conflicts with its shared owner")
		}
		for i, value := range scenes.WaveX {
			if value != base.WaveX[i] {
				return empty, nil, errors.New("arena waveform conflicts with its shared owner")
			}
		}
	}
	for x := int16(744); x <= 984; x++ {
		row, tail := scenes.LinearRows[x], base.Tails[x]
		if len(row) != 128 || len(tail) != 56 {
			return empty, nil, errors.New("arena linear row or shared default tail is incomplete")
		}
		for i, value := range tail {
			if value != row[40+i] {
				return empty, nil, errors.New("arena linear row conflicts with the default tail")
			}
		}
	}
	for x := uint8(0); x < 64; x++ {
		if len(scenes.Arena4Rows[x]) != 112 {
			return empty, nil, errors.New("arena4 scrolling row is incomplete")
		}
	}
	library := ArenaSceneLibrary{WaveX: base.WaveX, LinearRows: scenes.LinearRows, Arena4Rows: scenes.Arena4Rows}
	for phase, colors := range scenes.Arena4Colors {
		if len(colors) != 3 {
			return empty, nil, errors.New("arena4 palette phase is incomplete")
		}
		for i, color := range colors {
			if color&^0x0eee != 0 {
				return empty, nil, errors.New("arena4 palette color is invalid")
			}
			library.Arena4Colors[phase][i] = color
		}
	}
	registry := make(map[uint16]ChuSessionResource, 8)
	for _, entry := range resources {
		if entry.Arena > 14 || entry.Arena&1 != 0 || len(entry.Palette0) != 16 || entry.Source == 0 || start.ArenaResources[entry.Arena/2] != entry.Source || start.ArenaBehaviors[entry.Arena/2] != chuArenaBehaviors[entry.Arena/2] {
			return empty, nil, errors.New("arena resource does not match its recovered scene binding")
		}
		if _, found := registry[entry.Arena]; found {
			return empty, nil, errors.New("duplicate arena resource identity")
		}
		resource := ChuSessionResource{Source: entry.Source}
		for i, color := range entry.Palette0 {
			if color&^0x0eee != 0 {
				return empty, nil, errors.New("arena resource palette is invalid")
			}
			resource.Palette0[i] = color
		}
		if entry.Arena == 0 && resource != DefaultChuSessionResource() {
			return empty, nil, errors.New("default arena resource differs from its verified palette")
		}
		registry[entry.Arena] = resource
	}
	return library, registry, nil
}
