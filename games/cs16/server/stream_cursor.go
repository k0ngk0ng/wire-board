package cs16

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
)

const maxStreamCursorBytes = 64 * 1024
const maxStreamCursorInventory = 64

type streamCursor struct {
	Header  string
	Epoch   string
	Frame   int64
	EventID int64
	Round   int
	View    View
	Object  map[string]json.RawMessage
}

type binWriter struct {
	buf []byte
}

func (w *binWriter) uvarint(v uint64) {
	w.buf = binary.AppendUvarint(w.buf, v)
}

func (w *binWriter) varint(v int64) {
	w.buf = binary.AppendVarint(w.buf, v)
}

func (w *binWriter) intVal(v int) {
	w.buf = binary.AppendVarint(w.buf, int64(v))
}

func (w *binWriter) boolVal(v bool) {
	if v {
		w.buf = append(w.buf, 1)
	} else {
		w.buf = append(w.buf, 0)
	}
}

func (w *binWriter) str(s string) {
	w.uvarint(uint64(len(s)))
	w.buf = append(w.buf, s...)
}

func (w *binWriter) intPtr(p *int) {
	if p == nil {
		w.buf = append(w.buf, 0)
		return
	}
	w.buf = append(w.buf, 1)
	w.intVal(*p)
}

func (w *binWriter) boolPtr(p *bool) {
	if p == nil {
		w.buf = append(w.buf, 0)
		return
	}
	w.buf = append(w.buf, 1)
	w.boolVal(*p)
}

func (w *binWriter) inputVal(v engine.Input) {
	w.varint(v.Seq)
	w.intVal(v.Life)
	w.varint(v.ViewFrame)
	w.intVal(v.MoveX)
	w.intVal(v.MoveY)
	w.intVal(v.Yaw)
	w.intVal(v.Pitch)
	flags := uint64(0)
	if v.Fire {
		flags |= 1 << 0
	}
	if v.Secondary {
		flags |= 1 << 1
	}
	if v.Jump {
		flags |= 1 << 2
	}
	if v.Crouch {
		flags |= 1 << 3
	}
	if v.Walk {
		flags |= 1 << 4
	}
	if v.Reload {
		flags |= 1 << 5
	}
	if v.Use {
		flags |= 1 << 6
	}
	if v.Drop {
		flags |= 1 << 7
	}
	if v.Flashlight {
		flags |= 1 << 8
	}
	if v.NightVision {
		flags |= 1 << 9
	}
	w.uvarint(flags)
	w.str(v.Select)
	w.varint(v.QueuedFrame)
}

func (w *binWriter) weaponState(v engine.WeaponState) {
	w.str(v.ID)
	w.intVal(v.Ammo)
	w.intVal(v.Reserve)
	flags := byte(0)
	if v.Silenced {
		flags |= 1
	}
	if v.Burst {
		flags |= 2
	}
	if v.AccuracyInitialized {
		flags |= 4
	}
	if v.DelayFire {
		flags |= 8
	}
	w.buf = append(w.buf, flags)
	w.intVal(v.Zoom)
	w.intVal(v.ResumeZoom)
	w.varint(v.ReloadUntil)
	w.intVal(v.Shots)
	w.varint(v.LastShot)
	w.intVal(v.BurstLeft)
	w.intVal(v.BurstSpread)
	w.varint(v.BurstAt)
	w.intVal(v.Accuracy)
	w.varint(v.NextShotUS)
	w.intVal(v.KickDirection)
	w.varint(v.DecreaseShotsAt)
}

func encodeViewBinary(v View) []byte {
	w := binWriter{buf: make([]byte, 0, 1024)}
	w.intVal(v.Schema)
	w.str(v.Epoch)
	w.varint(v.ServerAt)
	w.varint(v.StartAt)
	w.varint(v.Frame)
	w.str(v.MapID)
	w.str(v.RulesSHA256)
	w.str(v.Options.Map)
	w.intVal(v.Options.RoundSeconds)
	w.intVal(v.Options.MaxRounds)
	w.uvarint(uint64(len(v.Options.Teams)))
	for _, team := range v.Options.Teams {
		w.str(team)
	}
	w.uvarint(uint64(len(v.Options.Characters)))
	for _, ch := range v.Options.Characters {
		w.str(ch)
	}
	w.boolVal(v.Options.FriendlyFire)
	w.varint(v.EventID)
	w.intVal(v.Round)
	w.str(v.Phase)
	w.varint(v.PhaseEndsAt)
	w.varint(v.BuyEndsAt)
	w.intVal(v.TeamScores[0])
	w.intVal(v.TeamScores[1])
	w.intVal(v.Bomb.Carrier)
	w.boolVal(v.Bomb.Planted)
	w.boolVal(v.Bomb.Dropped)
	w.intVal(v.Bomb.X)
	w.intVal(v.Bomb.Y)
	w.intVal(v.Bomb.Z)
	w.varint(v.Bomb.ExplodesAt)
	w.intVal(v.Bomb.Defuser)
	w.varint(v.Bomb.DefuseAt)
	w.varint(v.Bomb.PickupAt)
	w.intVal(v.BombCue)
	w.intVal(v.You)
	flags := byte(0)
	if v.BuyZone {
		flags |= 1 << 0
	}
	if v.PlantZone {
		flags |= 1 << 1
	}
	if v.BuyAllowed {
		flags |= 1 << 2
	}
	if v.Finished {
		flags |= 1 << 3
	}
	if v.CanAct {
		flags |= 1 << 4
	}
	if v.CatchingUp {
		flags |= 1 << 5
	}
	if v.Brushes != nil {
		flags |= 1 << 6
	}
	w.buf = append(w.buf, flags)
	w.uvarint(uint64(len(v.Players)))
	for _, p := range v.Players {
		w.intVal(p.Seat)
		w.str(p.Team)
		w.str(p.Character)
		pFlags := byte(0)
		if p.Alive {
			pFlags |= 1 << 0
		}
		if p.Visible {
			pFlags |= 1 << 1
		}
		if p.Crouch {
			pFlags |= 1 << 2
		}
		if p.Grounded {
			pFlags |= 1 << 3
		}
		if p.Flashlight {
			pFlags |= 1 << 4
		}
		if p.NightVisionOwned {
			pFlags |= 1 << 5
		}
		if p.NightVision {
			pFlags |= 1 << 6
		}
		w.buf = append(w.buf, pFlags)
		w.intVal(p.Life)
		w.intVal(p.Kills)
		w.intVal(p.Deaths)
		w.intVal(p.Stamina)
		w.intVal(p.VelocityModifier)
		w.intPtr(p.FlashlightCharge)
		w.varint(p.DeathAt)
		w.intVal(p.DeathHitgroup)
		w.intVal(p.DeathVX)
		w.intVal(p.DeathVY)
		w.intVal(p.DeathVZ)
		w.intPtr(p.X)
		w.intPtr(p.Y)
		w.intPtr(p.Z)
		w.intPtr(p.VX)
		w.intPtr(p.VY)
		w.intPtr(p.VZ)
		w.intPtr(p.RemX)
		w.intPtr(p.RemY)
		w.intPtr(p.RemZ)
		w.boolVal(p.Input != nil)
		if p.Input != nil {
			w.inputVal(*p.Input)
		}
		w.boolVal(p.Previous != nil)
		if p.Previous != nil {
			w.inputVal(*p.Previous)
		}
		w.intPtr(p.Yaw)
		w.intPtr(p.Pitch)
		w.intPtr(p.Health)
		w.intPtr(p.Armor)
		w.intPtr(p.Money)
		w.boolPtr(p.Helmet)
		w.boolPtr(p.Defuser)
		w.str(p.Weapon)
		w.intPtr(p.Ammo)
		w.intPtr(p.Reserve)
		w.uvarint(uint64(len(p.Inventory)))
		for _, item := range p.Inventory {
			w.weaponState(item)
		}
		w.intPtr(p.WaterLevel)
		w.varint(p.ReceivedSeq)
		w.varint(p.AppliedSeq)
		w.varint(p.NextAttack)
		w.intVal(p.RecoilYaw)
		w.intVal(p.RecoilPitch)
		w.varint(p.FlashUntil)
		w.intVal(p.FlashStrength)
		w.str(p.Action)
		w.varint(p.ActionSince)
	}
	w.uvarint(uint64(len(v.Hostages)))
	for _, h := range v.Hostages {
		w.intVal(h.ID)
		w.intVal(h.X)
		w.intVal(h.Y)
		w.intVal(h.Z)
		w.intVal(h.Health)
		w.intVal(h.Following)
		w.boolVal(h.Rescued)
		w.boolVal(h.Touched)
	}
	w.uvarint(uint64(len(v.Grenades)))
	for _, g := range v.Grenades {
		w.intVal(g.ID)
		w.intVal(g.Owner)
		w.str(g.Kind)
		w.intVal(g.X)
		w.intVal(g.Y)
		w.intVal(g.Z)
		w.intVal(g.VX)
		w.intVal(g.VY)
		w.intVal(g.VZ)
		w.varint(g.ExplodesAt)
		w.varint(g.ExpiresAt)
		w.boolVal(g.Active)
	}
	w.uvarint(uint64(len(v.Drops)))
	for _, d := range v.Drops {
		w.intVal(d.ID)
		w.intVal(d.X)
		w.intVal(d.Y)
		w.intVal(d.Z)
		w.weaponState(d.Weapon)
		w.varint(d.Frame)
		w.intVal(d.SpawnID)
		w.intVal(d.Remaining)
		w.intVal(d.Yaw)
		w.intVal(d.VX)
		w.intVal(d.VY)
		w.intVal(d.VZ)
		w.boolVal(d.Moving)
	}
	if v.Brushes != nil {
		brushes := *v.Brushes
		w.uvarint(uint64(len(brushes)))
		for _, b := range brushes {
			w.intVal(b.ID)
			w.boolVal(b.Open)
			w.intVal(b.Health)
			w.intVal(b.Progress)
			w.boolVal(b.Opening)
			w.varint(b.OpenedAt)
			w.intVal(b.Direction)
		}
	}
	return w.buf
}

type binReader struct {
	buf []byte
	pos int
	ok  bool
}

func (r *binReader) uvarint() uint64 {
	if !r.ok {
		return 0
	}
	v, n := binary.Uvarint(r.buf[r.pos:])
	if n <= 0 {
		r.ok = false
		return 0
	}
	r.pos += n
	return v
}

func (r *binReader) varint() int64 {
	if !r.ok {
		return 0
	}
	v, n := binary.Varint(r.buf[r.pos:])
	if n <= 0 {
		r.ok = false
		return 0
	}
	r.pos += n
	return v
}

func (r *binReader) intVal() int {
	return int(r.varint())
}

func (r *binReader) byteVal() byte {
	if !r.ok || r.pos >= len(r.buf) {
		r.ok = false
		return 0
	}
	v := r.buf[r.pos]
	r.pos++
	return v
}

func (r *binReader) boolVal() bool {
	v := r.byteVal()
	if v > 1 {
		r.ok = false
	}
	return v == 1
}

func (r *binReader) str() string {
	n := r.uvarint()
	if !r.ok || n > uint64(len(r.buf)-r.pos) {
		r.ok = false
		return ""
	}
	s := string(r.buf[r.pos : r.pos+int(n)])
	r.pos += int(n)
	return s
}

func (r *binReader) intPtr() *int {
	if !r.boolVal() {
		return nil
	}
	v := r.intVal()
	return &v
}

func (r *binReader) boolPtr() *bool {
	if !r.boolVal() {
		return nil
	}
	v := r.boolVal()
	return &v
}

func (r *binReader) inputVal() engine.Input {
	v := engine.Input{
		Seq:       r.varint(),
		Life:      r.intVal(),
		ViewFrame: r.varint(),
		MoveX:     r.intVal(),
		MoveY:     r.intVal(),
		Yaw:       r.intVal(),
		Pitch:     r.intVal(),
	}
	flags := r.uvarint()
	v.Fire = flags&(1<<0) != 0
	v.Secondary = flags&(1<<1) != 0
	v.Jump = flags&(1<<2) != 0
	v.Crouch = flags&(1<<3) != 0
	v.Walk = flags&(1<<4) != 0
	v.Reload = flags&(1<<5) != 0
	v.Use = flags&(1<<6) != 0
	v.Drop = flags&(1<<7) != 0
	v.Flashlight = flags&(1<<8) != 0
	v.NightVision = flags&(1<<9) != 0
	v.Select = r.str()
	v.QueuedFrame = r.varint()
	return v
}

func (r *binReader) weaponState() engine.WeaponState {
	v := engine.WeaponState{
		ID:      r.str(),
		Ammo:    r.intVal(),
		Reserve: r.intVal(),
	}
	flags := r.byteVal()
	v.Silenced = flags&1 != 0
	v.Burst = flags&2 != 0
	v.AccuracyInitialized = flags&4 != 0
	v.DelayFire = flags&8 != 0
	v.Zoom = r.intVal()
	v.ResumeZoom = r.intVal()
	v.ReloadUntil = r.varint()
	v.Shots = r.intVal()
	v.LastShot = r.varint()
	v.BurstLeft = r.intVal()
	v.BurstSpread = r.intVal()
	v.BurstAt = r.varint()
	v.Accuracy = r.intVal()
	v.NextShotUS = r.varint()
	v.KickDirection = r.intVal()
	v.DecreaseShotsAt = r.varint()
	return v
}

func decodeViewBinary(raw []byte) (View, bool) {
	r := binReader{buf: raw, ok: true}
	v := View{
		Schema:      r.intVal(),
		Epoch:       r.str(),
		ServerAt:    r.varint(),
		StartAt:     r.varint(),
		Frame:       r.varint(),
		MapID:       r.str(),
		RulesSHA256: r.str(),
		Events:      []EventView{},
	}
	v.Options.Map = r.str()
	v.Options.RoundSeconds = r.intVal()
	v.Options.MaxRounds = r.intVal()
	teamCount := r.uvarint()
	if !r.ok || teamCount > 16 {
		return View{}, false
	}
	v.Options.Teams = make([]string, teamCount)
	for i := range v.Options.Teams {
		v.Options.Teams[i] = r.str()
	}
	charCount := r.uvarint()
	if !r.ok || charCount > 16 {
		return View{}, false
	}
	v.Options.Characters = make([]string, charCount)
	for i := range v.Options.Characters {
		v.Options.Characters[i] = r.str()
	}
	v.Options.FriendlyFire = r.boolVal()
	v.EventID = r.varint()
	v.Round = r.intVal()
	v.Phase = r.str()
	v.PhaseEndsAt = r.varint()
	v.BuyEndsAt = r.varint()
	v.TeamScores[0] = r.intVal()
	v.TeamScores[1] = r.intVal()
	v.Bomb = engine.Bomb{
		Carrier:    r.intVal(),
		Planted:    r.boolVal(),
		Dropped:    r.boolVal(),
		X:          r.intVal(),
		Y:          r.intVal(),
		Z:          r.intVal(),
		ExplodesAt: r.varint(),
		Defuser:    r.intVal(),
		DefuseAt:   r.varint(),
		PickupAt:   r.varint(),
	}
	v.BombCue = r.intVal()
	v.You = r.intVal()
	flags := r.byteVal()
	v.BuyZone = flags&(1<<0) != 0
	v.PlantZone = flags&(1<<1) != 0
	v.BuyAllowed = flags&(1<<2) != 0
	v.Finished = flags&(1<<3) != 0
	v.CanAct = flags&(1<<4) != 0
	v.CatchingUp = flags&(1<<5) != 0
	hasBrushes := flags&(1<<6) != 0
	playerCount := r.uvarint()
	if !r.ok || playerCount > 16 {
		return View{}, false
	}
	v.Players = make([]PlayerView, playerCount)
	for i := range v.Players {
		p := PlayerView{
			Seat:      r.intVal(),
			Team:      r.str(),
			Character: r.str(),
		}
		pFlags := r.byteVal()
		p.Alive = pFlags&(1<<0) != 0
		p.Visible = pFlags&(1<<1) != 0
		p.Crouch = pFlags&(1<<2) != 0
		p.Grounded = pFlags&(1<<3) != 0
		p.Flashlight = pFlags&(1<<4) != 0
		p.NightVisionOwned = pFlags&(1<<5) != 0
		p.NightVision = pFlags&(1<<6) != 0
		p.Life = r.intVal()
		p.Kills = r.intVal()
		p.Deaths = r.intVal()
		p.Stamina = r.intVal()
		p.VelocityModifier = r.intVal()
		p.FlashlightCharge = r.intPtr()
		p.DeathAt = r.varint()
		p.DeathHitgroup = r.intVal()
		p.DeathVX = r.intVal()
		p.DeathVY = r.intVal()
		p.DeathVZ = r.intVal()
		p.X = r.intPtr()
		p.Y = r.intPtr()
		p.Z = r.intPtr()
		p.VX = r.intPtr()
		p.VY = r.intPtr()
		p.VZ = r.intPtr()
		p.RemX = r.intPtr()
		p.RemY = r.intPtr()
		p.RemZ = r.intPtr()
		if r.boolVal() {
			inp := r.inputVal()
			p.Input = &inp
		}
		if r.boolVal() {
			prev := r.inputVal()
			p.Previous = &prev
		}
		p.Yaw = r.intPtr()
		p.Pitch = r.intPtr()
		p.Health = r.intPtr()
		p.Armor = r.intPtr()
		p.Money = r.intPtr()
		p.Helmet = r.boolPtr()
		p.Defuser = r.boolPtr()
		p.Weapon = r.str()
		p.Ammo = r.intPtr()
		p.Reserve = r.intPtr()
		invCount := r.uvarint()
		if !r.ok || invCount > maxStreamCursorInventory {
			return View{}, false
		}
		if invCount > 0 {
			p.Inventory = make([]engine.WeaponState, invCount)
			for j := range p.Inventory {
				p.Inventory[j] = r.weaponState()
			}
		}
		p.WaterLevel = r.intPtr()
		p.ReceivedSeq = r.varint()
		p.AppliedSeq = r.varint()
		p.NextAttack = r.varint()
		p.RecoilYaw = r.intVal()
		p.RecoilPitch = r.intVal()
		p.FlashUntil = r.varint()
		p.FlashStrength = r.intVal()
		p.Action = r.str()
		p.ActionSince = r.varint()
		v.Players[i] = p
	}
	hostageCount := r.uvarint()
	if !r.ok || hostageCount > 256 {
		return View{}, false
	}
	v.Hostages = make([]engine.Hostage, hostageCount)
	for i := range v.Hostages {
		v.Hostages[i] = engine.Hostage{
			ID:        r.intVal(),
			X:         r.intVal(),
			Y:         r.intVal(),
			Z:         r.intVal(),
			Health:    r.intVal(),
			Following: r.intVal(),
			Rescued:   r.boolVal(),
			Touched:   r.boolVal(),
		}
	}
	grenadeCount := r.uvarint()
	if !r.ok || grenadeCount > 512 {
		return View{}, false
	}
	v.Grenades = make([]engine.Grenade, grenadeCount)
	for i := range v.Grenades {
		v.Grenades[i] = engine.Grenade{
			ID:         r.intVal(),
			Owner:      r.intVal(),
			Kind:       r.str(),
			X:          r.intVal(),
			Y:          r.intVal(),
			Z:          r.intVal(),
			VX:         r.intVal(),
			VY:         r.intVal(),
			VZ:         r.intVal(),
			ExplodesAt: r.varint(),
			ExpiresAt:  r.varint(),
			Active:     r.boolVal(),
		}
	}
	dropCount := r.uvarint()
	if !r.ok || dropCount > 512 {
		return View{}, false
	}
	v.Drops = make([]engine.Drop, dropCount)
	for i := range v.Drops {
		v.Drops[i] = engine.Drop{
			ID:        r.intVal(),
			X:         r.intVal(),
			Y:         r.intVal(),
			Z:         r.intVal(),
			Weapon:    r.weaponState(),
			Frame:     r.varint(),
			SpawnID:   r.intVal(),
			Remaining: r.intVal(),
			Yaw:       r.intVal(),
			VX:        r.intVal(),
			VY:        r.intVal(),
			VZ:        r.intVal(),
			Moving:    r.boolVal(),
		}
	}
	if hasBrushes {
		brushCount := r.uvarint()
		if !r.ok || brushCount > 1024 {
			return View{}, false
		}
		brushes := make([]engine.BrushState, brushCount)
		for i := range brushes {
			brushes[i] = engine.BrushState{
				ID:        r.intVal(),
				Open:      r.boolVal(),
				Health:    r.intVal(),
				Progress:  r.intVal(),
				Opening:   r.boolVal(),
				OpenedAt:  r.varint(),
				Direction: r.intVal(),
			}
		}
		v.Brushes = &brushes
	}
	if !r.ok || r.pos != len(r.buf) {
		return View{}, false
	}
	return v, true
}

func readStreamCursorView(raw string, seat int) (streamCursor, bool) {
	value := streamCursor{}
	if raw == "" || len(raw) > maxStreamCursorBytes {
		return value, false
	}
	parts := strings.Split(raw, ":")
	if len(parts) != 10 || len(parts[0]) != 24 || len(parts[4]) != 64 || (parts[5] != "0" && parts[5] != "1") || (parts[6] != "0" && parts[6] != "1") {
		return value, false
	}
	if _, err := hex.DecodeString(parts[4]); err != nil {
		return value, false
	}
	frame, frameErr := strconv.ParseInt(parts[1], 10, 64)
	eventID, eventErr := strconv.ParseInt(parts[2], 10, 64)
	round, roundErr := strconv.Atoi(parts[3])
	cursorSeat, seatErr := strconv.Atoi(parts[7])
	if frameErr != nil || eventErr != nil || roundErr != nil || seatErr != nil || cursorSeat != seat || frame < 0 || eventID < 0 || round < 1 {
		return value, false
	}
	body, err := base64.RawStdEncoding.DecodeString(parts[8])
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(body)) != parts[9] {
		return value, false
	}
	decoded, ok := decodeViewBinary(body)
	if !ok || decoded.Schema != 1 || decoded.Epoch != parts[0] || decoded.Frame != frame || decoded.EventID != eventID || decoded.Round != round || decoded.You != seat {
		return streamCursor{}, false
	}
	value.Header = strings.Join(parts[:8], ":")
	value.Epoch = decoded.Epoch
	value.Frame = frame
	value.EventID = eventID
	value.Round = round
	value.View = decoded
	return value, true
}

func readStreamCursor(raw string, seat int) (streamCursor, bool) {
	value, ok := readStreamCursorView(raw, seat)
	if !ok {
		return streamCursor{}, false
	}
	object, err := baselineObject(value.View)
	if err != nil {
		return streamCursor{}, false
	}
	value.Object = object
	return value, true
}

func makeStreamCursorView(view View, brushDigest string) (string, error) {
	for _, p := range view.Players {
		if len(p.Inventory) > maxStreamCursorInventory {
			return "recover", nil
		}
	}
	view.Events, view.Recover = []EventView{}, false
	body := encodeViewBinary(view)
	canAct, catchingUp := 0, 0
	if view.CanAct {
		canAct = 1
	}
	if view.CatchingUp {
		catchingUp = 1
	}
	cursor := fmt.Sprintf("%s:%d:%d:%d:%s:%d:%d:%d:%s:%x", view.Epoch, view.Frame, view.EventID, view.Round, brushDigest, canAct, catchingUp, view.You, base64.RawStdEncoding.EncodeToString(body), sha256.Sum256(body))
	if len(cursor) > maxStreamCursorBytes {
		return "recover", nil
	}
	return cursor, nil
}

func baselineObject(value View) (map[string]json.RawMessage, error) {
	value.Events, value.Recover = []EventView{}, false
	raw, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	var object map[string]json.RawMessage
	if err = json.Unmarshal(raw, &object); err != nil {
		return nil, err
	}
	return object, nil
}
