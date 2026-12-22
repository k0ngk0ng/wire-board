package runemaster_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	runemaster "github.com/k0ngk0ng/wire-board/games/runemaster/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

type runeHTTPPerson struct {
	t      *testing.T
	base   string
	client *http.Client
	serial int
}

type runeHTTPTable struct {
	t        *testing.T
	config   server.Config
	host     *server.Server
	endpoint *httptest.Server
	owner    *runeHTTPPerson
	observer *runeHTTPPerson
	out      string
	trace    *os.File
	mu       sync.Mutex
	latest   gameapi.Match
	steps    int
}

type runeHTTPRecord struct {
	Kind     string          `json:"kind"`
	Context  gameapi.Context `json:"context"`
	Action   json.RawMessage `json:"action,omitempty"`
	Snapshot gameapi.Match   `json:"snapshot"`
	SHA256   string          `json:"sha256"`
}

func runeHTTPNumber(value any) int {
	n, ok := value.(json.Number)
	if !ok {
		return -1
	}
	v, err := n.Int64()
	if err != nil {
		return -1
	}
	return int(v)
}

func runeHTTPData(room map[string]any) map[string]any {
	return room["game"].(map[string]any)["data"].(map[string]any)
}

func (person *runeHTTPPerson) request(method, route string, body any, expected int) map[string]any {
	person.t.Helper()
	var payload []byte
	var err error
	if body != nil {
		payload, err = json.Marshal(body)
		if err != nil {
			person.t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, person.base+route, bytes.NewReader(payload))
	if err != nil {
		person.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := person.client.Do(req)
	if err != nil {
		person.t.Fatal(err)
	}
	defer response.Body.Close()
	decoder := json.NewDecoder(response.Body)
	decoder.UseNumber()
	var result map[string]any
	if err = decoder.Decode(&result); err != nil {
		person.t.Fatalf("%s %s response %d: %v", method, route, response.StatusCode, err)
	}
	if response.StatusCode != expected {
		person.t.Fatalf("%s %s got %d want %d: %v", method, route, response.StatusCode, expected, result)
	}
	return result
}

func (person *runeHTTPPerson) state() map[string]any {
	return person.request("GET", "/api/state", nil, http.StatusOK)
}

func (person *runeHTTPPerson) room() map[string]any {
	person.t.Helper()
	room, ok := person.state()["room"].(map[string]any)
	if !ok {
		person.t.Fatal("expected active room")
	}
	return room
}

func (person *runeHTTPPerson) command(kind string, fields map[string]any, status int) map[string]any {
	room := person.room()
	person.serial++
	body := map[string]any{"type": kind, "version": room["version"], "nonce": fmt.Sprintf("rune-http-%012d", person.serial)}
	for key, value := range fields {
		body[key] = value
	}
	return person.request("POST", "/api/rooms/"+room["id"].(string), body, status)
}

func runeHTTPFields(data map[string]any, kind string, a, b int) map[string]any {
	return map[string]any{"type": kind, "session": data["session"], "revision": data["revision"], "a": a, "b": b}
}

func (table *runeHTTPTable) capture(kind string, context gameapi.Context, action json.RawMessage, next gameapi.Match, err error) (gameapi.Match, error) {
	if err != nil {
		return next, err
	}
	table.mu.Lock()
	defer table.mu.Unlock()
	raw, marshalError := json.Marshal(next)
	if marshalError != nil {
		return next, marshalError
	}
	digest := sha256.Sum256(raw)
	record := runeHTTPRecord{Kind: kind, Context: context, Action: action, Snapshot: next, SHA256: fmt.Sprintf("%x", digest)}
	if writeError := json.NewEncoder(table.trace).Encode(record); writeError != nil {
		return next, writeError
	}
	table.latest = next
	table.steps++
	return next, nil
}

func runeNewHTTPTable(t *testing.T, loading bool) *runeHTTPTable {
	t.Helper()
	out, err := filepath.Abs(filepath.Join("..", "..", "..", ".local", "runemaster", "verification", "http", t.Name()))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	dataDir := filepath.Join(out, "database")
	if err = os.RemoveAll(dataDir); err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(dataDir, 0755); err != nil {
		t.Fatal(err)
	}
	trace, err := os.Create(filepath.Join(out, "replay.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	table := &runeHTTPTable{t: t, out: out, trace: trace}
	module := runemaster.Module()
	start, apply, resume, reclaim, restore := module.Start, module.Apply, module.ResumeSaved, module.Reclaim, module.Restore
	module.Start = func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
		next, e := start(c, o)
		return table.capture("start", c, o, next, e)
	}
	module.Apply = func(c gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
		next, e := apply(c, m, a)
		return table.capture("apply", c, a, next, e)
	}
	if resume != nil {
		module.ResumeSaved = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			next, e := resume(c, m)
			return table.capture("resume", c, nil, next, e)
		}
	}
	if reclaim != nil {
		module.Reclaim = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			next, e := reclaim(c, m)
			return table.capture("reclaim", c, nil, next, e)
		}
	}
	if restore != nil {
		module.Restore = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			next, e := restore(c, m)
			return table.capture("restore", c, nil, next, e)
		}
	}
	table.config = server.Config{DataDir: dataDir, InviteCode: "rune-http-invite", AdminUsername: "符文验收管理员", AdminPassword: "rune-http-password", Modules: []gameapi.Module{module}, ClientLoading: loading}
	table.open()
	t.Cleanup(func() {
		table.endpoint.Close()
		table.host.Close()
		table.trace.Close()
		report := map[string]any{"test": t.Name(), "passed": !t.Failed(), "scope": "authenticated HTTP and SQLite, natural board, production module, replayable original contexts", "steps": table.steps, "final": table.latest}
		raw, e := json.MarshalIndent(report, "", "  ")
		if e == nil {
			e = os.WriteFile(filepath.Join(out, "report.json"), raw, 0600)
		}
		if e != nil {
			t.Error(e)
		}
		if e = os.RemoveAll(dataDir); e != nil {
			t.Error(e)
		}
	})
	newPerson := func() *runeHTTPPerson {
		jar, _ := cookiejar.New(nil)
		return &runeHTTPPerson{t: t, base: table.endpoint.URL, client: &http.Client{Jar: jar, Timeout: 10 * time.Second}}
	}
	table.owner, table.observer = newPerson(), newPerson()
	table.owner.request("POST", "/api/login", map[string]any{"name": "符文验收管理员", "password": "rune-http-password"}, 200)
	table.observer.request("POST", "/api/register", map[string]any{"name": "符文验收观众", "password": "rune-http-password", "invite": "rune-http-invite"}, 200)
	return table
}

func (table *runeHTTPTable) open() {
	table.t.Helper()
	var err error
	table.host, err = server.New(table.config, fstest.MapFS{"index.html": {Data: []byte("RuneMaster acceptance build")}})
	if err != nil {
		table.t.Fatal(err)
	}
	table.endpoint = httptest.NewServer(table.host.Handler())
}

func (table *runeHTTPTable) create() map[string]any {
	owner := table.owner
	found := false
	for _, value := range owner.state()["availableGames"].([]any) {
		found = found || value == "runemaster"
	}
	if !found {
		table.t.Fatal("new game missing from default catalogue")
	}
	owner.request("POST", "/api/rooms", map[string]any{"kind": "runemaster", "name": "初代符文验收", "capacity": 1, "options": map[string]any{}}, 201)
	room := owner.room()
	if runeHTTPNumber(room["capacity"]) != 1 || room["seats"].([]any)[0].(map[string]any)["ready"] != true {
		table.t.Fatal("single player is not automatically ready")
	}
	owner.command("start", nil, 200)
	return owner.room()
}

func (table *runeHTTPTable) releaseLoading() {
	table.t.Helper()
	room := table.owner.room()
	gate, ok := room["loading"].(map[string]any)
	if !ok {
		return
	}
	fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": "rune-http-client"}
	table.owner.command("load_begin", fields, 200)
	table.owner.command("load_ready", fields, 200)
	if table.owner.room()["loading"] != nil {
		table.t.Fatal("single player loading barrier did not release")
	}
}

func (table *runeHTTPTable) restart() {
	table.endpoint.Close()
	table.host.Close()
	table.open()
	table.owner.base, table.observer.base = table.endpoint.URL, table.endpoint.URL
}

func (table *runeHTTPTable) snapshot() gameapi.Match {
	table.mu.Lock()
	defer table.mu.Unlock()
	return table.latest
}

func (table *runeHTTPTable) nextBotAction() json.RawMessage {
	table.t.Helper()
	raw, err := runemaster.Module().BotAction(gameapi.Context{Actor: 0, Players: 1, Now: time.Now(), Automated: []bool{false}}, table.snapshot())
	if err != nil || len(raw) == 0 {
		table.t.Fatal("production policy cannot choose legal action", err)
	}
	return raw
}

func runeHTTPSetupSwap(data map[string]any) map[string]any {
	board := data["board"].([]any)
	columns := runeHTTPNumber(data["columns"])
	for index, raw := range board {
		color := runeHTTPNumber(raw.(map[string]any)["color"])
		for _, delta := range []int{1, columns} {
			next := index + delta
			if next >= len(board) || delta == 1 && index/columns != next/columns {
				continue
			}
			if runeHTTPNumber(board[next].(map[string]any)["color"]) == color {
				return runeHTTPFields(data, "swap", index, next)
			}
		}
	}
	return runeHTTPFields(data, "swap", 0, 1)
}

func (table *runeHTTPTable) finish() map[string]any {
	table.t.Helper()
	for step := 0; step < 500; step++ {
		room := table.owner.room()
		if room["game"].(map[string]any)["finished"] == true {
			return room
		}
		table.owner.command("action", map[string]any{"action": table.nextBotAction()}, 200)
	}
	table.t.Fatal("natural game did not terminate in bounded policy decisions")
	return nil
}

func (table *runeHTTPTable) verifyReplay() {
	table.t.Helper()
	if err := table.trace.Sync(); err != nil {
		table.t.Fatal(err)
	}
	input, err := os.Open(filepath.Join(table.out, "replay.jsonl"))
	if err != nil {
		table.t.Fatal(err)
	}
	defer input.Close()
	decoder := json.NewDecoder(input)
	module := runemaster.Module()
	var current gameapi.Match
	for step := 0; ; step++ {
		var record runeHTTPRecord
		if err = decoder.Decode(&record); err == io.EOF {
			return
		}
		if err != nil {
			table.t.Fatal(err)
		}
		switch record.Kind {
		case "start":
			current = record.Snapshot
		case "apply":
			current, err = module.Apply(record.Context, current, record.Action)
		case "resume":
			current, err = module.ResumeSaved(record.Context, current)
		case "reclaim":
			current, err = module.Reclaim(record.Context, current)
		case "restore":
			current, err = module.Restore(record.Context, current)
		default:
			table.t.Fatal("unknown replay record", record.Kind)
		}
		if err != nil {
			table.t.Fatal("replay failed", step, err)
		}
		raw, _ := json.Marshal(current)
		digest := sha256.Sum256(raw)
		if fmt.Sprintf("%x", digest) != record.SHA256 {
			table.t.Fatal("replay diverged", step, record.Kind)
		}
	}
}

func TestRuneMasterHTTPRegistrationLoadingIdentityAndReplay(t *testing.T) {
	table := runeNewHTTPTable(t, true)
	owner := table.owner
	room := table.create()
	data := runeHTTPData(room)
	if runeHTTPNumber(data["columns"]) != 5 || runeHTTPNumber(data["rows"]) != 7 || len(data["board"].([]any)) != 35 {
		t.Fatal("initial board dimensions differ from first game")
	}
	if room["loading"] == nil {
		t.Fatal("client resources bypassed loading barrier")
	}
	firstAction := runeHTTPFields(data, "swap", 0, 6)
	owner.command("action", map[string]any{"action": firstAction}, 400)
	if !reflect.DeepEqual(data, runeHTTPData(owner.room())) {
		t.Fatal("loading consumed a move")
	}
	table.observer.request("POST", "/api/rooms/"+room["id"].(string)+"/watch", map[string]any{}, 200)
	table.observer.command("action", map[string]any{"action": firstAction}, 400)
	anonymous := &runeHTTPPerson{t: t, base: table.endpoint.URL, client: &http.Client{Timeout: 10 * time.Second}}
	anonymous.request("POST", "/api/rooms/"+room["id"].(string), map[string]any{"type": "action", "version": room["version"], "nonce": "rune-anonymous-001", "action": firstAction}, 401)
	table.releaseLoading()
	before := runeHTTPData(owner.room())
	for _, bad := range []map[string]any{
		runeHTTPFields(before, "swap", 0, 0),
		runeHTTPFields(before, "swap", -1, 0),
		runeHTTPFields(before, "swap", 0, 2),
		runeHTTPFields(before, "swap", 4, 5),
		runeHTTPFields(before, "swap", 0, 35),
		{"type": "swap", "session": before["session"], "revision": before["revision"], "a": 0, "b": 1, "score": 99999},
		{"type": "swap", "session": "wrong-session", "revision": before["revision"], "a": 0, "b": 1},
	} {
		owner.command("action", map[string]any{"action": bad}, 400)
		if !reflect.DeepEqual(before, runeHTTPData(owner.room())) {
			t.Fatal("invalid action mutated board or resources")
		}
	}
	room = owner.room()
	request := map[string]any{"type": "action", "version": room["version"], "nonce": "rune-duplicate-000001", "action": runeHTTPFields(before, "swap", 0, 6)}
	owner.request("POST", "/api/rooms/"+room["id"].(string), request, 200)
	after := runeHTTPData(owner.room())
	owner.request("POST", "/api/rooms/"+room["id"].(string), request, 200)
	if !reflect.DeepEqual(after, runeHTTPData(owner.room())) {
		t.Fatal("duplicate nonce consumed move twice")
	}
	owner.command("action", map[string]any{"action": firstAction}, 400)
	raw, _ := json.Marshal(after)
	if bytes.Contains(raw, []byte(`"seed"`)) || bytes.Contains(raw, []byte(`"rng"`)) {
		t.Fatal("future random state exposed to players")
	}
	table.restart()
	if !reflect.DeepEqual(after, runeHTTPData(owner.room())) {
		t.Fatal("SQLite restart changed board or resources")
	}
	table.verifyReplay()
}

func TestRuneMasterHTTPSaveResumeAndNaturalFullGame(t *testing.T) {
	table := runeNewHTTPTable(t, true)
	owner := table.owner
	table.create()
	table.releaseLoading()
	owner.command("action", map[string]any{"action": runeHTTPSetupSwap(runeHTTPData(owner.room()))}, 200)
	before := runeHTTPData(owner.room())
	id := owner.room()["id"].(string)
	owner.command("save", nil, 200)
	if owner.state()["room"] != nil {
		t.Fatal("single-player save did not release active seat")
	}
	table.observer.request("POST", "/api/saves/"+id+"/resume", map[string]any{}, 404)
	table.restart()
	owner.request("POST", "/api/saves/"+id+"/resume", map[string]any{}, 200)
	after := runeHTTPData(owner.room())
	for _, key := range []string{"board", "score", "spirit", "target", "moves", "tools", "phase"} {
		if !reflect.DeepEqual(before[key], after[key]) {
			t.Fatal("save resume reset game progress", key)
		}
	}
	table.releaseLoading()
	owner.command("action", map[string]any{"action": runeHTTPFields(before, "swap", 0, 1)}, 400)
	final := table.finish()
	result := runeHTTPData(final)
	if result["phase"] != "won" && result["phase"] != "lost" {
		t.Fatal("natural challenge lacks explicit outcome")
	}
	if result["phase"] == "won" && runeHTTPNumber(result["score"]) < runeHTTPNumber(result["target"]) {
		t.Fatal("challenge won before reaching target")
	}
	user := owner.state()["user"].(map[string]any)
	profile := owner.request("GET", "/api/players/"+user["id"].(string), nil, 200)
	stats := profile["stats"].(map[string]any)["runemaster"].(map[string]any)
	rating := profile["rating"].(map[string]any)
	if runeHTTPNumber(stats["wins"]) != 0 || runeHTTPNumber(rating["points"]) != 1000 || runeHTTPNumber(rating["played"]) != 0 {
		t.Fatal("single-player challenge affected competitive standings", profile)
	}
	if runeHTTPNumber(profile["total"]) != 1 {
		t.Fatal("challenge outcome was not persisted exactly once")
	}
	table.verifyReplay()
}

func TestRuneMasterHTTPAutoPlayAndManualReclaim(t *testing.T) {
	table := runeNewHTTPTable(t, false)
	owner := table.owner
	table.create()
	initial := runeHTTPData(owner.room())
	owner.command("autoplay", map[string]any{"enabled": true}, 200)
	until := time.Now().Add(8 * time.Second)
	for time.Now().Before(until) && runeHTTPNumber(runeHTTPData(owner.room())["moves"]) == runeHTTPNumber(initial["moves"]) {
		time.Sleep(25 * time.Millisecond)
	}
	room := owner.room()
	if runeHTTPNumber(runeHTTPData(room)["moves"]) <= runeHTTPNumber(initial["moves"]) {
		t.Fatal("platform autoplay failed to execute legal policy action")
	}
	if room["game"].(map[string]any)["finished"] != true {
		owner.command("autoplay", map[string]any{"enabled": false}, 200)
		before := runeHTTPData(owner.room())
		time.Sleep(1100 * time.Millisecond)
		after := runeHTTPData(owner.room())
		if !reflect.DeepEqual(before, after) {
			t.Fatal("cancelled autoplay kept changing board")
		}
		owner.command("action", map[string]any{"action": table.nextBotAction()}, 200)
		table.finish()
	}
	if strings.Contains(string(table.snapshot().Data), `"phase":"playing"`) {
		t.Fatal("autoplay/manual challenge did not finish")
	}
	table.verifyReplay()
}
