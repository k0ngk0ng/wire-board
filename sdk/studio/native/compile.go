package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"

	"github.com/evanw/esbuild/pkg/api"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func (e *engine) tool(ctx context.Context, dir, target, name string, args ...string) error {
	if name != "compile" && name != "link" {
		return fmt.Errorf("build.go 非法工具")
	}
	if target != "wasip1" && target != "js" {
		return fmt.Errorf("build.go 非法规则目标")
	}
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	cmd := exec.CommandContext(ctx, filepath.Join(e.root, name), args...)
	cmd.Dir = dir
	cmd.Env = []string{"GOOS=" + target, "GOARCH=wasm", "GOROOT=" + e.root, "GOMAXPROCS=2", "TMPDIR=" + dir, "TMP=" + dir, "TEMP=" + dir, "SystemRoot=" + os.Getenv("SystemRoot")}
	hidden(cmd)
	log, err := cmd.CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(strings.ReplaceAll(string(log), dir, "<工程>"))
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("build.go %.3000s", msg)
	}
	return nil
}
func (e *engine) rules(ctx context.Context, p *studio.Project) ([]byte, error) {
	return e.rulesTarget(ctx, p, false)
}
func (e *engine) rulesTarget(ctx context.Context, p *studio.Project, browser bool) ([]byte, error) {
	target, library, bridgeName := "wasip1", "lib.json", "bridge.go.in"
	if browser {
		if !p.Meta.Prediction || p.Meta.Source != "realtime" {
			return nil, fmt.Errorf("project.prediction 只有声明客户端规则的即时工程可构建")
		}
		target, library, bridgeName = "js", "lib-browser.json", "browser-bridge.go.in"
	}
	if e.owner == "" || !filepath.IsAbs(e.owner) || !regexp.MustCompile(`^[a-z][a-z0-9_]{1,30}$`).MatchString(p.Meta.ID) {
		return nil, fmt.Errorf("build.go 请先选择有效的工程目录")
	}
	workspace, err := os.OpenRoot(e.owner)
	if err != nil {
		return nil, err
	}
	defer workspace.Close()
	for _, parent := range []string{".local", filepath.Join(".local", p.Meta.ID), filepath.Join(".local", p.Meta.ID, "studio-build")} {
		info, failure := workspace.Lstat(parent)
		if failure == nil && info.Mode()&os.ModeSymlink != 0 {
			return nil, fmt.Errorf("build.go 工程缓存目录不能使用链接")
		}
		if failure != nil && !os.IsNotExist(failure) {
			return nil, failure
		}
	}
	base := filepath.Join(e.owner, ".local", p.Meta.ID, "studio-build")
	if err := os.MkdirAll(base, 0700); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(base, "rules-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	libs := map[string]string{}
	raw, err := os.ReadFile(filepath.Join(e.root, library))
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &libs); err != nil {
		return nil, err
	}
	var cfg strings.Builder
	for pkg, file := range libs {
		fmt.Fprintf(&cfg, "packagefile %s=%s\n", pkg, filepath.Join(e.root, file))
	}
	const prefix = "github.com/k0ngk0ng/wire-board/"
	game := "games/" + p.Meta.Source + "/"
	sources := map[string][]string{}
	dependencies := map[string][]string{}
	for name, data := range p.Files {
		if !strings.HasPrefix(name, game) || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		code := strings.TrimPrefix(name, game)
		top, _, _ := strings.Cut(code, "/")
		if top != "server" && top != "engine" && top != "maps" {
			continue
		}
		if bytes.Contains(data, []byte("//go:")) {
			return nil, fmt.Errorf("project.lint 禁止编译器指令 %s", name)
		}
		f, err := parser.ParseFile(token.NewFileSet(), name, data, parser.ImportsOnly)
		if err != nil {
			return nil, err
		}
		pkg := prefix + path.Dir(name)
		for _, im := range f.Imports {
			key, err := strconv.Unquote(im.Path.Value)
			if err != nil {
				return nil, err
			}
			if strings.HasPrefix(key, prefix+game) {
				dependencies[pkg] = append(dependencies[pkg], key)
			} else if _, ok := libs[key]; !ok || strings.Contains("/"+key+"/", "/internal/") && key != prefix+"internal/gameapi" {
				return nil, fmt.Errorf("project.dependencies %s 不支持 %s", name, key)
			}
		}
		src := filepath.Join(dir, filepath.FromSlash(name))
		if err = os.MkdirAll(filepath.Dir(src), 0700); err != nil {
			return nil, err
		}
		if err = os.WriteFile(src, data, 0600); err != nil {
			return nil, err
		}
		sources[pkg] = append(sources[pkg], filepath.FromSlash(name))
	}
	bridge, err := os.ReadFile(filepath.Join(e.root, bridgeName))
	if err != nil {
		return nil, err
	}
	bridge = bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte(p.Meta.Source))
	bridge = bytes.ReplaceAll(bridge, []byte("PREDICTION_ENABLED"), []byte(strconv.FormatBool(p.Meta.Prediction)))
	if err = os.WriteFile(filepath.Join(dir, "main.go"), bridge, 0600); err != nil {
		return nil, err
	}
	sources["main"] = []string{"main.go"}
	dependencies["main"] = []string{prefix + game + "server"}
	seen := map[string]bool{}
	var compile func(string) error
	compile = func(pkg string) error {
		if value, found := seen[pkg]; found {
			if value {
				return nil
			}
			return fmt.Errorf("build.go 循环导入 %s", pkg)
		}
		seen[pkg] = false
		files := sources[pkg]
		if len(files) == 0 {
			return fmt.Errorf("build.go 缺少包 %s", pkg)
		}
		slices.Sort(files)
		for _, dep := range dependencies[pkg] {
			if err := compile(dep); err != nil {
				return err
			}
		}
		if err := os.WriteFile(filepath.Join(dir, "packages"), []byte(cfg.String()), 0600); err != nil {
			return err
		}
		object := fmt.Sprintf("module-%s.a", studio.Digest([]byte(pkg))[:16])
		args := []string{"-pack", "-complete", "-p", pkg, "-trimpath", dir + "=>.", "-importcfg", "packages", "-o", object}
		if err := e.tool(ctx, dir, target, "compile", append(args, files...)...); err != nil {
			return err
		}
		seen[pkg] = true
		if pkg == "main" {
			return e.tool(ctx, dir, target, "link", "-s", "-w", "-buildid=", "-importcfg", "packages", "-o", "rules.wasm", object)
		}
		fmt.Fprintf(&cfg, "packagefile %s=%s\n", pkg, object)
		return nil
	}
	if err = compile("main"); err != nil {
		return nil, err
	}
	return os.ReadFile(filepath.Join(dir, "rules.wasm"))
}

var nodeImport = regexp.MustCompile(`["'](node:[^"']+)["']`)
var blocked = regexp.MustCompile(`\b(fetch|WebSocket|XMLHttpRequest|localStorage|sessionStorage|indexedDB|importScripts|eval|SharedWorker|EventSource|postMessage|sendBeacon|serviceWorker|Worker)\s*[.(\[]`)
var privilegedRuntime = regexp.MustCompile(`\b(WebAssembly|Go|studioClientRules)\b`)
var externalCSS = regexp.MustCompile(`(?i)@import|url\(\s*["']?(https?:|//)`)

func (e *engine) board(p *studio.Project) ([]byte, []byte, error) {
	modules := []string{}
	raw, err := os.ReadFile(filepath.Join(e.root, "modules.json"))
	if err != nil {
		return nil, nil, err
	}
	if err = json.Unmarshal(raw, &modules); err != nil {
		return nil, nil, err
	}
	runtimeJS, err := os.ReadFile(filepath.Join(e.root, "platform.js"))
	if err != nil {
		return nil, nil, err
	}
	if p.Meta.Prediction {
		support, failure := os.ReadFile(filepath.Join(e.root, "wasm_exec.js"))
		if failure != nil {
			return nil, nil, failure
		}
		runtimeJS = append(append(support, '\n'), runtimeJS...)
	}
	css, err := os.ReadFile(filepath.Join(e.root, "platform.css"))
	if err != nil {
		return nil, nil, err
	}
	frame, err := os.ReadFile(filepath.Join(e.root, "frame.tsx"))
	if err != nil {
		return nil, nil, err
	}
	prefix := "games/" + p.Meta.Source + "/"
	files := map[string]string{"frame.tsx": strings.ReplaceAll(string(frame), "SOURCE_ID", p.Meta.Source)}
	for file, data := range p.Files {
		if !strings.HasPrefix(file, prefix) || strings.HasPrefix(file, prefix+"shared/poker/") {
			continue
		}
		if strings.HasPrefix(file, prefix+"web/") && (strings.HasSuffix(file, ".ts") || strings.HasSuffix(file, ".tsx") || strings.HasSuffix(file, ".css")) {
			if !codeFile.MatchString(file) {
				return nil, nil, fmt.Errorf("project.lint %s 文件命名或类型错误", file)
			}
			test := regexp.MustCompile(`\.(test|spec)\.tsx?$`).MatchString(file)
			for _, match := range nodeImport.FindAllSubmatch(data, -1) {
				mod := string(match[1])
				if !test || !(mod == "node:test" || mod == "node:assert" || mod == "node:assert/strict") {
					return nil, nil, fmt.Errorf("project.lint %s 不支持 %s", file, mod)
				}
			}
		}
		switch path.Ext(file) {
		case ".ts", ".tsx":
			if match := privilegedRuntime.Find(data); match != nil {
				return nil, nil, fmt.Errorf("project.lint %s 必须通过平台客户端规则接口调用 %s", file, match)
			}
			if match := blocked.Find(data); match != nil {
				return nil, nil, fmt.Errorf("project.lint %s 禁止使用 %s", file, match)
			}
		case ".json":
			if !json.Valid(data) {
				return nil, nil, fmt.Errorf("build.react JSON 无效 %s", file)
			}
		case ".css":
			if externalCSS.Match(data) {
				return nil, nil, fmt.Errorf("project.lint 禁止远程样式 %s", file)
			}
		default:
			continue
		}
		files[file] = string(data)
	}
	loaders := map[string]api.Loader{".ts": api.LoaderTS, ".tsx": api.LoaderTSX, ".css": api.LoaderCSS, ".json": api.LoaderJSON}
	resolver := api.Plugin{Name: "studio", Setup: func(build api.PluginBuild) {
		build.OnResolve(api.OnResolveOptions{Filter: ".*"}, func(a api.OnResolveArgs) (api.OnResolveResult, error) {
			key := a.Path
			if strings.HasPrefix(key, ".") {
				key = path.Join(path.Dir(a.Importer), key)
			}
			key = strings.TrimSuffix(strings.TrimSuffix(key, ".tsx"), ".ts")
			if key == "web/src/ui/theme.css" || slices.Contains(modules, key) {
				return api.OnResolveResult{Path: key, Namespace: "platform"}, nil
			}
			for _, ext := range []string{"", ".ts", ".tsx", "/index.ts", "/index.tsx"} {
				if _, ok := files[key+ext]; ok {
					return api.OnResolveResult{Path: key + ext, Namespace: "game"}, nil
				}
			}
			return api.OnResolveResult{}, fmt.Errorf("project.dependencies 不支持 %s", key)
		})
		build.OnLoad(api.OnLoadOptions{Filter: ".*", Namespace: "game"}, func(a api.OnLoadArgs) (api.OnLoadResult, error) {
			text := files[a.Path]
			return api.OnLoadResult{Contents: &text, Loader: loaders[path.Ext(a.Path)]}, nil
		})
		build.OnLoad(api.OnLoadOptions{Filter: ".*", Namespace: "platform"}, func(a api.OnLoadArgs) (api.OnLoadResult, error) {
			text := "module.exports=globalThis.__studioModules[" + strconv.Quote(a.Path) + "]"
			if a.Path == "web/src/ui/theme.css" {
				text = ""
			}
			return api.OnLoadResult{Contents: &text, Loader: api.LoaderJS}, nil
		})
	}}
	result := api.Build(api.BuildOptions{EntryPoints: []string{"frame.tsx"}, Bundle: true, Write: false, Outfile: "game.js", Platform: api.PlatformBrowser, Target: api.ES2022, JSX: api.JSXAutomatic, Format: api.FormatIIFE, MinifyIdentifiers: true, MinifySyntax: true, MinifyWhitespace: true, LegalComments: api.LegalCommentsNone, Plugins: []api.Plugin{resolver}, Define: map[string]string{"import.meta.env": `{"PROD":true,"BASE_URL":"/","VITE_CDN_ORIGIN":""}`, "process.env.NODE_ENV": `"production"`}})
	if len(result.Errors) > 0 {
		return nil, nil, fmt.Errorf("build.react %s", api.FormatMessages(result.Errors[:1], api.FormatMessagesOptions{Kind: api.ErrorMessage})[0])
	}
	var board []byte
	for _, output := range result.OutputFiles {
		if strings.HasSuffix(output.Path, ".js") {
			board = append(append(runtimeJS, '\n'), output.Contents...)
		}
		if strings.HasSuffix(output.Path, ".css") {
			css = append(append(css, '\n'), output.Contents...)
		}
	}
	if len(board) == 0 || len(board) > 12<<20 || len(css) > 2<<20 {
		return nil, nil, fmt.Errorf("build.react 界面产物异常")
	}
	return board, css, nil
}
func (e *engine) compile(ctx context.Context, p *studio.Project) (studio.Output, error) {
	out := studio.Output{Digest: p.Digest, Toolchain: trust}
	var err error
	e.step(1, "正在编译界面")
	out.Board, out.Style, err = e.board(p)
	if err != nil {
		return out, err
	}
	e.step(2, "正在编译 Go 规则")
	out.Program, err = e.rules(ctx, p)
	if err == nil && p.Meta.Prediction {
		out.Browser, err = e.rulesTarget(ctx, p, true)
	}
	return out, err
}
