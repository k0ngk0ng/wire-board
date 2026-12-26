package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/k0ngk0ng/wire-board/games"
	"github.com/k0ngk0ng/wire-board/internal/server"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type station struct {
	sync.Mutex
	directory, temporary, address, key, tag string
	portal                                  *template.Template
	handler                                 http.Handler
	client                                  *server.Server
	compiler                                *httptest.Server
	busy                                    bool
	problem                                 string
	started                                 bool
	activity                                atomic.Int64
	closing                                 context.CancelFunc
	work                                    sync.WaitGroup
}

func launchLocal() error {
	path, err := os.Executable()
	if err != nil {
		return err
	}
	dir := filepath.Join(filepath.Dir(path), "Resources")
	if runtime.GOOS == "darwin" {
		dir = filepath.Join(filepath.Dir(filepath.Dir(path)), "Resources")
		env := os.Getenv("PATH")
		os.Setenv("PATH", env+":/usr/local/bin:/opt/homebrew/bin:"+filepath.Join(os.Getenv("HOME"), ".orbstack", "bin"))
	}
	portal, err := template.ParseFiles(filepath.Join(dir, "portal.html"))
	if err != nil {
		return err
	}
	work := filepath.Dir(filepath.Dir(path))
	if runtime.GOOS == "darwin" {
		work = filepath.Dir(filepath.Dir(work))
	}
	tmp, err := os.MkdirTemp(work, "local-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	os.Setenv("TMPDIR", tmp)
	os.Setenv("TEMP", tmp)
	os.Setenv("TMP", tmp)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	secret := make([]byte, 32)
	if _, err = rand.Read(secret); err != nil {
		listener.Close()
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	local := &station{directory: dir, temporary: tmp, address: listener.Addr().String(), key: hex.EncodeToString(secret), portal: portal, closing: cancel}
	local.tag = "joyverse-verify-local:" + local.key[:12]
	local.activity.Store(time.Now().Unix())
	host := &http.Server{Handler: local.route(ctx), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if e := host.Serve(listener); e != nil && e != http.ErrServerClosed {
			cancel()
		}
	}()
	url := "http://" + local.address + "/start/" + local.key
	if os.Getenv("STUDIO_LAUNCH_TEST") == "1" {
		fmt.Println(url)
	} else if runtime.GOOS == "darwin" {
		err = exec.Command("/usr/bin/open", url).Run()
	} else if runtime.GOOS == "windows" {
		err = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url).Run()
	} else {
		fmt.Println(url)
	}
	if err != nil {
		cancel()
	}
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
		case <-ticker.C:
			if time.Now().Unix()-local.activity.Load() >= 3600 {
				cancel()
			}
		}
	}
	stop, done := context.WithTimeout(context.Background(), 6*time.Second)
	defer done()
	if host.Shutdown(stop) != nil {
		host.Close()
	}
	local.work.Wait()
	if local.client != nil {
		local.client.Close()
	}
	if local.compiler != nil {
		local.compiler.Close()
	}
	if local.started {
		cleanup, end := context.WithTimeout(context.Background(), 30*time.Second)
		defer end()
		exec.CommandContext(cleanup, "docker", "image", "rm", local.tag).Run()
	}
	return err
}

func (l *station) route(ctx context.Context) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != l.address {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'")
		if r.URL.Path == "/start/"+l.key && r.Method == "GET" {
			http.SetCookie(w, &http.Cookie{Name: "studio_lab", Value: l.key, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
			http.Redirect(w, r, "/control", 303)
			return
		}
		cookie, err := r.Cookie("studio_lab")
		if err != nil || cookie.Value != l.key || r.Method == "POST" && r.Header.Get("Origin") != "http://"+l.address {
			http.Error(w, "当前验收会话无效", 403)
			return
		}
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			l.activity.Store(time.Now().Unix())
		}
		l.Lock()
		handler := l.handler
		busy, problem := l.busy, l.problem
		l.Unlock()
		switch r.Method + " " + r.URL.Path {
		case "GET /control":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			l.portal.Execute(w, map[string]any{"Ready": handler != nil, "Busy": busy, "Problem": problem})
		case "POST /shutdown":
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			fmt.Fprint(w, "本机验收已结束。可以关闭此页。")
			l.closing()
		case "POST /bootstrap":
			l.Lock()
			if l.handler == nil && !l.busy {
				l.busy = true
				l.started = true
				l.problem = ""
				l.work.Add(1)
				go func() {
					defer l.work.Done()
					err := l.setup(ctx)
					l.Lock()
					l.busy = false
					if err != nil {
						l.problem = err.Error()
					}
					l.Unlock()
				}()
			}
			l.Unlock()
			http.Redirect(w, r, "/control", 303)
		case "POST /identity":
			if handler == nil {
				http.Error(w, "尚未就绪", 409)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 1024)
			name := map[string]string{"creator": "Creator", "reviewer": "Inspector"}[r.FormValue("role")]
			if name == "" {
				http.NotFound(w, r)
				return
			}
			result := l.account(handler, "login", name)
			if result.Code != 200 {
				http.Error(w, "登录失败", 500)
				return
			}
			for _, cookie := range result.Result().Cookies() {
				http.SetCookie(w, cookie)
			}
			http.Redirect(w, r, "/#sdk", 303)
		default:
			if handler == nil {
				http.NotFound(w, r)
				return
			}
			handler.ServeHTTP(w, r)
		}
	})
}

func (l *station) account(handler http.Handler, mode, name string) *httptest.ResponseRecorder {
	data := map[string]string{"name": name, "password": l.key[20:48]}
	if mode == "register" {
		data["invite"] = l.key[:20]
	}
	body, _ := json.Marshal(data)
	req := httptest.NewRequest("POST", "/api/"+mode, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	return res
}

func (l *station) setup(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	build := exec.CommandContext(ctx, "docker", "build", "-t", l.tag, "-f", "sdk/studio/Dockerfile", ".")
	build.Dir = filepath.Join(l.directory, "compiler")
	if err := build.Run(); err != nil {
		return fmt.Errorf("未能准备构建镜像，请确认 Docker 正在运行、网络可用，并检查剩余磁盘空间。")
	}
	result, err := exec.CommandContext(ctx, "docker", "inspect", "--format", "{{.Id}}", l.tag).Output()
	image := strings.TrimSpace(string(result))
	if err != nil || !studio.PinnedImage(image) {
		return fmt.Errorf("无法核实编译器版本")
	}
	compiler := httptest.NewServer(studio.Worker(studio.Docker{Image: image, Work: l.temporary}, filepath.Join(l.directory, "catalog"), l.key))
	app, err := server.New(server.Config{Version: "studio-local", Origin: "http://" + l.address, DataDir: filepath.Join(l.temporary, "data"), Modules: games.Modules(), InviteCode: l.key[:20], AdminUsername: "Inspector", AdminPassword: l.key[20:48], ClientLoading: true, StudioURL: compiler.URL, StudioToken: l.key}, os.DirFS(filepath.Join(l.directory, "site")))
	if err != nil {
		compiler.Close()
		return fmt.Errorf("验收平台初始化失败")
	}
	handler := app.Handler()
	registration := l.account(handler, "register", "Creator")
	if registration.Code != 200 {
		app.Close()
		compiler.Close()
		return fmt.Errorf("验收账号初始化失败")
	}
	l.Lock()
	l.client = app
	l.handler = handler
	l.compiler = compiler
	l.Unlock()
	return nil
}
