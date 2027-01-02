package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type StudioFluencyHostConfig struct {
	Input  string
	Work   string
	Files  fs.FS
	Runner string
}

type studioFluencyManifest struct {
	Scenario       *studio.FluencyScenario `json:"scenario"`
	Invite         string                  `json:"invite"`
	GameID         string                  `json:"gameId"`
	Source         string                  `json:"source"`
	Identity       string                  `json:"identity"`
	Toolchain      string                  `json:"toolchain"`
	ScenarioDigest string                  `json:"scenarioDigest"`
	ControlToken   string                  `json:"controlToken"`
	CloneURL       string                  `json:"cloneURL"`
	BaseURL        string                  `json:"baseURL"`
}

type studioFluencyLog struct{ bytes.Buffer }

func (b *studioFluencyLog) Write(data []byte) (int, error) {
	count := len(data)
	if remaining := 16384 - b.Len(); remaining > 0 {
		_, _ = b.Buffer.Write(data[:min(remaining, len(data))])
	}
	return count, nil
}

func StudioFluencyVerifier(d studio.Docker) func(context.Context, *studio.Project, studio.Output) (*studio.FluencyReport, error) {
	return func(ctx context.Context, p *studio.Project, out studio.Output) (*studio.FluencyReport, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if p == nil || !studio.PinnedImage(d.Image) || d.Work == "" || len(p.Archive) == 0 || len(p.Archive) > studio.MaxArchive {
			return nil, errors.New("fluency.host 缺少封存原包或固定隔离工具链")
		}
		archive := bytes.Clone(p.Archive)
		sealed, err := studio.ReadProject(archive)
		if err != nil || sealed.Digest != p.Digest || p.Meta.Fluency == nil || sealed.Meta.Fluency == nil || p.Meta.Fluency.Digest() != sealed.Meta.Fluency.Digest() || out.Digest != p.Digest || out.Toolchain != d.Image {
			return nil, errors.New("fluency.binding 原包、场景或工具链绑定无效")
		}
		raw, runErr := d.RunFluency(ctx, archive, out)
		report, parseErr := decodeStudioFluencyReport(sealed, out, raw)
		return report, errors.Join(runErr, parseErr)
	}
}

func decodeStudioFluencyReport(p *studio.Project, out studio.Output, raw []byte) (*studio.FluencyReport, error) {
	if len(raw) == 0 || len(raw) > 8<<20 {
		return nil, errors.New("fluency.samples 可信测量报告缺失或超限")
	}
	var result studio.FluencyReport
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	var trailing any
	if decoder.Decode(&result) != nil || decoder.Decode(&trailing) != io.EOF {
		return nil, errors.New("fluency.samples 可信测量报告无效")
	}
	if p == nil || p.Meta.Fluency == nil || result.Revision != 1 || result.Source != p.Digest || result.Identity != out.Identity() || result.Toolchain != out.Toolchain || result.Scenario != p.Meta.Fluency.Digest() || result.Seed != p.Meta.Fluency.Seed || result.Samples != result.SampleDigest() {
		return nil, errors.New("fluency.binding 失败测量也必须绑定封存原包与真实产物")
	}
	return &result, studio.ValidateFluency(p, out, &result)
}

func readStudioFluencyFile(name string, maximum int64) ([]byte, error) {
	file, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, maximum+1))
	if err != nil || int64(len(raw)) > maximum {
		return nil, errors.New("fluency.host 输入文件损坏或超限")
	}
	return raw, nil
}

func RunStudioFluencyHost(ctx context.Context, cfg StudioFluencyHostConfig) (report *studio.FluencyReport, failure error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if cfg.Files == nil || !filepath.IsAbs(cfg.Runner) || !filepath.IsAbs(cfg.Input) || !filepath.IsAbs(cfg.Work) {
		return nil, errors.New("fluency.host 可信宿主配置缺失")
	}
	if index, err := fs.ReadFile(cfg.Files, "index.html"); err != nil || len(index) == 0 {
		return nil, errors.New("fluency.host 缺少可信平台前端")
	}
	archive, err := readStudioFluencyFile(filepath.Join(cfg.Input, "source.zip"), studio.MaxArchive)
	if err != nil {
		return nil, err
	}
	p, err := studio.ReadProject(archive)
	if err != nil || p.Meta.Fluency == nil {
		return nil, errors.New("fluency.host 原包或测量场景无效")
	}
	compiled, err := readStudioFluencyFile(filepath.Join(cfg.Input, "compiled.json"), studio.MaxOutput)
	if err != nil {
		return nil, err
	}
	var out studio.Output
	if json.Unmarshal(compiled, &out) != nil || out.Digest != p.Digest || !studio.PinnedImage(out.Toolchain) {
		return nil, errors.New("fluency.binding 规则产物不属于当前原包")
	}
	if err = os.MkdirAll(cfg.Work, 0700); err != nil {
		return nil, err
	}
	work, err := os.MkdirTemp(cfg.Work, "fluency-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(work)
	ctx, cancel := context.WithTimeout(ctx, 135*time.Second)
	defer cancel()
	runtime, err := loadPublication(ctx, p, out)
	if err != nil {
		return nil, err
	}
	nonce := os.Getenv("STUDIO_FLUENCY_DIAGNOSTIC_NONCE")
	var progressLog *studioFluencyLog
	if runtime.EnableFluencyStats(nonce) {
		defer func() {
			if failure != nil {
				_, _ = os.Stderr.Write(studioFluencyRuntimeLine(nonce, runtime.FluencyKernel()))
				if progressLog != nil {
					_, _ = os.Stderr.Write(studioFluencyProgressLine(nonce, progressLog.String()))
				}
			}
		}()
	}
	if !runtime.Module.Realtime {
		runtime.Close()
		return nil, errors.New("fluency.host 规则不是即时游戏")
	}
	invite := randomID(24)
	app, err := New(Config{DataDir: filepath.Join(work, "data"), InviteCode: invite, ClientLoading: true, RequireLibrary: true}, cfg.Files)
	if err != nil {
		runtime.Close()
		return nil, err
	}
	defer app.Close()
	app.mu.Lock()
	err = app.acceptRuntime(runtime)
	if err == nil {
		app.installRuntime(runtime)
		_, err = app.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, p.Digest, p.Meta.ID, p.Meta.Version, p.Meta.Title, "fluency-host", "published", out.Identity(), []byte("{}"), archive, compiled, time.Now().Unix())
	}
	app.mu.Unlock()
	if err != nil {
		runtime.Close()
		return nil, err
	}
	control := &studioFluencyControl{app: app, kind: p.Meta.Kind(), token: randomID(32), clones: map[string]*studioFluencyTrial{}, progress: p.Meta.Fluency.Progress, ready: p.Meta.Fluency.ReadyPath, bases: map[string]*studioFluencyBase{}}
	mux := http.NewServeMux()
	mux.Handle("/_fluency/", control)
	mux.Handle("/", app.Handler())
	host := httptest.NewServer(mux)
	defer host.Close()
	defer host.CloseClientConnections()
	manifest := studioFluencyManifest{Scenario: p.Meta.Fluency, Invite: invite, GameID: p.Meta.Kind(), Source: p.Digest, Identity: out.Identity(), Toolchain: out.Toolchain, ScenarioDigest: p.Meta.Fluency.Digest(), ControlToken: control.token, CloneURL: host.URL + "/_fluency/clone", BaseURL: host.URL + "/_fluency/base"}
	data, err := json.Marshal(manifest)
	if err != nil {
		return nil, err
	}
	manifestPath := filepath.Join(work, "manifest.json")
	if err = os.WriteFile(manifestPath, data, 0600); err != nil {
		return nil, err
	}
	output := filepath.Join(work, "report.json")
	child := exec.CommandContext(ctx, "node", cfg.Runner)
	child.Dir = work
	child.Env = append(os.Environ(), "STUDIO_FLUENCY_ORIGIN="+host.URL, "STUDIO_FLUENCY_MANIFEST="+manifestPath, "STUDIO_FLUENCY_OUTPUT="+output, "TMPDIR="+work)
	child.WaitDelay = 2 * time.Second
	log := &studioFluencyLog{}
	progressLog = log
	child.Stdout, child.Stderr = log, log
	runErr := child.Run()
	raw, readErr := readStudioFluencyFile(output, 8<<20)
	if runErr != nil {
		problem := errors.New("fluency.host 真实房间测量超时或取消")
		if ctx.Err() == nil {
			diagnostic := strings.ReplaceAll(strings.TrimSpace(log.String()), work, "<runtime>")
			problem = fmt.Errorf("fluency.host 可信浏览器测量失败: %s", diagnostic)
		}
		if readErr != nil {
			return nil, errors.Join(problem, readErr)
		}
		partial, parseErr := decodeStudioFluencyReport(p, out, raw)
		return partial, errors.Join(problem, parseErr)
	}
	if readErr != nil {
		return nil, readErr
	}
	return decodeStudioFluencyReport(p, out, raw)
}

func studioFluencyRuntimeLine(nonce string, kernel [6]uint64) []byte {
	if len(nonce) != 32 || strings.Trim(nonce, "0123456789abcdef") != "" {
		return nil
	}
	value := struct {
		Revision int       `json:"revision"`
		Nonce    string    `json:"nonce"`
		Kernel   [6]uint64 `json:"kernel"`
	}{1, nonce, kernel}
	raw, _ := json.Marshal(value)
	return append(append([]byte("studio.fluency.runtime "), raw...), '\n')
}

func studioFluencyProgressLine(nonce, log string) []byte {
	if len(nonce) != 32 || strings.Trim(nonce, "0123456789abcdef") != "" {
		return nil
	}
	current, pairs := -1, 0
	for _, line := range strings.Split(log, "\n") {
		if len(line) > 512 {
			continue
		}
		var row struct {
			Scenario       string `json:"scenario"`
			Stage          string `json:"stage"`
			CompletedPairs *int   `json:"completedPairs"`
		}
		if json.Unmarshal([]byte(line), &row) != nil {
			continue
		}
		index := -1
		switch row.Scenario {
		case "normal":
			index = 0
		case "delayed":
			index = 1
		case "mixed":
			index = 2
		}
		if index < 0 || index < current {
			continue
		}
		if row.Stage == "held-base-ready" {
			current, pairs = index, 0
		}
		if row.CompletedPairs != nil && *row.CompletedPairs > 0 && *row.CompletedPairs <= 30 && *row.CompletedPairs%5 == 0 {
			if index > current || *row.CompletedPairs >= pairs {
				current, pairs = index, *row.CompletedPairs
			}
		}
	}
	if current < 0 {
		return nil
	}
	value := struct {
		Revision int    `json:"revision"`
		Nonce    string `json:"nonce"`
		Progress [2]int `json:"progress"`
	}{1, nonce, [2]int{current, pairs}}
	raw, _ := json.Marshal(value)
	return append(append([]byte("studio.fluency.progress "), raw...), '\n')
}
