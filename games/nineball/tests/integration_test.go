package nineball_test

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/games"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func registered(t *testing.T) gameapi.Module {
	t.Helper()
	for _, mod := range games.Modules() {
		if mod.ID == "nineball" {
			if mod.Validate() != nil || mod.Controls == nil || mod.MinPlayers != 2 || mod.MaxPlayers != 2 || mod.BotAction == nil || mod.Reclaim == nil {
				t.Fatal("incomplete nineball registration")
			}
			return mod
		}
	}
	t.Fatal("nineball is not registered")
	return gameapi.Module{}
}

func serve(t *testing.T, dir string, files fs.FS, loading bool) *httptest.Server {
	t.Helper()
	host, err := server.New(server.Config{DataDir: dir, ClientLoading: loading, InviteCode: "nineball-local", Modules: []gameapi.Module{registered(t)}}, files)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(host.Handler())
	t.Cleanup(func() { ts.Close(); host.Close() })
	return ts
}

type object = map[string]any

func TestNineballRoomLifecycle(t *testing.T) {
	dir := t.TempDir()
	files := fstest.MapFS{"index.html": {Data: []byte("nineball")}}
	var endpoint string
	open := func(t *testing.T) { endpoint = serve(t, dir, files, false).URL }
	var clients []*http.Client
	call := func(i int, path string, input object, status int) object {
		t.Helper()
		method := "GET"
		if input != nil {
			method = "POST"
		}
		raw, _ := json.Marshal(input)
		req, err := http.NewRequest(method, endpoint+"/api/"+path, bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := clients[i].Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var data object
		decoder := json.NewDecoder(resp.Body)
		decoder.UseNumber()
		if err = decoder.Decode(&data); err != nil || resp.StatusCode != status {
			t.Fatalf("%s status=%d want=%d err=%v data=%v", path, resp.StatusCode, status, err, data)
		}
		return data
	}
	room := func(i int) object { return call(i, "state", nil, 200)["room"].(object) }
	view := func(i int) object { return room(i)["game"].(object)["data"].(object) }
	var id string
	var before object
	t.Run("authenticated", func(t *testing.T) {
		open(t)
		for i, name := range []string{"九球红方", "九球蓝方", "九球观众"} {
			jar, _ := cookiejar.New(nil)
			clients = append(clients, &http.Client{Jar: jar, Timeout: 10 * time.Second})
			call(i, "register", object{"name": name, "password": "nineball-session-test", "invite": "nineball-local"}, 200)
		}
		call(0, "rooms", object{"kind": "nineball", "capacity": 1}, 400)
		r := call(0, "rooms", object{"kind": "nineball", "capacity": 2}, 201)
		id = "rooms/" + r["id"].(string)
		command := func(i int, kind, nonce string) {
			call(i, id, object{"type": kind, "version": room(0)["version"], "nonce": "nineball-room-" + nonce}, 200)
		}
		command(1, "join", "player")
		command(0, "ready", "ready0")
		command(1, "ready", "ready1")
		command(0, "start", "start")
		call(2, id+"/watch", object{}, 200)
		if view(0)["canAct"] != true || view(1)["canAct"] != false || view(2)["canAct"] != false || view(2)["you"] != json.Number("-1") {
			t.Fatal("bad seat permissions")
		}
		r = room(0)
		deadline, err := r["turnDeadline"].(json.Number).Int64()
		if err != nil {
			t.Fatal(err)
		}
		remaining := deadline - time.Now().UnixMilli()
		if remaining < 55000 || remaining > 60000 {
			t.Fatalf("turn budget %d ms", remaining)
		}
		payload := object{"type": "action", "nonce": "nineball-action-first", "version": r["version"], "action": object{"type": "shoot", "angle": 0, "power": 1, "ply": 0}}
		call(1, id, payload, 400)
		call(2, id, payload, 400)
		call(0, id, payload, 200)
		call(0, id, payload, 200)
		for until := time.Now().Add(4 * time.Second); view(0)["phase"] == "rolling" && time.Now().Before(until); {
			time.Sleep(40 * time.Millisecond)
		}
		before = view(1)
		if before["phase"] != "place" || before["ply"] != json.Number("1") || before["canAct"] != true {
			t.Fatal("replay or foul error", before)
		}
	})
	if t.Failed() {
		return
	}
	open(t)
	if !reflect.DeepEqual(before, view(1)) {
		t.Fatal("restart lost turn")
	}
	for i, enabled := range []bool{true, false} {
		call(0, id, object{"type": "autoplay", "enabled": enabled, "version": room(0)["version"], "nonce": []string{"nineball-auto-start", "nineball-auto-cancel"}[i]}, 200)
		if room(0)["seats"].([]any)[0].(object)["autoPlay"] == true != enabled {
			t.Fatal("wrong seat control")
		}
	}
	call(1, id, object{"type": "action", "nonce": "nineball-placement-1", "version": room(1)["version"], "action": object{"type": "place", "x": 45000, "y": 45000, "ply": 1}}, 200)
	if view(1)["phase"] != "aim" || view(1)["ply"] != json.Number("2") {
		t.Fatal("placement failed")
	}
}

func TestNineballBrowser(t *testing.T) {
	if os.Getenv("NINEBALL_BROWSER") != "1" {
		t.Skip("opt-in browser acceptance")
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(root, ".local/nineball/verification/browser")
	if err = os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	dist := filepath.Join(root, ".local/nineball/dist")
	if _, err = os.Stat(filepath.Join(dist, "game-load-manifest.json")); err != nil {
		t.Fatal(err)
	}
	ts := serve(t, t.TempDir(), os.DirFS(dist), true)
	cmd := exec.Command("node", "games/nineball/tests/browser.mjs", ts.URL)
	cmd.Dir = root
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err = cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
