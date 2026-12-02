package cs16

import (
	"encoding/json"
	"slices"
	"sort"
	"strconv"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
)

type ObjectDelta struct {
	Values  map[string]json.RawMessage `json:"values,omitempty"`
	Remove  []string                   `json:"remove,omitempty"`
	Objects map[string]ObjectDelta     `json:"objects,omitempty"`
}

type EntityDelta struct {
	ID    int             `json:"id"`
	Full  json.RawMessage `json:"full,omitempty"`
	Patch *ObjectDelta    `json:"patch,omitempty"`
}

type CollectionDelta struct {
	Upsert []EntityDelta `json:"upsert,omitempty"`
	Remove []int         `json:"remove,omitempty"`
}

type DeltaView struct {
	Schema      int                        `json:"schema"`
	Epoch       string                     `json:"epoch"`
	BaseFrame   int64                      `json:"baseFrame"`
	BaseEventID int64                      `json:"baseEventId"`
	Frame       int64                      `json:"frame"`
	ServerAt    int64                      `json:"serverAt"`
	EventID     int64                      `json:"eventId"`
	Global      *ObjectDelta               `json:"global,omitempty"`
	Collections map[string]CollectionDelta `json:"collections,omitempty"`
	Events      []EventView                `json:"events"`
}

var (
	rawTrue  = json.RawMessage("true")
	rawFalse = json.RawMessage("false")
)

func rawInt(v int) json.RawMessage {
	return json.RawMessage(strconv.AppendInt(make([]byte, 0, 12), int64(v), 10))
}

func rawInt64(v int64) json.RawMessage {
	return json.RawMessage(strconv.AppendInt(make([]byte, 0, 20), v, 10))
}

func rawBool(v bool) json.RawMessage {
	if v {
		return rawTrue
	}
	return rawFalse
}

func rawAny(v any) (json.RawMessage, error) {
	b, err := json.Marshal(v)
	return json.RawMessage(b), err
}

func (d *ObjectDelta) set(key string, val json.RawMessage) {
	if d.Values == nil {
		d.Values = make(map[string]json.RawMessage, 8)
	}
	d.Values[key] = val
}

func (d *ObjectDelta) del(key string) {
	d.Remove = append(d.Remove, key)
}

func (d *ObjectDelta) obj(key string, nested ObjectDelta) {
	if emptyObjectDelta(nested) {
		return
	}
	if d.Objects == nil {
		d.Objects = make(map[string]ObjectDelta, 2)
	}
	d.Objects[key] = nested
}

func (d *ObjectDelta) finalize() *ObjectDelta {
	if emptyObjectDelta(*d) {
		return nil
	}
	if len(d.Remove) > 1 {
		sort.Strings(d.Remove)
	}
	return d
}

func (d *ObjectDelta) diffInt(key string, before, after int) {
	if before != after {
		d.set(key, rawInt(after))
	}
}

func (d *ObjectDelta) diffOmitInt(key string, before, after int) {
	if before == after {
		return
	}
	if after == 0 {
		d.del(key)
	} else {
		d.set(key, rawInt(after))
	}
}

func (d *ObjectDelta) diffInt64(key string, before, after int64) {
	if before != after {
		d.set(key, rawInt64(after))
	}
}

func (d *ObjectDelta) diffOmitInt64(key string, before, after int64) {
	if before == after {
		return
	}
	if after == 0 {
		d.del(key)
	} else {
		d.set(key, rawInt64(after))
	}
}

func (d *ObjectDelta) diffBool(key string, before, after bool) {
	if before != after {
		d.set(key, rawBool(after))
	}
}

func (d *ObjectDelta) diffOmitBool(key string, before, after bool) {
	if before == after {
		return
	}
	if !after {
		d.del(key)
	} else {
		d.set(key, rawTrue)
	}
}

func (d *ObjectDelta) diffString(key string, before, after string) error {
	if before == after {
		return nil
	}
	raw, err := rawAny(after)
	if err != nil {
		return err
	}
	d.set(key, raw)
	return nil
}

func (d *ObjectDelta) diffOmitString(key string, before, after string) error {
	if before == after {
		return nil
	}
	if after == "" {
		d.del(key)
		return nil
	}
	raw, err := rawAny(after)
	if err != nil {
		return err
	}
	d.set(key, raw)
	return nil
}

func (d *ObjectDelta) diffIntPtr(key string, before, after *int) {
	if before == nil && after == nil {
		return
	}
	if after == nil {
		d.del(key)
		return
	}
	if before == nil || *before != *after {
		d.set(key, rawInt(*after))
	}
}

func (d *ObjectDelta) diffBoolPtr(key string, before, after *bool) {
	if before == nil && after == nil {
		return
	}
	if after == nil {
		d.del(key)
		return
	}
	if before == nil || *before != *after {
		d.set(key, rawBool(*after))
	}
}

func emptyObjectDelta(value ObjectDelta) bool {
	return len(value.Values) == 0 && len(value.Remove) == 0 && len(value.Objects) == 0
}

func diffInput(before, after engine.Input) (ObjectDelta, error) {
	var d ObjectDelta
	d.diffInt64("seq", before.Seq, after.Seq)
	d.diffInt("life", before.Life, after.Life)
	d.diffInt64("viewFrame", before.ViewFrame, after.ViewFrame)
	d.diffInt("moveX", before.MoveX, after.MoveX)
	d.diffInt("moveY", before.MoveY, after.MoveY)
	d.diffInt("yaw", before.Yaw, after.Yaw)
	d.diffInt("pitch", before.Pitch, after.Pitch)
	d.diffBool("fire", before.Fire, after.Fire)
	d.diffBool("secondary", before.Secondary, after.Secondary)
	d.diffBool("jump", before.Jump, after.Jump)
	d.diffBool("crouch", before.Crouch, after.Crouch)
	d.diffBool("walk", before.Walk, after.Walk)
	d.diffBool("reload", before.Reload, after.Reload)
	d.diffBool("use", before.Use, after.Use)
	d.diffBool("drop", before.Drop, after.Drop)
	d.diffOmitBool("flashlight", before.Flashlight, after.Flashlight)
	d.diffOmitBool("nightVision", before.NightVision, after.NightVision)
	if err := d.diffOmitString("select", before.Select, after.Select); err != nil {
		return d, err
	}
	d.diffOmitInt64("queuedFrame", before.QueuedFrame, after.QueuedFrame)
	if len(d.Remove) > 1 {
		sort.Strings(d.Remove)
	}
	return d, nil
}

func diffInputPtr(d *ObjectDelta, key string, before, after *engine.Input) error {
	if before == nil && after == nil {
		return nil
	}
	if after == nil {
		d.del(key)
		return nil
	}
	if before == nil {
		raw, err := rawAny(after)
		if err != nil {
			return err
		}
		d.set(key, raw)
		return nil
	}
	nested, err := diffInput(*before, *after)
	if err != nil {
		return err
	}
	d.obj(key, nested)
	return nil
}

func diffBomb(before, after engine.Bomb) ObjectDelta {
	var d ObjectDelta
	d.diffInt("carrier", before.Carrier, after.Carrier)
	d.diffBool("planted", before.Planted, after.Planted)
	d.diffBool("dropped", before.Dropped, after.Dropped)
	d.diffInt("x", before.X, after.X)
	d.diffInt("y", before.Y, after.Y)
	d.diffInt("z", before.Z, after.Z)
	d.diffInt64("explodesAt", before.ExplodesAt, after.ExplodesAt)
	d.diffInt("defuser", before.Defuser, after.Defuser)
	d.diffInt64("defuseAt", before.DefuseAt, after.DefuseAt)
	d.diffOmitInt64("pickupAt", before.PickupAt, after.PickupAt)
	if len(d.Remove) > 1 {
		sort.Strings(d.Remove)
	}
	return d
}

func diffOptions(before, after engine.Options) (ObjectDelta, error) {
	var d ObjectDelta
	if err := d.diffString("map", before.Map, after.Map); err != nil {
		return d, err
	}
	d.diffInt("roundSeconds", before.RoundSeconds, after.RoundSeconds)
	d.diffInt("maxRounds", before.MaxRounds, after.MaxRounds)
	if !slices.Equal(before.Teams, after.Teams) {
		raw, err := rawAny(after.Teams)
		if err != nil {
			return d, err
		}
		d.set("teams", raw)
	}
	if !slices.Equal(before.Characters, after.Characters) {
		raw, err := rawAny(after.Characters)
		if err != nil {
			return d, err
		}
		d.set("characters", raw)
	}
	d.diffBool("friendlyFire", before.FriendlyFire, after.FriendlyFire)
	return d, nil
}

func diffWeaponState(before, after engine.WeaponState) (ObjectDelta, error) {
	var d ObjectDelta
	if err := d.diffString("id", before.ID, after.ID); err != nil {
		return d, err
	}
	d.diffInt("ammo", before.Ammo, after.Ammo)
	d.diffInt("reserve", before.Reserve, after.Reserve)
	d.diffBool("silenced", before.Silenced, after.Silenced)
	d.diffBool("burst", before.Burst, after.Burst)
	d.diffInt("zoom", before.Zoom, after.Zoom)
	d.diffOmitInt("resumeZoom", before.ResumeZoom, after.ResumeZoom)
	d.diffInt64("reloadUntil", before.ReloadUntil, after.ReloadUntil)
	d.diffInt("shots", before.Shots, after.Shots)
	d.diffInt64("lastShot", before.LastShot, after.LastShot)
	d.diffInt("burstLeft", before.BurstLeft, after.BurstLeft)
	d.diffInt("burstSpread", before.BurstSpread, after.BurstSpread)
	d.diffInt64("burstAt", before.BurstAt, after.BurstAt)
	d.diffInt("accuracy", before.Accuracy, after.Accuracy)
	d.diffBool("accuracyInitialized", before.AccuracyInitialized, after.AccuracyInitialized)
	d.diffInt64("nextShotUs", before.NextShotUS, after.NextShotUS)
	d.diffInt("kickDirection", before.KickDirection, after.KickDirection)
	d.diffOmitBool("delayFire", before.DelayFire, after.DelayFire)
	d.diffOmitInt64("decreaseShotsAt", before.DecreaseShotsAt, after.DecreaseShotsAt)
	if len(d.Remove) > 1 {
		sort.Strings(d.Remove)
	}
	return d, nil
}

func diffPlayer(before, after PlayerView) (*ObjectDelta, error) {
	var d ObjectDelta
	d.diffOmitInt("stamina", before.Stamina, after.Stamina)
	d.diffOmitInt("velocityModifier", before.VelocityModifier, after.VelocityModifier)
	d.diffOmitBool("flashlight", before.Flashlight, after.Flashlight)
	d.diffIntPtr("flashlightCharge", before.FlashlightCharge, after.FlashlightCharge)
	d.diffOmitBool("nightVisionOwned", before.NightVisionOwned, after.NightVisionOwned)
	d.diffOmitBool("nightVision", before.NightVision, after.NightVision)
	d.diffOmitInt64("deathAt", before.DeathAt, after.DeathAt)
	d.diffOmitInt("deathHitgroup", before.DeathHitgroup, after.DeathHitgroup)
	d.diffOmitInt("deathVX", before.DeathVX, after.DeathVX)
	d.diffOmitInt("deathVY", before.DeathVY, after.DeathVY)
	d.diffOmitInt("deathVZ", before.DeathVZ, after.DeathVZ)
	d.diffInt("seat", before.Seat, after.Seat)
	if err := d.diffString("team", before.Team, after.Team); err != nil {
		return nil, err
	}
	if err := d.diffString("character", before.Character, after.Character); err != nil {
		return nil, err
	}
	d.diffBool("alive", before.Alive, after.Alive)
	d.diffInt("life", before.Life, after.Life)
	d.diffBool("visible", before.Visible, after.Visible)
	d.diffIntPtr("x", before.X, after.X)
	d.diffIntPtr("y", before.Y, after.Y)
	d.diffIntPtr("z", before.Z, after.Z)
	d.diffIntPtr("vx", before.VX, after.VX)
	d.diffIntPtr("vy", before.VY, after.VY)
	d.diffIntPtr("vz", before.VZ, after.VZ)
	d.diffIntPtr("remX", before.RemX, after.RemX)
	d.diffIntPtr("remY", before.RemY, after.RemY)
	d.diffIntPtr("remZ", before.RemZ, after.RemZ)
	if err := diffInputPtr(&d, "input", before.Input, after.Input); err != nil {
		return nil, err
	}
	if err := diffInputPtr(&d, "previous", before.Previous, after.Previous); err != nil {
		return nil, err
	}
	d.diffIntPtr("yaw", before.Yaw, after.Yaw)
	d.diffIntPtr("pitch", before.Pitch, after.Pitch)
	d.diffIntPtr("health", before.Health, after.Health)
	d.diffIntPtr("armor", before.Armor, after.Armor)
	d.diffIntPtr("money", before.Money, after.Money)
	d.diffBoolPtr("helmet", before.Helmet, after.Helmet)
	d.diffBoolPtr("defuser", before.Defuser, after.Defuser)
	if err := d.diffOmitString("weapon", before.Weapon, after.Weapon); err != nil {
		return nil, err
	}
	d.diffIntPtr("ammo", before.Ammo, after.Ammo)
	d.diffIntPtr("reserve", before.Reserve, after.Reserve)
	if !slices.Equal(before.Inventory, after.Inventory) {
		if len(after.Inventory) == 0 {
			d.del("inventory")
		} else {
			raw, err := rawAny(after.Inventory)
			if err != nil {
				return nil, err
			}
			d.set("inventory", raw)
		}
	}
	d.diffInt("kills", before.Kills, after.Kills)
	d.diffInt("deaths", before.Deaths, after.Deaths)
	d.diffBool("crouch", before.Crouch, after.Crouch)
	d.diffBool("grounded", before.Grounded, after.Grounded)
	d.diffIntPtr("waterLevel", before.WaterLevel, after.WaterLevel)
	d.diffInt64("receivedSeq", before.ReceivedSeq, after.ReceivedSeq)
	d.diffInt64("appliedSeq", before.AppliedSeq, after.AppliedSeq)
	d.diffOmitInt64("nextAttack", before.NextAttack, after.NextAttack)
	d.diffOmitInt("recoilYaw", before.RecoilYaw, after.RecoilYaw)
	d.diffOmitInt("recoilPitch", before.RecoilPitch, after.RecoilPitch)
	d.diffOmitInt64("flashUntil", before.FlashUntil, after.FlashUntil)
	d.diffOmitInt("flashStrength", before.FlashStrength, after.FlashStrength)
	if err := d.diffOmitString("action", before.Action, after.Action); err != nil {
		return nil, err
	}
	d.diffOmitInt64("actionSince", before.ActionSince, after.ActionSince)
	return d.finalize(), nil
}

func diffHostage(before, after engine.Hostage) *ObjectDelta {
	var d ObjectDelta
	d.diffInt("x", before.X, after.X)
	d.diffInt("y", before.Y, after.Y)
	d.diffInt("z", before.Z, after.Z)
	d.diffInt("health", before.Health, after.Health)
	d.diffInt("following", before.Following, after.Following)
	d.diffBool("rescued", before.Rescued, after.Rescued)
	d.diffOmitBool("touched", before.Touched, after.Touched)
	return d.finalize()
}

func diffGrenade(before, after engine.Grenade) (*ObjectDelta, error) {
	var d ObjectDelta
	d.diffInt("owner", before.Owner, after.Owner)
	if err := d.diffString("kind", before.Kind, after.Kind); err != nil {
		return nil, err
	}
	d.diffInt("x", before.X, after.X)
	d.diffInt("y", before.Y, after.Y)
	d.diffInt("z", before.Z, after.Z)
	d.diffInt("vx", before.VX, after.VX)
	d.diffInt("vy", before.VY, after.VY)
	d.diffInt("vz", before.VZ, after.VZ)
	d.diffInt64("explodesAt", before.ExplodesAt, after.ExplodesAt)
	d.diffInt64("expiresAt", before.ExpiresAt, after.ExpiresAt)
	d.diffBool("active", before.Active, after.Active)
	return d.finalize(), nil
}

func diffDrop(before, after engine.Drop) (*ObjectDelta, error) {
	var d ObjectDelta
	d.diffInt("x", before.X, after.X)
	d.diffInt("y", before.Y, after.Y)
	d.diffInt("z", before.Z, after.Z)
	weapon, err := diffWeaponState(before.Weapon, after.Weapon)
	if err != nil {
		return nil, err
	}
	d.obj("weapon", weapon)
	d.diffInt64("frame", before.Frame, after.Frame)
	d.diffOmitInt("spawnId", before.SpawnID, after.SpawnID)
	d.diffOmitInt("remaining", before.Remaining, after.Remaining)
	d.diffOmitInt("yaw", before.Yaw, after.Yaw)
	d.diffOmitInt("vx", before.VX, after.VX)
	d.diffOmitInt("vy", before.VY, after.VY)
	d.diffOmitInt("vz", before.VZ, after.VZ)
	d.diffOmitBool("moving", before.Moving, after.Moving)
	return d.finalize(), nil
}

func diffBrush(before, after engine.BrushState) *ObjectDelta {
	var d ObjectDelta
	d.diffBool("open", before.Open, after.Open)
	d.diffInt("health", before.Health, after.Health)
	d.diffInt("progress", before.Progress, after.Progress)
	d.diffBool("opening", before.Opening, after.Opening)
	d.diffInt64("openedAt", before.OpenedAt, after.OpenedAt)
	d.diffOmitInt("direction", before.Direction, after.Direction)
	return d.finalize()
}

func diffPlayers(before, after []PlayerView) (CollectionDelta, error) {
	var out CollectionDelta
	beforeIdx := make(map[int]int, len(before))
	for i, p := range before {
		beforeIdx[p.Seat] = i
	}
	afterSeen := make(map[int]bool, len(after))
	for _, p := range after {
		afterSeen[p.Seat] = true
		idx, exists := beforeIdx[p.Seat]
		if !exists || before[idx].Life != p.Life || before[idx].Visible != p.Visible {
			raw, err := rawAny(p)
			if err != nil {
				return out, err
			}
			out.Upsert = append(out.Upsert, EntityDelta{ID: p.Seat, Full: raw})
			continue
		}
		patch, err := diffPlayer(before[idx], p)
		if err != nil {
			return out, err
		}
		if patch != nil {
			out.Upsert = append(out.Upsert, EntityDelta{ID: p.Seat, Patch: patch})
		}
	}
	for _, p := range before {
		if !afterSeen[p.Seat] {
			out.Remove = append(out.Remove, p.Seat)
		}
	}
	return out, nil
}

func diffHostages(before, after []engine.Hostage) (CollectionDelta, error) {
	var out CollectionDelta
	if len(before) == 0 && len(after) == 0 {
		return out, nil
	}
	beforeIdx := make(map[int]int, len(before))
	for i, h := range before {
		beforeIdx[h.ID] = i
	}
	afterSeen := make(map[int]bool, len(after))
	for _, h := range after {
		afterSeen[h.ID] = true
		idx, exists := beforeIdx[h.ID]
		if !exists {
			raw, err := rawAny(h)
			if err != nil {
				return out, err
			}
			out.Upsert = append(out.Upsert, EntityDelta{ID: h.ID, Full: raw})
			continue
		}
		if patch := diffHostage(before[idx], h); patch != nil {
			out.Upsert = append(out.Upsert, EntityDelta{ID: h.ID, Patch: patch})
		}
	}
	for _, h := range before {
		if !afterSeen[h.ID] {
			out.Remove = append(out.Remove, h.ID)
		}
	}
	return out, nil
}

func diffGrenades(before, after []engine.Grenade) (CollectionDelta, error) {
	var out CollectionDelta
	if len(before) == 0 && len(after) == 0 {
		return out, nil
	}
	beforeIdx := make(map[int]int, len(before))
	for i, g := range before {
		beforeIdx[g.ID] = i
	}
	afterSeen := make(map[int]bool, len(after))
	for _, g := range after {
		afterSeen[g.ID] = true
		idx, exists := beforeIdx[g.ID]
		if !exists {
			raw, err := rawAny(g)
			if err != nil {
				return out, err
			}
			out.Upsert = append(out.Upsert, EntityDelta{ID: g.ID, Full: raw})
			continue
		}
		patch, err := diffGrenade(before[idx], g)
		if err != nil {
			return out, err
		}
		if patch != nil {
			out.Upsert = append(out.Upsert, EntityDelta{ID: g.ID, Patch: patch})
		}
	}
	for _, g := range before {
		if !afterSeen[g.ID] {
			out.Remove = append(out.Remove, g.ID)
		}
	}
	return out, nil
}

func diffDrops(before, after []engine.Drop) (CollectionDelta, error) {
	var out CollectionDelta
	if len(before) == 0 && len(after) == 0 {
		return out, nil
	}
	beforeIdx := make(map[int]int, len(before))
	for i, d := range before {
		beforeIdx[d.ID] = i
	}
	afterSeen := make(map[int]bool, len(after))
	for _, d := range after {
		afterSeen[d.ID] = true
		idx, exists := beforeIdx[d.ID]
		if !exists {
			raw, err := rawAny(d)
			if err != nil {
				return out, err
			}
			out.Upsert = append(out.Upsert, EntityDelta{ID: d.ID, Full: raw})
			continue
		}
		patch, err := diffDrop(before[idx], d)
		if err != nil {
			return out, err
		}
		if patch != nil {
			out.Upsert = append(out.Upsert, EntityDelta{ID: d.ID, Patch: patch})
		}
	}
	for _, d := range before {
		if !afterSeen[d.ID] {
			out.Remove = append(out.Remove, d.ID)
		}
	}
	return out, nil
}

func diffBrushes(beforePtr, afterPtr *[]engine.BrushState, reset bool) (CollectionDelta, error) {
	var out CollectionDelta
	var before, after []engine.BrushState
	if beforePtr != nil {
		before = *beforePtr
	}
	if afterPtr != nil {
		after = *afterPtr
	}
	if len(before) == 0 && len(after) == 0 {
		return out, nil
	}
	beforeIdx := make(map[int]int, len(before))
	for i, b := range before {
		beforeIdx[b.ID] = i
	}
	afterSeen := make(map[int]bool, len(after))
	for _, b := range after {
		afterSeen[b.ID] = true
		idx, exists := beforeIdx[b.ID]
		if reset || !exists {
			raw, err := rawAny(b)
			if err != nil {
				return out, err
			}
			out.Upsert = append(out.Upsert, EntityDelta{ID: b.ID, Full: raw})
			continue
		}
		if patch := diffBrush(before[idx], b); patch != nil {
			out.Upsert = append(out.Upsert, EntityDelta{ID: b.ID, Patch: patch})
		}
	}
	for _, b := range before {
		if !afterSeen[b.ID] {
			out.Remove = append(out.Remove, b.ID)
		}
	}
	return out, nil
}

func diffGlobal(before, after View) (*ObjectDelta, error) {
	var d ObjectDelta
	d.diffOmitBool("buyZone", before.BuyZone, after.BuyZone)
	d.diffOmitBool("plantZone", before.PlantZone, after.PlantZone)
	d.diffInt64("startAt", before.StartAt, after.StartAt)
	if err := d.diffString("mapId", before.MapID, after.MapID); err != nil {
		return nil, err
	}
	if err := d.diffString("rulesSHA256", before.RulesSHA256, after.RulesSHA256); err != nil {
		return nil, err
	}
	opts, err := diffOptions(before.Options, after.Options)
	if err != nil {
		return nil, err
	}
	d.obj("options", opts)
	d.diffInt("round", before.Round, after.Round)
	if err := d.diffString("phase", before.Phase, after.Phase); err != nil {
		return nil, err
	}
	d.diffInt64("phaseEndsAt", before.PhaseEndsAt, after.PhaseEndsAt)
	d.diffInt64("buyEndsAt", before.BuyEndsAt, after.BuyEndsAt)
	d.diffBool("buyAllowed", before.BuyAllowed, after.BuyAllowed)
	if before.TeamScores != after.TeamScores {
		raw, err := rawAny(after.TeamScores)
		if err != nil {
			return nil, err
		}
		d.set("teamScores", raw)
	}
	d.obj("bomb", diffBomb(before.Bomb, after.Bomb))
	d.diffOmitInt("bombCue", before.BombCue, after.BombCue)
	d.diffBool("finished", before.Finished, after.Finished)
	d.diffInt("you", before.You, after.You)
	d.diffBool("canAct", before.CanAct, after.CanAct)
	d.diffBool("catchingUp", before.CatchingUp, after.CatchingUp)
	return d.finalize(), nil
}

func fieldDeltaView(baseline streamCursor, current View) (DeltaView, error) {
	value := DeltaView{
		Schema:      2,
		Epoch:       current.Epoch,
		BaseFrame:   baseline.Frame,
		BaseEventID: baseline.EventID,
		Frame:       current.Frame,
		ServerAt:    current.ServerAt,
		EventID:     current.EventID,
		Events:      current.Events,
	}
	before := baseline.View
	addCollection := func(name string, change CollectionDelta) {
		if len(change.Upsert) == 0 && len(change.Remove) == 0 {
			return
		}
		if value.Collections == nil {
			value.Collections = make(map[string]CollectionDelta, 2)
		}
		value.Collections[name] = change
	}
	players, err := diffPlayers(before.Players, current.Players)
	if err != nil {
		return value, err
	}
	addCollection("players", players)
	hostages, err := diffHostages(before.Hostages, current.Hostages)
	if err != nil {
		return value, err
	}
	addCollection("hostages", hostages)
	grenades, err := diffGrenades(before.Grenades, current.Grenades)
	if err != nil {
		return value, err
	}
	addCollection("grenades", grenades)
	drops, err := diffDrops(before.Drops, current.Drops)
	if err != nil {
		return value, err
	}
	addCollection("drops", drops)
	brushes, err := diffBrushes(before.Brushes, current.Brushes, baseline.Round != current.Round)
	if err != nil {
		return value, err
	}
	addCollection("brushes", brushes)
	global, err := diffGlobal(before, current)
	if err != nil {
		return value, err
	}
	value.Global = global
	return value, nil
}
