package studio

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"regexp"
	"slices"
	"strings"
)

type FluencyRegion struct {
	X      int `json:"x"`
	Y      int `json:"y"`
	Width  int `json:"width"`
	Height int `json:"height"`
}

type FluencyInput struct {
	Key   string `json:"key"`
	Touch string `json:"touch"`
}

type FluencySetup struct {
	Seat  int             `json:"seat"`
	Type  string          `json:"type"`
	Value json.RawMessage `json:"value"`
}

type FluencyScenario struct {
	Revision        int             `json:"revision"`
	Seed            int64           `json:"seed"`
	Players         int             `json:"players"`
	Hz              int             `json:"hz"`
	Canvas          string          `json:"canvas"`
	Progress        string          `json:"progress"`
	ReadyPath       string          `json:"readyPath,omitempty"`
	Region          FluencyRegion   `json:"region"`
	ResponseRegion  FluencyRegion   `json:"responseRegion"`
	ResponseRegions []FluencyRegion `json:"responseRegions,omitempty"`
	Inputs          []FluencyInput  `json:"inputs"`
	Setup           []FluencySetup  `json:"setup,omitempty"`
	Options         json.RawMessage `json:"options,omitempty"`
}

func (s *FluencyScenario) Digest() string {
	raw, _ := json.Marshal(s)
	return Digest(raw)
}

func (s *FluencyScenario) Validate(m Spec) error {
	if s == nil || s.Revision != 1 || s.Seed < 0 || s.Seed > 9007199254740991 || s.Players < 2 || s.Players > 4 || !slices.Contains(m.Players, s.Players) || s.Hz < 1 || s.Hz > 240 {
		return fmt.Errorf("fluency.scenario 场景版本、种子、人数或规则频率无效")
	}
	if strings.TrimSpace(s.Canvas) == "" || len(s.Canvas) > 160 || !strings.HasPrefix(s.Progress, "/game/data/") || len(s.Progress) > 160 || strings.ContainsAny(s.Progress, "\x00\r\n") {
		return fmt.Errorf("fluency.scenario 请声明真实画布和权威规则帧路径")
	}
	if s.ReadyPath != "" && (!strings.HasPrefix(s.ReadyPath, "/game/data/") || len(s.ReadyPath) > 160 || strings.ContainsAny(s.ReadyPath, "\x00\r\n")) {
		return fmt.Errorf("fluency.scenario 就绪路径必须是受限的真实规则投影 JSON pointer")
	}
	if !s.Region.valid() {
		return fmt.Errorf("fluency.scenario 世界区域须位于画布内，单位为万分之一")
	}
	for seat := 0; seat < s.Players; seat++ {
		if _, err := s.ResponseRegionForSeat(seat); err != nil {
			return err
		}
	}
	if len(s.Inputs) < 1 || len(s.Inputs) > 16 || len(s.Setup) > 32 || len(s.Options) > 8192 || len(s.Options) > 0 && (!json.Valid(s.Options) || s.Options[0] != '{') {
		return fmt.Errorf("fluency.scenario 即时反馈输入、准备步骤或场景选项无效")
	}
	for _, input := range s.Inputs {
		if strings.TrimSpace(input.Key) == "" || len(input.Key) > 40 || strings.TrimSpace(input.Touch) == "" || len(input.Touch) > 160 || strings.ContainsAny(input.Key+input.Touch, "\x00\r\n") {
			return fmt.Errorf("fluency.scenario 请声明等价的键盘和触屏即时反馈输入")
		}
	}
	for _, step := range s.Setup {
		if step.Seat < 0 || step.Seat >= s.Players || step.Type != "prepare" && step.Type != "action" || len(step.Value) == 0 || len(step.Value) > 8192 || !json.Valid(step.Value) || step.Value[0] != '{' {
			return fmt.Errorf("fluency.scenario 准备操作的席位或正文无效")
		}
	}
	return nil
}

func (s *FluencyScenario) ResponseRegionForSeat(seat int) (FluencyRegion, error) {
	if s == nil || seat < 0 || seat >= s.Players {
		return FluencyRegion{}, fmt.Errorf("fluency.scenario 本席响应区域的席位无效")
	}
	region := s.ResponseRegion
	if len(s.ResponseRegions) > 0 {
		if len(s.ResponseRegions) != s.Players {
			return FluencyRegion{}, fmt.Errorf("fluency.scenario 响应区域列表必须完整对应每个席位")
		}
		region = s.ResponseRegions[seat]
	}
	if !region.valid() {
		return FluencyRegion{}, fmt.Errorf("fluency.scenario 本席响应区域须位于画布内，单位为万分之一")
	}
	return region, nil
}

func (r FluencyRegion) valid() bool {
	return r.X >= 0 && r.Y >= 0 && r.Width > 0 && r.Height > 0 && r.Width <= 10000 && r.Height <= 10000 && r.X <= 10000-r.Width && r.Y <= 10000-r.Height
}

type FluencyFrame struct {
	AtUS    int64  `json:"atUS"`
	Pixel   string `json:"pixel"`
	Enabled *bool  `json:"enabled,omitempty"`
}

type FluencyEvent struct {
	AtUS    int64         `json:"atUS"`
	PixelUS int64         `json:"pixelUS"`
	Before  string        `json:"before"`
	Kind    string        `json:"kind"`
	Trusted bool          `json:"trusted"`
	PhaseUS int64         `json:"phaseUS"`
	Trial   *FluencyTrial `json:"trial"`
}

type FluencyTrial struct {
	ID                       string         `json:"id"`
	State                    string         `json:"state"`
	ControlState             string         `json:"controlState"`
	InitialFrame             *int64         `json:"initialFrame"`
	ControlInitialFrame      *int64         `json:"controlInitialFrame"`
	Automated                []bool         `json:"automated"`
	WatchUS                  int64          `json:"watchUS"`
	Before                   []byte         `json:"before"`
	ControlBefore            []byte         `json:"controlBefore"`
	After                    []byte         `json:"after"`
	ControlAfter             []byte         `json:"controlAfter"`
	Frames                   []FluencyFrame `json:"frames"`
	Control                  []FluencyFrame `json:"control"`
	World                    []FluencyWorld `json:"world"`
	ControlWorld             []FluencyWorld `json:"controlWorld"`
	InitialRecoveries        []int64        `json:"initialRecoveries"`
	Recoveries               []int64        `json:"recoveries"`
	ControlInitialRecoveries []int64        `json:"controlInitialRecoveries"`
	ControlRecoveries        []int64        `json:"controlRecoveries"`
}

type FluencyWorld struct {
	AtUS  int64 `json:"atUS"`
	Frame int64 `json:"frame"`
}

type FluencyNetwork struct {
	AtUS  int64 `json:"atUS"`
	RTTUS int64 `json:"rttUS"`
	ACKUS int64 `json:"ackUS"`
	Bytes int   `json:"bytes"`
}

type FluencyCase struct {
	Name              string           `json:"name"`
	Seat              int              `json:"seat"`
	Touch             bool             `json:"touch"`
	RTTMS             int              `json:"rttMS"`
	JitterMS          int              `json:"jitterMS"`
	CPURate           int              `json:"cpuRate"`
	Width             int              `json:"width"`
	Height            int              `json:"height"`
	StartUS           int64            `json:"startUS"`
	EndUS             int64            `json:"endUS"`
	Frames            []FluencyFrame   `json:"frames"`
	Events            []FluencyEvent   `json:"events"`
	Negative          []FluencyEvent   `json:"negative"`
	World             []FluencyWorld   `json:"world"`
	Network           []FluencyNetwork `json:"network"`
	InitialRecoveries []int64          `json:"initialRecoveries"`
	Recoveries        []int64          `json:"recoveries"`
}

type FluencyReport struct {
	Revision  int           `json:"revision"`
	Source    string        `json:"source"`
	Identity  string        `json:"identity"`
	Toolchain string        `json:"toolchain"`
	Scenario  string        `json:"scenario"`
	Seed      int64         `json:"seed"`
	Samples   string        `json:"samples"`
	Cases     []FluencyCase `json:"cases"`
}

type FluencyMetrics struct {
	Name                  string `json:"name"`
	Seat                  int    `json:"seat"`
	Touch                 bool   `json:"touch"`
	ResponseP95US         int64  `json:"responseP95US"`
	ResponseP99US         int64  `json:"responseP99US"`
	ResponseMaxUS         int64  `json:"responseMaxUS"`
	RAFP95US              int64  `json:"rafP95US"`
	VisiblePerSecondMilli int64  `json:"visiblePerSecondMilli"`
	VisibleIntervalP95US  int64  `json:"visibleIntervalP95US"`
	WorldPermille         int64  `json:"worldPermille"`
	RTTP50US              int64  `json:"rttP50US"`
	ACKP95US              int64  `json:"ackP95US"`
	Bytes                 int64  `json:"bytes"`
	DisabledFrames        int    `json:"disabledFrames"`
	InitialRecoveryCount  int    `json:"initialRecoveryCount"`
	RecoveryCount         int    `json:"recoveryCount"`
}

func SummarizeFluency(r *FluencyReport, hz int) []FluencyMetrics {
	if r == nil || hz < 1 || hz > 240 {
		return nil
	}
	rows := make([]FluencyMetrics, 0, len(r.Cases))
	for _, c := range r.Cases {
		if len(c.Frames) < 2 || len(c.World) < 2 || len(c.Events) == 0 || len(c.Network) == 0 || c.EndUS <= c.StartUS {
			return nil
		}
		row := FluencyMetrics{Name: c.Name, Seat: c.Seat, Touch: c.Touch, InitialRecoveryCount: len(c.InitialRecoveries), RecoveryCount: len(c.Recoveries)}
		for _, frame := range c.Frames {
			if frame.Enabled != nil && !*frame.Enabled {
				row.DisabledFrames++
			}
		}
		var raf, visible, responses, rtt, ack []int64
		lastVisible := c.StartUS
		for i, frame := range c.Frames {
			if i == 0 {
				continue
			}
			raf = append(raf, frame.AtUS-c.Frames[i-1].AtUS)
			if frame.Pixel != c.Frames[i-1].Pixel {
				visible = append(visible, frame.AtUS-lastVisible)
				lastVisible = frame.AtUS
			}
		}
		if len(visible) == 0 {
			return nil
		}
		for _, event := range c.Events {
			if event.PixelUS < event.AtUS {
				return nil
			}
			responses = append(responses, event.PixelUS-event.AtUS)
		}
		for _, sample := range c.Network {
			rtt = append(rtt, sample.RTTUS)
			ack = append(ack, sample.ACKUS)
			row.Bytes += int64(sample.Bytes)
		}
		row.ResponseP95US, row.ResponseP99US, row.ResponseMaxUS = fluencyQuantile(responses, 95), fluencyQuantile(responses, 99), slices.Max(responses)
		row.RAFP95US, row.VisibleIntervalP95US = fluencyQuantile(raf, 95), fluencyQuantile(visible, 95)
		row.VisiblePerSecondMilli = int64(len(visible)) * 1000000000 / (c.EndUS - c.StartUS)
		first, last := c.World[0], c.World[len(c.World)-1]
		if last.AtUS <= first.AtUS {
			return nil
		}
		row.WorldPermille = (last.Frame - first.Frame) * 1000000000 / ((last.AtUS - first.AtUS) * int64(hz))
		row.RTTP50US, row.ACKP95US = fluencyQuantile(rtt, 50), fluencyQuantile(ack, 95)
		rows = append(rows, row)
	}
	return rows
}

func (r *FluencyReport) SampleDigest() string {
	raw, _ := json.Marshal(r.Cases)
	return Digest(raw)
}

func fluencyQuantile(values []int64, percentile int) int64 {
	copy := slices.Clone(values)
	slices.Sort(copy)
	return copy[(len(copy)*percentile+99)/100-1]
}

var fluencyPixel = regexp.MustCompile(`^[a-f0-9]{16}$`)

func ValidateFluency(p *Project, out Output, r *FluencyReport) error {
	if p == nil || p.Meta.Fluency == nil || r == nil {
		return fmt.Errorf("fluency.missing 即时游戏缺少真实房间流畅度实测")
	}
	if err := p.Meta.Fluency.Validate(p.Meta); err != nil {
		return err
	}
	if r.Revision != 1 || !ValidDigest(p.Digest) || out.Digest != p.Digest || r.Source != p.Digest || r.Identity != out.Identity() || !PinnedImage(out.Toolchain) || r.Toolchain != out.Toolchain || r.Scenario != p.Meta.Fluency.Digest() || r.Seed != p.Meta.Fluency.Seed {
		return fmt.Errorf("fluency.binding 实测与原包、产物、工具链或场景不匹配")
	}
	raw, err := json.Marshal(r.Cases)
	if err != nil || len(raw) > 8<<20 || !ValidDigest(r.Samples) || r.Samples != Digest(raw) || len(r.Cases) != 6 {
		return fmt.Errorf("fluency.samples 原始测量缺失、超限或摘要不匹配")
	}
	complete, err := json.Marshal(r)
	if err != nil || len(complete) > 8<<20 {
		return fmt.Errorf("fluency.samples 完整原始报告超过8MiB")
	}
	seen := map[string]bool{}
	trials := map[string]bool{}
	for _, c := range r.Cases {
		key := fmt.Sprintf("%s/%d", c.Name, c.Seat)
		if seen[key] {
			return fmt.Errorf("fluency.coverage 重复网络或设备场景")
		}
		seen[key] = true
		if err := c.validate(p.Meta.Fluency); err != nil {
			return fmt.Errorf("%w (%s)", err, key)
		}
		for _, event := range append(slices.Clone(c.Events), c.Negative...) {
			if trials[event.Trial.ID] {
				return fmt.Errorf("fluency.causal 每次原生输入必须使用独立克隆对照")
			}
			trials[event.Trial.ID] = true
		}
	}
	for _, name := range []string{"normal", "delayed", "mixed"} {
		if !seen[name+"/0"] || !seen[name+"/1"] {
			return fmt.Errorf("fluency.coverage 缺少正常、高延迟或快慢端同局实测")
		}
	}
	return nil
}

func (c FluencyCase) validate(scenario *FluencyScenario) error {
	if c.InitialRecoveries == nil || c.Recoveries == nil || len(c.Recoveries) > 0 {
		return fmt.Errorf("fluency.readiness 进行中恢复或缺少连续控件审计")
	}
	for index, at := range c.InitialRecoveries {
		if at < 0 || at >= c.StartUS || index > 0 && at <= c.InitialRecoveries[index-1] {
			return fmt.Errorf("fluency.readiness 初始化恢复记录损坏或跨入测量窗")
		}
	}
	hz := scenario.Hz
	if _, err := scenario.ResponseRegionForSeat(c.Seat); err != nil {
		return err
	}
	duration := c.EndUS - c.StartUS
	if c.Seat < 0 || c.Seat > 1 || c.Touch != (c.Seat == 1) || c.Width < 320 || c.Width > 2560 || c.Height < 320 || c.Height > 2560 || c.StartUS < 0 || c.EndUS > 1000000000000000 || duration < 10000000 || duration > 15000000 {
		return fmt.Errorf("fluency.coverage 设备或持续测量时长不足")
	}
	rtt, jitter, cpu := 0, 0, 1
	switch c.Name {
	case "normal":
	case "delayed":
		rtt, jitter = 150, 40
	case "mixed":
		if c.Seat == 1 {
			rtt, jitter, cpu = 150, 40, 3
		}
	default:
		return fmt.Errorf("fluency.coverage 未知网络场景")
	}
	if c.RTTMS != rtt || c.JitterMS != jitter || c.CPURate != cpu || len(c.Frames) < 3 || len(c.Frames) > 5000 || len(c.Events) < 30 || len(c.Events) > 128 || len(c.Negative) != 3 || len(c.World) < 3 || len(c.World) > 5000 || len(c.Network) < 3 || len(c.Network) > 512 {
		return fmt.Errorf("fluency.coverage 固定网络档位、设备降速或原始样本数量不匹配")
	}
	var raf, visible, response []int64
	lastPixel, lastVisible := "", c.StartUS
	for i, frame := range c.Frames {
		if frame.Enabled == nil || !*frame.Enabled {
			return fmt.Errorf("fluency.readiness 连续测量期间控件失能或缺失记录")
		}
		if frame.AtUS < c.StartUS || frame.AtUS > c.EndUS || !fluencyPixel.MatchString(frame.Pixel) || i > 0 && frame.AtUS <= c.Frames[i-1].AtUS {
			return fmt.Errorf("fluency.samples 画布原始帧损坏或时间不递增")
		}
		if i > 0 {
			raf = append(raf, frame.AtUS-c.Frames[i-1].AtUS)
		}
		if i > 0 && frame.Pixel != lastPixel {
			visible = append(visible, frame.AtUS-lastVisible)
			lastVisible = frame.AtUS
		}
		lastPixel = frame.Pixel
	}
	if c.Frames[0].AtUS-c.StartUS > 25000 || c.EndUS-c.Frames[len(c.Frames)-1].AtUS > 25000 || fluencyQuantile(raf, 95) > 25000 {
		return fmt.Errorf("fluency.raf 本地帧间隔 P95=%dµs，预算≤25000µs", fluencyQuantile(raf, 95))
	}
	visibleHz := min(hz, 60)
	if int64(len(visible))*4000000 < duration*int64(visibleHz)*3 || len(visible) == 0 || fluencyQuantile(visible, 95) > int64((2100+visibleHz-1)/visibleHz)*1000 {
		return fmt.Errorf("fluency.visible 实际世界推进 %d次/%dµs，要求≥%dHz的四分之三", len(visible), duration, visibleHz)
	}
	kind := "keyboard"
	if c.Touch {
		kind = "touch"
	}
	for _, event := range c.Events {
		if !event.Trusted || event.Kind != kind || event.PhaseUS != 0 {
			return fmt.Errorf("fluency.input 缺少有序原生键盘或触屏事件")
		}
		if err := event.validateTrial(false); err != nil {
			return err
		}
		if err := event.Trial.validateAutomation(c.Seat, scenario.Players); err != nil {
			return err
		}
		response = append(response, event.PixelUS-event.AtUS)
	}
	phases := map[int64]bool{}
	for _, event := range c.Negative {
		if !event.Trusted || event.Kind != kind || event.PhaseUS != 0 && event.PhaseUS != 5000 && event.PhaseUS != 10000 || phases[event.PhaseUS] {
			return fmt.Errorf("fluency.causal 缺少多相位吞输入反例")
		}
		phases[event.PhaseUS] = true
		if err := event.validateTrial(true); err != nil {
			return err
		}
		if err := event.Trial.validateAutomation(c.Seat, scenario.Players); err != nil {
			return err
		}
	}
	if fluencyQuantile(response, 95) > 50000 || fluencyQuantile(response, 99) > 83000 || slices.Max(response) > 100000 {
		return fmt.Errorf("fluency.response 即时反馈 P95=%dµs/P99=%dµs/最大=%dµs，预算≤50000/83000/100000µs", fluencyQuantile(response, 95), fluencyQuantile(response, 99), slices.Max(response))
	}
	for i, world := range c.World {
		if world.AtUS < c.StartUS || world.AtUS > c.EndUS || world.Frame < 0 || i > 0 && (world.AtUS <= c.World[i-1].AtUS || world.Frame < c.World[i-1].Frame) {
			return fmt.Errorf("fluency.world 权威规则样本损坏或进度回退")
		}
	}
	first, last := c.World[0], c.World[len(c.World)-1]
	if first.AtUS-c.StartUS > 100000 || c.EndUS-last.AtUS > 100000 || last.Frame-first.Frame > 1000000 || (last.Frame-first.Frame)*100000000 < (last.AtUS-first.AtUS)*int64(hz)*98 {
		return fmt.Errorf("fluency.world 权威推进 %d帧/%dµs，%dHz要求≥98%%实时进度", last.Frame-first.Frame, last.AtUS-first.AtUS, hz)
	}
	var observedRTT []int64
	for i, network := range c.Network {
		if network.AtUS < c.StartUS || network.AtUS > c.EndUS || network.RTTUS < 0 || network.RTTUS > 5000000 || network.ACKUS < 0 || network.ACKUS > 5000000 || network.Bytes < 1 || network.Bytes > 1<<20 || i > 0 && network.AtUS <= c.Network[i-1].AtUS {
			return fmt.Errorf("fluency.network 网络往返、ACK 或消息量样本缺失")
		}
		observedRTT = append(observedRTT, network.RTTUS)
	}
	if rtt == 150 && fluencyQuantile(observedRTT, 50) < 100000 {
		return fmt.Errorf("fluency.network 高延迟场景没有实际往返延迟证据")
	}
	return nil
}

func (t *FluencyTrial) validateAutomation(seat, players int) error {
	if len(t.Automated) != players {
		return fmt.Errorf("fluency.causal 缺少实际托管角色绑定")
	}
	for actor, automated := range t.Automated {
		if automated == (actor == seat) {
			return fmt.Errorf("fluency.causal 本席必须是真人，其他席位必须实际启用合法托管")
		}
	}
	return nil
}

type fluencyImage struct {
	digest string
	width  int
	height int
}

func readFluencyImage(raw []byte) (fluencyImage, error) {
	if len(raw) == 0 || len(raw) > 65536 {
		return fluencyImage{}, fmt.Errorf("fluency.causal 原始本席画面证据缺失或超限")
	}
	config, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil || config.Width < 1 || config.Width > 256 || config.Height < 1 || config.Height > 256 {
		return fluencyImage{}, fmt.Errorf("fluency.causal 本席 ROI 原始 PNG 无效或超过256像素")
	}
	decoded, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return fluencyImage{}, fmt.Errorf("fluency.causal 本席 ROI 原始 PNG 损坏")
	}
	pixels := image.NewNRGBA(image.Rect(0, 0, config.Width, config.Height))
	draw.Draw(pixels, pixels.Bounds(), decoded, decoded.Bounds().Min, draw.Src)
	return fluencyImage{digest: Digest(pixels.Pix)[:16], width: config.Width, height: config.Height}, nil
}

func (event FluencyEvent) validateTrial(negative bool) error {
	t := event.Trial
	if t == nil || !ValidDigest(t.ID) || !ValidDigest(t.State) || t.State != t.ControlState || t.WatchUS != 300000 || event.AtUS < 0 || event.AtUS > 1000000000000000 {
		return fmt.Errorf("fluency.causal 缺少每次输入独立的同状态克隆对照")
	}
	if t.InitialFrame == nil || t.ControlInitialFrame == nil || *t.InitialFrame < 0 || *t.InitialFrame != *t.ControlInitialFrame {
		return fmt.Errorf("fluency.causal 缺少两路实际克隆初始规则帧或初态不一致")
	}
	before, err := readFluencyImage(t.Before)
	if err != nil {
		return err
	}
	controlBefore, err := readFluencyImage(t.ControlBefore)
	if err != nil {
		return err
	}
	after, err := readFluencyImage(t.After)
	if err != nil {
		return err
	}
	controlAfter, err := readFluencyImage(t.ControlAfter)
	if err != nil {
		return err
	}
	if before != controlBefore || before != controlAfter || before.digest != event.Before || after.width != before.width || after.height != before.height {
		return fmt.Errorf("fluency.causal 对照前像素不同、ROI改变或无输入本席发生了运动")
	}
	first := int64(-1)
	for side, frames := range [][]FluencyFrame{t.Frames, t.Control} {
		if len(frames) < 12 || len(frames) > 128 || frames[0].Pixel != before.digest || frames[0].AtUS > event.AtUS || frames[0].AtUS < event.AtUS-25000 || frames[len(frames)-1].AtUS < event.AtUS+t.WatchUS || frames[len(frames)-1].AtUS > event.AtUS+t.WatchUS+25000 {
			return fmt.Errorf("fluency.causal 对照没有覆盖完整300ms观察窗")
		}
		initial, recoveries := t.InitialRecoveries, t.Recoveries
		if side == 1 {
			initial, recoveries = t.ControlInitialRecoveries, t.ControlRecoveries
		}
		if initial == nil || recoveries == nil || len(recoveries) > 0 {
			return fmt.Errorf("fluency.readiness 原生输入对照期间恢复或缺少连续控件审计 (%d)", side)
		}
		for index, at := range initial {
			if at < 0 || at >= frames[0].AtUS || index > 0 && at <= initial[index-1] {
				return fmt.Errorf("fluency.readiness 对照初始化恢复记录损坏或跨入观察窗 (%d)", side)
			}
		}
		var gaps []int64
		for i, frame := range frames {
			if frame.Enabled == nil || !*frame.Enabled {
				return fmt.Errorf("fluency.readiness 原生输入对照期间控件失能或缺失记录 (%d)", side)
			}
			if !fluencyPixel.MatchString(frame.Pixel) || i > 0 && (frame.AtUS <= frames[i-1].AtUS || frame.AtUS-frames[i-1].AtUS > 50000) {
				return fmt.Errorf("fluency.causal 本席原始帧缺失或采样间隔过长")
			}
			if i > 0 {
				gaps = append(gaps, frame.AtUS-frames[i-1].AtUS)
			}
			if side == 1 && frame.Pixel != before.digest || negative && frame.Pixel != before.digest {
				return fmt.Errorf("fluency.causal 无输入本席像素变化，不能归因于玩家操作")
			}
			if side == 0 && frame.AtUS >= event.AtUS && frame.Pixel != before.digest && first == -1 {
				first = frame.AtUS
			}
		}
		if fluencyQuantile(gaps, 95) > 25000 {
			return fmt.Errorf("fluency.causal 对照采样 P95 超过25ms")
		}
	}
	if negative {
		if event.PixelUS != -1 || after != before {
			return fmt.Errorf("fluency.causal 吞本席输入的对照被误判为响应")
		}
	} else {
		if first < event.AtUS || first != event.PixelUS {
			return fmt.Errorf("fluency.input 原生输入没有独立可归因的本席像素响应")
		}
		matched := false
		for _, frame := range t.Frames {
			if frame.AtUS == first && frame.Pixel == after.digest {
				matched = true
			}
		}
		if !matched {
			return fmt.Errorf("fluency.causal 首次响应原始 PNG 与测量不匹配")
		}
	}
	for side, world := range [][]FluencyWorld{t.World, t.ControlWorld} {
		if len(world) < 2 || len(world) > 128 || world[0].AtUS > event.AtUS || world[0].AtUS < event.AtUS-25000 || world[len(world)-1].AtUS < event.AtUS+t.WatchUS || world[0].Frame < *t.InitialFrame || world[len(world)-1].Frame <= world[0].Frame {
			return fmt.Errorf("fluency.causal 对照规则帧早于绑定初态或世界没有推进 (%d)", side)
		}
		for i := 1; i < len(world); i++ {
			if world[i].AtUS <= world[i-1].AtUS || world[i].Frame < world[i-1].Frame || world[i].AtUS > event.AtUS+t.WatchUS+25000 {
				return fmt.Errorf("fluency.causal 对照规则样本损坏或回退")
			}
		}
	}
	return nil
}
