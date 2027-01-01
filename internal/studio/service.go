package studio

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const maxKit = 96 << 20

type Kit struct {
	Version string `json:"version"`
	Bytes   int    `json:"bytes"`
	SHA256  string `json:"sha256"`
	Catalog string `json:"catalog"`
}

func (k Kit) valid() bool {
	return versionPattern.MatchString(k.Version) && ValidDigest(k.SHA256) && ValidDigest(k.Catalog) && k.Bytes > 0 && k.Bytes <= maxKit
}
func (r Remote) Kit(ctx context.Context) (Kit, error) {
	var meta Kit
	data, e := r.request(ctx, "/kit.json", nil, 1024)
	if e != nil || json.Unmarshal(data, &meta) != nil || !meta.valid() {
		return Kit{}, errors.New("工作室下载包尚未发布")
	}
	return meta, nil
}
func (r Remote) Download(ctx context.Context, kit Kit) ([]byte, error) {
	data, e := r.request(ctx, "/kit.zip", nil, maxKit)
	if e != nil || !kit.valid() || Digest(data) != kit.SHA256 || len(data) != kit.Bytes {
		return nil, errors.New("工作室下载校验失败")
	}
	return data, nil
}

type Build struct {
	Output  Output         `json:"output"`
	Probe   ProbeResult    `json:"probe"`
	Fluency *FluencyReport `json:"fluency,omitempty"`
}
type Remote struct {
	URL   string
	Token string
}

func (r Remote) Enabled() bool { return r.URL != "" && len(r.Token) >= 32 }
func (r Remote) request(ctx context.Context, path string, raw []byte, limit int) ([]byte, error) {
	if !r.Enabled() {
		return nil, errors.New("工作室构建节点未连接")
	}
	address, e := url.Parse(r.URL)
	if e != nil || address.User != nil || address.RawQuery != "" || address.Fragment != "" || address.Host == "" || (address.Scheme != "https" && (address.Scheme != "http" || address.Hostname() != "127.0.0.1" && address.Hostname() != "localhost" && address.Hostname() != "::1")) {
		return nil, errors.New("构建节点地址无效")
	}
	method := "GET"
	if raw != nil {
		method = "POST"
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(r.URL, "/")+path, bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+r.Token)
	client := http.Client{Timeout: 5 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, errors.New("构建服务不可用，请保留本地工程后重试")
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, int64(limit+1)))
	if err != nil || len(body) > limit {
		return nil, errors.New("无效的构建服务响应")
	}
	if res.StatusCode != 200 {
		if res.StatusCode == 422 || res.StatusCode == 429 {
			return nil, errors.New(strings.TrimSpace(string(body[:min(len(body), 3500)])))
		}
		return nil, errors.New("构建服务暂不可用")
	}
	return body, nil
}
func (r Remote) Catalog(ctx context.Context) ([]Template, error) {
	raw, err := r.request(ctx, "/catalog", nil, 512<<10)
	if err != nil {
		return nil, err
	}
	var list []Template
	if json.Unmarshal(raw, &list) != nil {
		return nil, errors.New("工程目录无效")
	}
	return list, nil
}
func (r Remote) Source(ctx context.Context, t Template) ([]byte, error) {
	if !idPattern.MatchString(t.Source) {
		return nil, errors.New("工程标识错误")
	}
	raw, err := r.request(ctx, "/source/"+t.Source, nil, MaxArchive)
	if err != nil {
		return nil, err
	}
	if Digest(raw) != t.Digest || len(raw) != t.Bytes {
		return nil, errors.New("工程已变化，请刷新列表")
	}
	return raw, nil
}
func (r Remote) Verify(ctx context.Context, raw []byte) (Build, error) {
	var result Build
	p, err := ReadProject(raw)
	if err != nil {
		return result, err
	}
	if err = CheckRealtimeAdmission(p.Meta, false, nil); err != nil {
		return result, err
	}
	body, err := r.request(ctx, "/build", raw, MaxOutput)
	if err != nil {
		return result, err
	}
	if json.Unmarshal(body, &result) != nil || result.Output.Digest != Digest(raw) || result.Probe.Moves == 0 || !PinnedImage(result.Output.Toolchain) || len(result.Output.Board) == 0 {
		return Build{}, errors.New("bundle.integrity 验收结果与提交工程不匹配")
	}
	if err = CheckRealtimeAdmission(p.Meta, result.Probe.Realtime, &result.Output); err != nil {
		return Build{}, err
	}
	if p.Meta.Source == "realtime" || p.Meta.Fluency != nil || result.Probe.Realtime || result.Fluency != nil {
		if err = ValidateFluency(p, result.Output, result.Fluency); err != nil {
			return Build{}, err
		}
	}
	return result, nil
}

func Worker(d Docker, catalogDir, token string) http.Handler {
	var templates []Template
	raw, err := os.ReadFile(filepath.Join(catalogDir, "catalog.json"))
	if !PinnedImage(d.Image) || err != nil || len(token) < 32 || json.Unmarshal(raw, &templates) != nil || len(templates) == 0 {
		panic("缺少可信工程目录或服务凭据")
	}
	catalog := map[string]Template{}
	for _, item := range templates {
		if !validSpec(item.Spec) || !ValidDigest(item.Digest) {
			panic("模板索引损坏")
		}
		catalog[item.Source] = item
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /catalog", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(raw)
	})
	for _, route := range []string{"kit.json", "kit.zip"} {
		mux.HandleFunc("GET /"+route, func(w http.ResponseWriter, r *http.Request) {
			data, e := os.ReadFile(filepath.Join(catalogDir, "kit", "kit.json"))
			var k Kit
			if e != nil || json.Unmarshal(data, &k) != nil || !k.valid() || k.Catalog != Digest(raw) {
				http.NotFound(w, r)
				return
			}
			if route == "kit.zip" {
				data, e = os.ReadFile(filepath.Join(catalogDir, "kit", route))
				if e != nil || len(data) != k.Bytes || Digest(data) != k.SHA256 {
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "application/zip")
			} else {
				w.Header().Set("Content-Type", "application/json")
			}
			w.Write(data)
		})
	}
	get := func(id string) ([]byte, error) {
		meta, ok := catalog[id]
		if !ok {
			return nil, fmt.Errorf("project.scope 未开放的原始工程")
		}
		z, err := os.ReadFile(filepath.Join(catalogDir, id+".zip"))
		if err != nil || Digest(z) != meta.Digest {
			return nil, fmt.Errorf("bundle.integrity 模板已损坏")
		}
		return z, nil
	}
	mux.HandleFunc("GET /source/{id}", func(w http.ResponseWriter, r *http.Request) {
		zip, err := get(r.PathValue("id"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Write(zip)
	})
	slot := make(chan struct{}, 2)
	mux.HandleFunc("POST /build", func(w http.ResponseWriter, r *http.Request) {
		select {
		case slot <- struct{}{}:
			defer func() { <-slot }()
		default:
			http.Error(w, "构建队列已满，请稍后再试", 429)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxArchive))
		if err != nil {
			http.Error(w, "工程太大", 422)
			return
		}
		project, err := ReadProject(body)
		if err != nil {
			http.Error(w, err.Error(), 422)
			return
		}
		source, err := get(project.Meta.Source)
		if err != nil {
			http.Error(w, err.Error(), 422)
			return
		}
		original, err := ReadProject(source)
		if err != nil {
			http.Error(w, err.Error(), 422)
			return
		}
		if err = CheckProject(original, project); err != nil {
			http.Error(w, err.Error(), 422)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 260*time.Second)
		defer cancel()
		result, err := d.Verify(ctx, project, body)
		if err != nil {
			http.Error(w, err.Error(), 422)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(result)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+token)) != 1 {
			http.NotFound(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
func CheckProject(original, p *Project) error {
	if err := p.Meta.CheckDistribution(); err != nil {
		return err
	}
	if err := CheckRealtimeAdmission(p.Meta, false, nil); err != nil {
		return err
	}
	return CheckWorkspace(original, p)
}
func CheckWorkspace(original, p *Project) error {
	if original.Meta.Source != p.Meta.Source || original.Meta.SourceOnly != p.Meta.SourceOnly {
		return fmt.Errorf("project.metadata 工程来源与模板不一致")
	}
	return compareProject(original, p)
}
func compareProject(original, p *Project) error {
	prefix := "games/" + p.Meta.Source + "/assets/public/" + p.Meta.Source + "/studio/"
	for name, entry := range p.Meta.Artwork {
		data, exists := p.Files[name]
		_, originalPath := original.Files[name]
		if !exists || originalPath || !strings.HasPrefix(name, prefix) || strings.Contains(strings.TrimPrefix(name, prefix), "/") || !entry.validLicense(true) || entry.Bytes != len(data) || len(data) == 0 || entry.Digest != Digest(data) {
			return fmt.Errorf("bundle.license 图片路径、授权或摘要不匹配 %s", name)
		}
		if artworkMIME(name, data) == "" {
			return fmt.Errorf("bundle.integrity 素材类型不匹配 %s", name)
		}
	}
	_, hasStorageAPI := p.Files["internal/gameapi/player_data.go"]
	legacyAPI := !hasStorageAPI && Digest(p.Files["internal/gameapi/module.go"]) == "35cc6a3cd1106cdb92f08eb7f1b2540f81240258307a71e5ae7877aedbd8faee"
	previousClientAPI := Digest(p.Files["internal/gameapi/module.go"]) == "adf04a6ad689e52eb5f41b459c38bb14963b69e6d8ae4313e5eaaac7ba6338d5"
	previousWebAPI := Digest(p.Files["web/src/game-api/module.ts"]) == "c1de945af155a843b79ac786e5eb4094dd0ac8c47c1d9234c8c4603de6df8580"
	for name, base := range original.Files {
		if legacyAPI && (name == "internal/gameapi/module.go" || name == "internal/gameapi/player_data.go") {
			continue
		}
		if previousClientAPI && name == "internal/gameapi/module.go" || previousWebAPI && name == "web/src/game-api/module.ts" {
			continue
		}
		if _, ok := p.Files[name]; !ok {
			if requiredWorkspaceFile(p.Meta.Source, name) {
				return fmt.Errorf("bundle.contents 缺少固定契约或游戏入口 %s", name)
			}
			continue
		}
		if protectedWorkspaceFile(p.Meta.Source, name) {
			if !bytes.Equal(base, p.Files[name]) {
				return fmt.Errorf("bundle.license 原始许可、验收夹具或登记素材已改变 %s", name)
			}
		}
	}
	if changedWorkspaceRuleTest(original, p) && !hasAuthorRuleTest(original, p) {
		return fmt.Errorf("project.tests 修改或拆分示范测试后须提供可执行的作者规则测试")
	}
	for name := range p.Files {
		if _, exists := original.Files[name]; exists {
			continue
		}
		if _, ok := p.Meta.Artwork[name]; ok {
			continue
		}
		if !strings.HasPrefix(name, "games/"+p.Meta.Source+"/") {
			return fmt.Errorf("project.layout 未授权的共享文件 %s", name)
		}
		rel := strings.TrimPrefix(name, "games/"+p.Meta.Source+"/")
		if (strings.HasPrefix(rel, "web/") && (strings.HasSuffix(name, ".tsx") || strings.HasSuffix(name, ".ts") || strings.HasSuffix(name, ".css"))) || (strings.HasPrefix(rel, "server/") && strings.HasSuffix(name, ".go")) {
			continue
		}
		if strings.Contains(name, "/assets/public/") {
			return fmt.Errorf("bundle.license 新增素材尚未登记许可 %s", name)
		}
		return fmt.Errorf("project.layout 新代码仅可添加到 server 和 web 目录 %s", name)
	}
	return nil
}
func (d Docker) Verify(ctx context.Context, p *Project, raw []byte) (Build, error) {
	var result Build
	if err := CheckRealtimeAdmission(p.Meta, false, nil); err != nil {
		return result, err
	}
	out, err := d.Compile(ctx, raw)
	if err != nil {
		return result, err
	}
	runtime, err := Load(ctx, p.Meta, out)
	if err != nil {
		return result, err
	}
	defer runtime.Close()
	if err = CheckRealtimeAdmission(p.Meta, runtime.Module.Realtime, &out); err != nil {
		return result, err
	}
	proof, err := Probe(ctx, runtime)
	if err != nil {
		return result, err
	}
	if err = d.Render(ctx, raw, out, proof); err != nil {
		return result, err
	}
	result = Build{Output: out, Probe: proof}
	if runtime.Module.Realtime {
		if p.Meta.Fluency == nil || d.Fluency == nil {
			return Build{}, errors.New("fluency.missing 即时游戏缺少场景声明或可信真实房间实测")
		}
		result.Fluency, err = d.Fluency(ctx, p, out)
		if err != nil {
			return result, err
		}
		if err = ValidateFluency(p, out, result.Fluency); err != nil {
			return result, err
		}
	}
	return result, nil
}
