package server

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
)

type controllerButton struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type controllerProfile struct {
	KeyboardAlt   map[string][]string                 `json:"keyboardAlt,omitempty"`
	Revision      int64                               `json:"revision"`
	Keyboard      map[string]string                   `json:"keyboard"`
	TurboHz       int                                 `json:"turboHz"`
	Gamepads      map[string]controllerGamepadProfile `json:"gamepads,omitempty"`
	GamepadDevice *string                             `json:"gamepadDevice,omitempty"`
}

type controllerGamepadBinding struct {
	Type      string `json:"type"`
	Index     *int   `json:"index"`
	Direction int    `json:"direction,omitempty"`
}
type controllerGamepadProfile struct {
	Deadzone float64                               `json:"deadzone"`
	Bindings map[string][]controllerGamepadBinding `json:"bindings"`
}

func validGamepadKey(key string) bool {
	kind, name, ok := strings.Cut(key, ":")
	return ok && (kind == "standard" || kind == "raw") && strings.TrimSpace(name) != "" && len(key) <= 1024 && strings.IndexFunc(key, func(r rune) bool { return r < 32 || r == 127 }) < 0
}

type controllerModel struct {
	KeyboardFallbacks map[string]string                     `json:"keyboardFallbacks,omitempty"`
	Continuous        []string                              `json:"continuous,omitempty"`
	GameID            string                                `json:"gameId,omitempty"`
	Layout            string                                `json:"layout"`
	StandardGamepad   map[string][]controllerGamepadBinding `json:"standardGamepad,omitempty"`
	TurboTargets      map[string]string                     `json:"turboTargets,omitempty"`
	legacyProfile     string
	ID                string             `json:"id"`
	Name              string             `json:"name"`
	Buttons           []controllerButton `json:"buttons"`
	Defaults          controllerProfile  `json:"defaults"`
}

// Models describe logical layouts, not game rules. Physical devices retain
// separate bindings within each user/model profile.
func controllerModels() []controllerModel {
	makeFC := func() controllerModel {
		buttons := []controllerButton{{"up", "上"}, {"down", "下"}, {"left", "左"}, {"right", "右"}, {"select", "选择（Select）"}, {"start", "开始（Start）"}, {"b", "B"}, {"a", "A"}, {"turboB", "Turbo B"}, {"turboA", "Turbo A"}}
		keys := map[string]string{"up": "KeyW", "down": "KeyS", "left": "KeyA", "right": "KeyD", "select": "KeyF", "start": "Space", "b": "KeyJ", "a": "KeyK", "turboB": "KeyU", "turboA": "KeyI"}
		return controllerModel{ID: "classic-2", Layout: "classic-2", Name: "经典双键（FC）", Buttons: buttons, Defaults: controllerProfile{Keyboard: keys, TurboHz: 10}}
	}
	md := controllerModel{
		ID: "md-6", Layout: "md-6", Name: "MD 六键手柄",
		Buttons: []controllerButton{{"up", "上"}, {"down", "下"}, {"left", "左"}, {"right", "右"}, {"mode", "模式（Mode）"}, {"start", "开始（Start）"}, {"x", "X"}, {"y", "Y"}, {"z", "Z"}, {"a", "A"}, {"b", "B"}, {"c", "C"}},
		Defaults: controllerProfile{TurboHz: 10, Keyboard: map[string]string{
			"up": "KeyW", "down": "KeyS", "left": "KeyA", "right": "KeyD", "mode": "KeyF", "start": "Space",
			"a": "KeyJ", "b": "KeyK", "c": "KeyL", "x": "KeyU", "y": "KeyI", "z": "KeyO",
		}},
	}
	md.StandardGamepad = map[string][]controllerGamepadBinding{}
	button := func(index int) controllerGamepadBinding {
		return controllerGamepadBinding{Type: "button", Index: &index}
	}
	axis := func(index, direction int) controllerGamepadBinding {
		return controllerGamepadBinding{Type: "axis", Index: &index, Direction: direction}
	}
	for name, index := range map[string]int{"a": 2, "b": 0, "c": 1, "x": 4, "y": 3, "z": 5, "mode": 8, "start": 9, "up": 12, "down": 13, "left": 14, "right": 15} {
		md.StandardGamepad[name] = []controllerGamepadBinding{button(index)}
	}
	md.StandardGamepad["up"] = append(md.StandardGamepad["up"], axis(1, -1))
	md.StandardGamepad["down"] = append(md.StandardGamepad["down"], axis(1, 1))
	md.StandardGamepad["left"] = append(md.StandardGamepad["left"], axis(0, -1))
	md.StandardGamepad["right"] = append(md.StandardGamepad["right"], axis(0, 1))
	return []controllerModel{makeFC(), md}
}

var controllerKeyCode = regexp.MustCompile(`^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Space|Enter|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Bracket(Left|Right)|Semicolon|Quote|Comma|Period|Slash|Backslash|Minus|Equal|Backquote|F([1-9]|1[0-2]))$`)

func validateControllerProfile(model controllerModel, p controllerProfile) error {
	if p.Revision < 0 || p.Revision > 1<<53-1 || p.TurboHz < 2 || p.TurboHz > 15 || len(p.Keyboard) != len(model.Buttons) {
		return errors.New("控制器配置不完整，连发速度应为每秒 2～15 次")
	}
	seen := map[string]bool{}
	for _, button := range model.Buttons {
		code, exists := p.Keyboard[button.ID]
		if !exists {
			return errors.New("控制器操作已更新，请重新读取设置")
		}
		if code == "" {
			continue
		}
		if !controllerKeyCode.MatchString(code) {
			return errors.New("请选择有效的键盘按键")
		}
		if seen[code] {
			return errors.New("每个按键只能对应一个操作")
		}
		seen[code] = true
	}
	device := ""
	if p.GamepadDevice != nil {
		device = *p.GamepadDevice
	}
	if len(p.Gamepads) > 16 || device != "" && device != "none" && !validGamepadKey(device) {
		return errors.New("手柄型号配置不正确，最多保存 16 种实体手柄")
	}
	allowed := map[string]bool{}
	for _, button := range model.Buttons {
		allowed[button.ID] = true
	}
	for action, codes := range p.KeyboardAlt {
		if !allowed[action] || len(codes) > 4 {
			return errors.New("键盘替代按键配置不正确")
		}
		for _, code := range codes {
			if !controllerKeyCode.MatchString(code) || seen[code] {
				return errors.New("每个键盘按键只能绑定一次")
			}
			seen[code] = true
		}
	}
	for key, pad := range p.Gamepads {
		if !validGamepadKey(key) || pad.Deadzone < 0.1 || pad.Deadzone > 0.8 || pad.Bindings == nil || len(pad.Bindings) > len(model.Buttons) {
			return errors.New("手柄配置不完整，摇杆死区应为 10%～80%")
		}
		used := map[struct {
			kind             string
			index, direction int
		}]bool{}
		for button, bindings := range pad.Bindings {
			if !allowed[button] || bindings == nil || len(bindings) > 4 {
				return errors.New("手柄逻辑按键或绑定数量不正确")
			}
			for _, binding := range bindings {
				if binding.Index == nil || *binding.Index < 0 {
					return errors.New("请选择有效的手柄按钮或轴")
				}
				switch binding.Type {
				case "button":
					if *binding.Index > 63 || binding.Direction != 0 {
						return errors.New("手柄按钮编号不正确")
					}
				case "axis":
					if *binding.Index > 15 || binding.Direction != 1 && binding.Direction != -1 {
						return errors.New("手柄轴或方向不正确")
					}
				default:
					return errors.New("手柄绑定类型不正确")
				}
				id := struct {
					kind             string
					index, direction int
				}{binding.Type, *binding.Index, binding.Direction}
				if used[id] {
					return errors.New("同一个手柄按钮或轴方向只能对应一个操作")
				}
				used[id] = true
			}
		}
	}
	return nil
}

func (s *Server) initControllerProfiles() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS controller_profiles (
user_id TEXT NOT NULL, model TEXT NOT NULL, settings BLOB NOT NULL,
revision INTEGER NOT NULL, PRIMARY KEY(user_id, model));`)
	return err
}

// Only missing actions identify an older model. Existing empty bindings remain
// intentional. This changes the decoded response, never the stored profile.
func normalizeStoredControllerProfile(model controllerModel, p controllerProfile) (controllerProfile, error) {
	if _, enabled := model.Defaults.Keyboard["ab"]; !enabled && model.Layout == "classic-2" && model.GameID != "" {
		delete(p.Keyboard, "ab")
		delete(p.KeyboardAlt, "ab")
		for _, pad := range p.Gamepads {
			delete(pad.Bindings, "ab")
		}
	}
	if len(p.Keyboard) == 0 && len(model.Buttons) > 0 {
		return p, validateControllerProfile(model, p)
	}
	missing := []string{}
	for _, action := range model.Buttons {
		if _, exists := p.Keyboard[action.ID]; !exists {
			missing = append(missing, action.ID)
			p.Keyboard[action.ID] = ""
		}
	}
	// Validate before using defaults: unknown actions, invalid input shapes and
	// conflicts in saved preferences must not be hidden by completion.
	if err := validateControllerProfile(model, p); err != nil || len(missing) == 0 {
		return p, err
	}
	usedKeys := map[string]bool{}
	for _, code := range p.Keyboard {
		usedKeys[code] = true
	}
	for _, codes := range p.KeyboardAlt {
		for _, code := range codes {
			usedKeys[code] = true
		}
	}
	for _, action := range missing {
		if code := model.Defaults.Keyboard[action]; code != "" && !usedKeys[code] {
			p.Keyboard[action], usedKeys[code] = code, true
		}
		if _, exists := p.KeyboardAlt[action]; !exists {
			for _, code := range model.Defaults.KeyboardAlt[action] {
				if !usedKeys[code] {
					if p.KeyboardAlt == nil {
						p.KeyboardAlt = map[string][]string{}
					}
					p.KeyboardAlt[action] = append(p.KeyboardAlt[action], code)
					usedKeys[code] = true
				}
			}
		}
	}
	type physicalInput struct {
		kind             string
		index, direction int
	}
	input := func(b controllerGamepadBinding) physicalInput {
		return physicalInput{b.Type, *b.Index, b.Direction}
	}
	for device, pad := range p.Gamepads {
		used := map[physicalInput]bool{}
		for _, bindings := range pad.Bindings {
			for _, binding := range bindings {
				used[input(binding)] = true
			}
		}
		for _, action := range missing {
			if _, exists := pad.Bindings[action]; exists {
				continue
			}
			pad.Bindings[action] = []controllerGamepadBinding{}
			if strings.HasPrefix(device, "standard:") {
				for _, binding := range model.StandardGamepad[action] {
					if !used[input(binding)] {
						pad.Bindings[action] = append(pad.Bindings[action], binding)
						used[input(binding)] = true
					}
				}
			}
		}
	}
	return p, validateControllerProfile(model, p)
}

func (s *Server) readControllerProfile(user string, model controllerModel) (controllerProfile, error) {
	profile := model.Defaults
	var data []byte
	var revision int64
	err := s.db.QueryRow("SELECT settings,revision FROM controller_profiles WHERE user_id=? AND model=?", user, model.ID).Scan(&data, &revision)
	if errors.Is(err, sql.ErrNoRows) && model.legacyProfile != "" {
		// Migrate once, never share a mutable layout with an independent game.
		_, err = s.db.Exec(`INSERT INTO controller_profiles(user_id,model,settings,revision) SELECT user_id,?,settings,revision FROM controller_profiles WHERE user_id=? AND model=? ON CONFLICT(user_id,model) DO NOTHING`, model.ID, user, model.legacyProfile)
		if err != nil {
			return profile, err
		}
		err = s.db.QueryRow("SELECT settings,revision FROM controller_profiles WHERE user_id=? AND model=?", user, model.ID).Scan(&data, &revision)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return profile, nil
	}
	if err != nil {
		return profile, err
	}
	// Decode into a fresh map: defaults are also returned as reset presets.
	profile = controllerProfile{}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err = d.Decode(&profile); err != nil {
		return profile, err
	}
	if err = d.Decode(new(any)); err != io.EOF {
		return profile, errors.New("控制器配置格式不正确")
	}
	profile.Revision = revision
	return normalizeStoredControllerProfile(model, profile)
}

func (s *Server) controllers(w http.ResponseWriter, r *http.Request) {
	user, ok := s.needUser(w, r)
	if !ok {
		return
	}
	models := s.controllerModels()
	if kind := r.URL.Query().Get("game"); kind != "" {
		filtered := []controllerModel{}
		for _, model := range models {
			if model.GameID == kind {
				filtered = append(filtered, model)
			}
		}
		if len(filtered) == 0 {
			fail(w, 404, "游戏操作方案不存在")
			return
		}
		models = filtered
	}
	profiles := map[string]controllerProfile{}
	for _, model := range models {
		profile, err := s.readControllerProfile(user.ID, model)
		if err != nil {
			fail(w, 500, "读取控制器设置失败")
			return
		}
		profiles[model.ID] = profile
	}
	respond(w, 200, map[string]any{"models": models, "profiles": profiles})
}

func (s *Server) saveController(w http.ResponseWriter, r *http.Request) {
	user, ok := s.needUser(w, r)
	if !ok {
		return
	}
	var model controllerModel
	for _, candidate := range s.controllerModels() {
		if candidate.ID == r.PathValue("model") {
			model = candidate
			break
		}
	}
	if model.ID == "" {
		fail(w, 404, "控制器型号不存在")
		return
	}
	var profile controllerProfile
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10))
	d.DisallowUnknownFields()
	if d.Decode(&profile) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "控制器配置格式不正确")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.readControllerProfile(user.ID, model)
	if err != nil {
		fail(w, 500, "读取控制器设置失败")
		return
	}
	// Old keyboard-only clients do not know about physical devices. An omitted
	// map preserves them; an explicit empty map is a deliberate device reset.
	if profile.Gamepads == nil {
		profile.Gamepads = current.Gamepads
	}
	if profile.GamepadDevice == nil {
		profile.GamepadDevice = current.GamepadDevice
	}
	if profile.KeyboardAlt == nil {
		profile.KeyboardAlt = current.KeyboardAlt
	}
	if err := validateControllerProfile(model, profile); err != nil {
		fail(w, 400, err.Error())
		return
	}
	if current.Revision != profile.Revision {
		fail(w, 409, "设置已在其他页面更新，请重新加载后再修改")
		return
	}
	// Old keyboard-only clients do not know about physical devices. An omitted
	// map preserves them; an explicit empty map is a deliberate device reset.
	if profile.Gamepads == nil {
		profile.Gamepads = current.Gamepads
	}
	if profile.GamepadDevice == nil {
		profile.GamepadDevice = current.GamepadDevice
	}
	if profile.KeyboardAlt == nil {
		profile.KeyboardAlt = current.KeyboardAlt
	}
	profile.Revision++
	data, err := json.Marshal(profile)
	if err == nil {
		_, err = s.db.Exec(`INSERT INTO controller_profiles(user_id,model,settings,revision) VALUES(?,?,?,?)
ON CONFLICT(user_id,model) DO UPDATE SET settings=excluded.settings,revision=excluded.revision`, user.ID, model.ID, data, profile.Revision)
	}
	if err != nil {
		fail(w, 500, "保存控制器设置失败")
		return
	}
	respond(w, 200, profile)
}
