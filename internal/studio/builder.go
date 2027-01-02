package studio

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type Output struct {
	Digest    string `json:"digest"`
	Toolchain string `json:"toolchain"`
	Program   []byte `json:"program"`
	Board     []byte `json:"board"`
	Style     []byte `json:"style"`
	Browser   []byte `json:"browser,omitempty"`
}

func (o Output) Identity() string {
	value := Format + "|" + o.Digest + "|" + o.Toolchain + "|" + Digest(o.Program) + "|" + Digest(o.Board) + "|" + Digest(o.Style)
	if len(o.Browser) > 0 {
		value += "|browser|" + Digest(o.Browser)
	}
	return Digest([]byte(value))
}

func validBrowser(spec Spec, program []byte) bool {
	return !spec.Prediction && len(program) == 0 || spec.Prediction && len(program) >= 8 && len(program) <= 16<<20 && bytes.Equal(program[:8], []byte{0, 97, 115, 109, 1, 0, 0, 0})
}

type Docker struct {
	Image   string
	Work    string
	Fluency func(context.Context, *Project, Output) (*FluencyReport, error)
}
type limitedBuffer struct {
	bytes.Buffer
	max int
}

func PinnedImage(image string) bool {
	return strings.HasPrefix(image, "sha256:") && ValidDigest(strings.TrimPrefix(image, "sha256:"))
}
func (b *limitedBuffer) ReadFrom(r io.Reader) (int64, error) {
	return io.Copy(struct{ io.Writer }{b}, r)
}
func (b *limitedBuffer) Write(data []byte) (int, error) {
	if len(data) > b.max-b.Len() {
		return 0, fmt.Errorf("sandbox.limits 输出过大")
	}
	return b.Buffer.Write(data)
}
func sandboxArguments(name, abs, image, command string) []string {
	args := []string{"run", "--pull=never", "--rm", "--init", "--name", name, "--network=none", "--read-only", "--user", "10001:10001", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=192", "--cpus=2", "--memory=2048m", "--memory-swap=2048m", "--ulimit", "nofile=1024:1024", "--tmpfs", "/tmp:rw,nosuid,nodev,exec,size=1024m,mode=1777", "--mount", "type=bind,source=" + abs + ",target=/input,readonly"}
	if command == "fluency-host" {
		args = append(args, "--cpuset-cpus=0-1")
	}
	return append(args, "--entrypoint", "node", image, "/kit/tool/"+command+".mjs")
}

func (d Docker) run(ctx context.Context, files map[string][]byte, command string) ([]byte, error) {
	if !PinnedImage(d.Image) || d.Work == "" {
		return nil, fmt.Errorf("未配置隔离编译环境")
	}
	if err := os.MkdirAll(d.Work, 0700); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(d.Work, "sandbox-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	for name, data := range files {
		if !filepath.IsLocal(name) {
			return nil, fmt.Errorf("project.layout %s", name)
		}
		dest := filepath.Join(dir, name)
		if err = os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
			return nil, err
		}
		if err = os.WriteFile(dest, data, 0444); err != nil {
			return nil, err
		}
	}
	if err = filepath.WalkDir(dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return os.Chmod(name, 0755)
		}
		return os.Chmod(name, 0444)
	}); err != nil {
		return nil, err
	}
	abs, err := filepath.Abs(dir)
	if err != nil || strings.Contains(abs, ",") {
		return nil, fmt.Errorf("无效的构建目录")
	}
	name := "joyverse-verify-" + filepath.Base(dir)
	ctx, cancel := context.WithTimeout(ctx, 150*time.Second)
	defer cancel()
	args := sandboxArguments(name, abs, d.Image, command)
	child := exec.CommandContext(ctx, "docker", args...)
	out := &limitedBuffer{max: MaxOutput}
	errors := &limitedBuffer{max: 16384}
	child.Stdout = out
	child.Stderr = errors
	if err = child.Run(); err != nil {
		clean, stop := context.WithTimeout(context.Background(), 12*time.Second)
		defer stop()
		_ = exec.CommandContext(clean, "docker", "rm", "-f", name).Run()
		if ctx.Err() != nil {
			return nil, fmt.Errorf("sandbox.limits 构建或验证超时")
		}
		diagnostic := strings.TrimSpace(strings.ReplaceAll(errors.String(), abs, "<input>"))
		if len(diagnostic) > 3200 {
			diagnostic = diagnostic[:3200]
		}
		problem := fmt.Errorf("build.%s %v %s", map[string]string{"build": "compile", "check": "render", "fluency-host": "fluency"}[command], err, diagnostic)
		if command == "fluency-host" {
			return out.Bytes(), problem
		}
		return nil, problem
	}
	return out.Bytes(), nil
}

func (d Docker) Compile(ctx context.Context, raw []byte) (Output, error) {
	var o Output
	p, err := ReadProject(raw)
	if err != nil {
		return o, err
	}
	data, err := d.run(ctx, p.Files, "build")
	if err != nil {
		return o, err
	}
	if err = json.Unmarshal(data, &o); err != nil || len(o.Program) == 0 || len(o.Board) == 0 || !validBrowser(p.Meta, o.Browser) {
		return o, fmt.Errorf("bundle.rebuild 构建产物无效")
	}
	o.Digest = p.Digest
	o.Toolchain = d.Image
	return o, nil
}

func (d Docker) RunFluency(ctx context.Context, raw []byte, out Output) ([]byte, error) {
	if out.Digest != Digest(raw) || out.Toolchain != d.Image {
		return nil, fmt.Errorf("fluency.binding 实测原包或产物不属于固定工具链")
	}
	compiled, err := json.Marshal(out)
	if err != nil {
		return nil, err
	}
	return d.run(ctx, map[string][]byte{"source.zip": raw, "compiled.json": compiled}, "fluency-host")
}
func (d Docker) Render(ctx context.Context, raw []byte, out Output, probe ProbeResult) error {
	p, err := ReadProject(raw)
	if err != nil {
		return err
	}
	frame, _, err := Frame(p, out)
	if err != nil {
		return err
	}
	encoded, err := json.Marshal(probe)
	if err != nil {
		return err
	}
	b, err := d.run(ctx, map[string][]byte{"frame.html": frame, "probe.json": encoded}, "check")
	if err != nil {
		return err
	}
	var result struct {
		Passed bool
		Checks []json.RawMessage
	}
	if json.Unmarshal(b, &result) != nil || !result.Passed || len(result.Checks) != 4 {
		return fmt.Errorf("device.play 设备实测缺失")
	}
	return nil
}

func Payload(project *Project, o Output) ([]byte, error) {
	if project.Digest != o.Digest {
		return nil, fmt.Errorf("bundle.integrity 产物属于其他工程")
	}
	if !validBrowser(project.Meta, o.Browser) {
		return nil, fmt.Errorf("bundle.integrity 浏览器规则程序与工程声明不匹配")
	}
	assets := map[string]string{}
	root := "games/" + project.Meta.Source + "/assets/public"
	formats := map[string]string{".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".flac": "audio/flac", ".json": "application/json"}
	for name, data := range project.Files {
		if !strings.HasPrefix(name, root+"/") {
			continue
		}
		mime, ok := formats[strings.ToLower(filepath.Ext(name))]
		if !ok {
			return nil, fmt.Errorf("bundle.contents 未支持的公开素材 %s", name)
		}
		if mime == "application/json" && !json.Valid(data) || strings.HasPrefix(mime, "image/") && http.DetectContentType(data) != mime {
			return nil, fmt.Errorf("bundle.integrity 素材格式不匹配 %s", name)
		}
		if (mime == "audio/wav" || mime == "audio/flac") && artworkMIME(name, data) != mime {
			return nil, fmt.Errorf("bundle.integrity 无损声音格式不匹配 %s", name)
		}
		assets[strings.TrimPrefix(name, root)] = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
	}
	payload := map[string]any{"assets": assets, "style": string(o.Style), "board": string(o.Board)}
	if project.Meta.Prediction {
		payload["runtime"] = map[string]any{"program": base64.StdEncoding.EncodeToString(o.Browser)}
	}
	return json.Marshal(payload)
}
func Frame(project *Project, o Output) ([]byte, string, error) {
	body, err := Payload(project, o)
	if err != nil {
		return nil, "", err
	}
	return Shell(body, o)
}
func Shell(body []byte, o Output) ([]byte, string, error) {
	boot := `(()=>{let started=false;function load(data){if(started)return;started=true;document.getElementById("files").textContent=JSON.stringify(data.assets);globalThis.__studioRuntime=data.runtime??null;const css=document.createElement("style");css.textContent=data.style;document.head.append(css);const script=document.createElement("script");script.textContent=data.board instanceof Uint8Array?new TextDecoder().decode(data.board):data.board;document.body.append(script)}const content=document.getElementById("content");if(content.textContent){load(JSON.parse(content.textContent));return}addEventListener("message",e=>{if(e.source===parent&&e.data?.type==="project")load(e.data.content)});parent.postMessage({type:"receive-project",binary:true},"*")})()`
	loader := boot
	if len(o.Browser) > 0 && !bytes.Contains(o.Board, []byte("__studioRuntime")) {
		loader = `(()=>{let started=false;function load(data){if(started)return;started=true;document.getElementById("files").textContent=JSON.stringify(data.assets);document.getElementById("runtime").textContent=JSON.stringify(data.runtime??null);const css=document.createElement("style");css.textContent=data.style;document.head.append(css);const script=document.createElement("script");script.textContent=data.board;document.body.append(script)}const content=document.getElementById("content");if(content.textContent){load(JSON.parse(content.textContent));return}addEventListener("message",e=>{if(e.source===parent&&e.data?.type==="project")load(e.data.content)});parent.postMessage({type:"receive-project"},"*")})()`
	}
	hash := func(data []byte) string {
		sum := sha256.Sum256(data)
		return "'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"
	}
	policy := "default-src 'none'; script-src " + hash([]byte(loader)) + " " + hash(o.Board) + "; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"
	if len(o.Browser) > 0 {
		policy = strings.Replace(policy, "; style-src", " 'wasm-unsafe-eval'; style-src", 1)
	}
	page := `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="` + policy + `"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{background:#121212;color:white;margin:0;font:15px system-ui}button{font:inherit;color:inherit;background:#262626;padding:8px;border-radius:10px;border:0;cursor:pointer}button:disabled{opacity:.55}#board{width:100%;min-height:100vh}</style><div id="board"></div><script id="files" type="application/json"></script><script id="runtime" type="application/json"></script><script id="content" type="application/json">` + string(body) + `</script><script>` + loader + `</script></html>`
	return []byte(page), policy + "; frame-ancestors 'self'; sandbox allow-scripts", nil
}
