package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioFluencyFactoryRejectsUnsealedInput(t *testing.T) {
	image := "sha256:" + strings.Repeat("a", 64)
	for _, test := range []struct {
		name    string
		docker  studio.Docker
		project *studio.Project
		output  studio.Output
	}{
		{name: "missing-project", docker: studio.Docker{Image: image, Work: t.TempDir()}},
		{name: "missing-archive", docker: studio.Docker{Image: image, Work: t.TempDir()}, project: &studio.Project{Digest: strings.Repeat("b", 64)}},
		{name: "untrusted-image", docker: studio.Docker{Image: "latest", Work: t.TempDir()}, project: &studio.Project{}},
		{name: "missing-work", docker: studio.Docker{Image: image}, project: &studio.Project{}},
		{name: "damaged-archive", docker: studio.Docker{Image: image, Work: t.TempDir()}, project: &studio.Project{Digest: strings.Repeat("b", 64), Archive: []byte("invalid")}, output: studio.Output{Digest: strings.Repeat("b", 64), Toolchain: image}},
	} {
		t.Run(test.name, func(t *testing.T) {
			result, err := StudioFluencyVerifier(test.docker)(t.Context(), test.project, test.output)
			if err == nil || result != nil {
				t.Fatal("unsealed input reached the fluency runner", result, err)
			}
		})
	}
}

func TestStudioFluencyHostRejectsMissingTrustedInputs(t *testing.T) {
	for _, test := range []struct {
		name   string
		files  fstest.MapFS
		runner string
	}{
		{name: "missing-web", files: fstest.MapFS{}, runner: "/kit/tool/fluency.mjs"},
		{name: "relative-runner", files: fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}}, runner: "author.mjs"},
		{name: "missing-source", files: fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}}, runner: "/kit/tool/fluency.mjs"},
	} {
		t.Run(test.name, func(t *testing.T) {
			base := t.TempDir()
			input := filepath.Join(base, "input")
			work := filepath.Join(base, "work")
			if err := os.MkdirAll(input, 0700); err != nil {
				t.Fatal(err)
			}
			result, err := RunStudioFluencyHost(t.Context(), StudioFluencyHostConfig{Input: input, Work: work, Files: test.files, Runner: test.runner})
			if err == nil || result != nil {
				t.Fatal("incomplete trusted host started", result, err)
			}
			entries, readErr := os.ReadDir(work)
			if readErr != nil && !os.IsNotExist(readErr) || len(entries) != 0 {
				t.Fatal("failed host retained a temporary runtime", entries, readErr)
			}
		})
	}
}

func TestStudioFluencyHostHonorsCancellationBeforeStarting(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	result, err := RunStudioFluencyHost(ctx, StudioFluencyHostConfig{Work: t.TempDir()})
	if err == nil || result != nil {
		t.Fatal("canceled host started", result, err)
	}
}

func TestStudioFluencyCloneKeepsIndependentOpaqueState(t *testing.T) {
	source := &Room{ID: "source", Kind: "ugc_fluency", Host: "actor", MatchID: "source-match", Status: "playing", ClockOffsetMS: 31, Seats: []Seat{{User: User{ID: "actor", Name: "原玩家"}, Ready: true}}, Module: &gameapi.Match{Schema: 1, Data: json.RawMessage(`{"frame":123,"private":[1,2,3]}`), Actors: []int{0}, SystemDeadline: 10000}}
	clone, err := cloneStudioFluencyRoom(source, "ugc_fluency")
	if err != nil {
		t.Fatal(err)
	}
	if clone.ID == source.ID || clone.MatchID == source.MatchID || clone.ClockOffsetMS != source.ClockOffsetMS || clone.Module.SystemDeadline != source.Module.SystemDeadline || !bytes.Equal(clone.Module.Data, source.Module.Data) {
		t.Fatal("clone changed the initial world or retained the room identity", clone)
	}
	clone.Module.Data[0] = '['
	clone.Module.Actors[0] = 1
	clone.Seats[0].Name = "changed"
	if source.Module.Data[0] != '{' || source.Module.Actors[0] != 0 || source.Seats[0].Name != "原玩家" {
		t.Fatal("clone shares mutable source state")
	}
}

func TestStudioFluencyCloneRejectsAnotherOrInactiveWorld(t *testing.T) {
	for _, source := range []*Room{nil, {Kind: "ugc_other", Status: "playing", Module: &gameapi.Match{}}, {Kind: "ugc_fluency", Status: "waiting", Module: &gameapi.Match{}}, {Kind: "ugc_fluency", Status: "finished", Module: &gameapi.Match{}}, {Kind: "ugc_fluency", Status: "playing"}} {
		if clone, err := cloneStudioFluencyRoom(source, "ugc_fluency"); err == nil || clone != nil {
			t.Fatal("invalid world cloned", clone, err)
		}
	}
}

func TestStudioFluencyProgressUsesTheActualProjectedInteger(t *testing.T) {
	view := map[string]any{"frame": int64(123), "nested": []int{4, 9}, "a/b": 17}
	for pointer, expected := range map[string]int64{"/game/data/frame": 123, "/game/data/nested/1": 9, "/game/data/a~1b": 17} {
		value, err := studioFluencyProgress(view, pointer)
		if err != nil || value != expected {
			t.Fatal(pointer, value, err)
		}
	}
	for _, pointer := range []string{"/game/data/missing", "/game/data/nested/4", "/game/data", "game/data/frame"} {
		if _, err := studioFluencyProgress(view, pointer); err == nil {
			t.Fatal("invalid projection progress accepted", pointer)
		}
	}
	for _, value := range []any{1.5, -1, "123", nil} {
		if _, err := studioFluencyProgress(map[string]any{"frame": value}, "/game/data/frame"); err == nil {
			t.Fatal("non-integer progress accepted", value)
		}
	}
}

func TestStudioFluencyRunnerKeepsBoundFailedMeasurements(t *testing.T) {
	project, output, report := measuredStudioFixture()
	report.Cases = report.Cases[:1]
	report.Samples = report.SampleDigest()
	raw, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	partial, err := decodeStudioFluencyReport(project, output, raw)
	if err == nil || partial == nil || len(partial.Cases) != 1 {
		t.Fatal("failed raw measurements were discarded or admitted", partial, err)
	}
	report.Source = strings.Repeat("f", 64)
	raw, err = json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	if partial, err = decodeStudioFluencyReport(project, output, raw); err == nil || partial != nil {
		t.Fatal("an unrelated failed report was retained", partial, err)
	}
}

func TestStudioFluencyBaseForkDoesNotAccumulateWallTime(t *testing.T) {
	source := &Room{ID: "source", Kind: "ugc_fluency", MatchID: "source-match", Status: "playing", ClockOffsetMS: 40, TurnDeadline: 1050, Module: &gameapi.Match{Schema: 1, Data: json.RawMessage(`{"frame":3}`), Deadline: 1010, SystemDeadline: 1010}}
	base := &studioFluencyBase{Room: source, Captured: 1000}
	for _, now := range []int64{1000, 5000, 100000} {
		fork, err := cloneStudioFluencyBase(base, "ugc_fluency", now)
		if err != nil {
			t.Fatal(err)
		}
		if fork.gameNow(time.UnixMilli(now)) != source.gameNow(time.UnixMilli(base.Captured)) || fork.Module.SystemDeadline != source.Module.SystemDeadline || fork.TurnDeadline != source.TurnDeadline+now-base.Captured || !bytes.Equal(fork.Module.Data, source.Module.Data) {
			t.Fatal("a fresh fork accumulated prior trial wall time", now, fork)
		}
	}
}

func TestStudioFluencyUsesTheLegalAutomationTransition(t *testing.T) {
	var seen []gameapi.Context
	module := gameapi.Module{ID: "ugc_fluency", MinPlayers: 2, MaxPlayers: 2, Realtime: true,
		BotAction: func(gameapi.Context, gameapi.Match) (json.RawMessage, error) { return nil, nil },
		OnTimer:   func(_ gameapi.Context, match gameapi.Match) (gameapi.Match, error) { return match, nil },
		Reclaim:   func(_ gameapi.Context, match gameapi.Match) (gameapi.Match, error) { return match, nil },
		OnAutomationChange: func(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
			seen = append(seen, ctx)
			return match, nil
		},
	}
	app := &Server{modules: map[string]gameapi.Module{module.ID: module}, workshop: &workshop{builtins: map[string]gameapi.Module{}}}
	room := &Room{ID: "role-source", Kind: module.ID, Status: "playing", Version: 3, Seats: []Seat{{User: User{ID: "first"}}, {User: User{ID: "second"}}}}
	match := gameapi.Match{Schema: 1, Data: json.RawMessage(`{"frame":3,"hp":[100,100]}`), Actors: []int{0, 1}, SystemDeadline: 1500}
	if err := room.setModule(match, module); err != nil {
		t.Fatal(err)
	}
	before := bytes.Clone(room.Module.Data)
	if err := app.applyModuleAutomation(room, 1, true, room.Version, time.UnixMilli(1000)); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 1 || seen[0].Actor != 1 || len(seen[0].Automated) != 2 || seen[0].Automated[0] || !seen[0].Automated[1] || room.Seats[0].AutoPlay || !room.Seats[1].AutoPlay || !bytes.Equal(room.Module.Data, before) {
		t.Fatal("legal role callback or unchanged gameplay state missing", seen, room)
	}
	if err := app.applyModuleAutomation(room, 1, false, room.Version, time.UnixMilli(1000)); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[1].Automated[0] || seen[1].Automated[1] || room.Seats[1].AutoPlay {
		t.Fatal("manual control did not return through the standard transition", seen, room)
	}
}

func TestStudioFluencyReadyRequiresAnActualTrueBoolean(t *testing.T) {
	pointer := "/game/data/view/canInput"
	if err := studioFluencyReady(map[string]any{"view": map[string]any{"canInput": true}}, pointer); err != nil {
		t.Fatal(err)
	}
	for _, value := range []any{false, 1, "true", nil} {
		if err := studioFluencyReady(map[string]any{"view": map[string]any{"canInput": value}}, pointer); err == nil {
			t.Fatal("not-ready world could be frozen", value)
		}
	}
	if err := studioFluencyReady(map[string]any{}, pointer); err == nil {
		t.Fatal("missing readiness value was accepted")
	}
	if err := studioFluencyReady(map[string]any{}, ""); err != nil {
		t.Fatal("legacy empty readiness path lost compatibility", err)
	}
}

func studioFluencyPauseFixture(t *testing.T, attention []int) (*Server, *studioFluencyControl, *Room) {
	t.Helper()
	app, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", RequireLibrary: true}, fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { app.Close() })
	module := gameapi.Module{ID: "ugc_fluency_pause", MinPlayers: 2, MaxPlayers: 2, Realtime: true,
		OnTimer: func(_ gameapi.Context, match gameapi.Match) (gameapi.Match, error) { return match, nil },
		View: func(match gameapi.Match, _ int) (any, error) {
			var view map[string]any
			err := json.Unmarshal(match.Data, &view)
			return view, err
		},
	}
	now := time.Now()
	room := &Room{ID: "pause-source", Kind: module.ID, Host: "first", MatchID: "pause-match", Status: "playing", Version: 3, ClockOffsetMS: 41, Seats: []Seat{{User: User{ID: "first"}, Ready: true}, {User: User{ID: "second"}, Ready: true}}}
	match := gameapi.Match{Schema: 7, Data: json.RawMessage(`{"frame":123,"ready":true,"private":[1,2,3]}`), Actors: []int{0, 1}, TimeoutActors: []int{1}, Deadline: now.Add(time.Hour).UnixMilli(), SystemDeadline: now.Add(2 * time.Hour).UnixMilli(), Attention: attention, CheckpointKey: "opaque-checkpoint", PrivateSystemDeadline: true, HasComputerPlayers: true}
	if err = room.setModule(match, module); err != nil {
		t.Fatal(err)
	}
	room.recordPlayerActivity(now)
	app.mu.Lock()
	app.modules[module.ID], app.rooms[room.ID] = module, room
	err = app.save(room)
	app.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	control := &studioFluencyControl{app: app, kind: module.ID, token: strings.Repeat("t", 64), progress: "/game/data/frame", ready: "/game/data/ready", clones: map[string]*studioFluencyTrial{}, bases: map[string]*studioFluencyBase{}}
	return app, control, room
}

func requestStudioFluencyPause(t *testing.T, control *studioFluencyControl, path string, body any, want int) map[string]any {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	request.Header.Set("Authorization", "Bearer "+control.token)
	response := httptest.NewRecorder()
	control.ServeHTTP(response, request)
	if response.Code != want {
		t.Fatalf("%s status=%d want=%d body=%s", path, response.Code, want, response.Body.String())
	}
	var result map[string]any
	decoder := json.NewDecoder(bytes.NewReader(response.Body.Bytes()))
	decoder.UseNumber()
	if response.Body.Len() > 0 && decoder.Decode(&result) != nil {
		t.Fatal("invalid lifecycle response", response.Body.String())
	}
	return result
}

func assertStudioFluencyHeld(t *testing.T, app *Server, room *Room, original gameapi.Match) {
	t.Helper()
	if !room.Module.Paused || room.Module.Deadline != 0 || room.Module.SystemDeadline != 0 || len(room.Module.TimeoutActors) != 0 || room.Module.Attention == nil || len(room.Module.Attention) != 0 || room.Module.Result != nil || room.TurnDeadline != 0 {
		t.Fatal("held snapshot is not a legitimate pause", room.Module, room.TurnDeadline)
	}
	if err := app.modules[room.Kind].ValidateMatch(*room.Module, len(room.Seats)); err != nil {
		t.Fatal("held snapshot fails the real module contract", err)
	}
	if !bytes.Equal(room.Module.Data, original.Data) || !reflect.DeepEqual(room.Module.Actors, original.Actors) || room.Module.Schema != original.Schema || room.Module.CheckpointKey != original.CheckpointKey {
		t.Fatal("holding changed opaque rules or actor state", room.Module, original)
	}
	view := moduleViewData(room, *room.Module, map[string]any{"frame": 123})
	if view["paused"] != true || view["systemDeadline"] != int64(0) || len(view["attention"].([]int)) != 0 {
		t.Fatal("public projection does not expose the real pause", view)
	}
}

func TestStudioFluencyHeldLifecycleRestoresCompleteControl(t *testing.T) {
	for _, attention := range [][]int{nil, {}, {0}} {
		t.Run(fmt.Sprint(attention == nil, "-", len(attention)), func(t *testing.T) {
			app, control, source := studioFluencyPauseFixture(t, attention)
			original := cloneModuleMatch(*source.Module)
			requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusOK)
			assertStudioFluencyHeld(t, app, source, original)
			base := control.bases[source.ID]
			if !reflect.DeepEqual(*base.Room.Module, original) {
				t.Fatal("the immutable baseline lost original control metadata")
			}
			result := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
			trial := control.clones[result["trial"].(string)]
			if result["state"] != result["controlState"] {
				t.Fatal("held branches differ", result)
			}
			if result["frame"] != json.Number("123") || result["controlFrame"] != json.Number("123") {
				t.Fatal("clone origin frames must come from both actual projected states", result)
			}
			for _, id := range trial.Rooms {
				assertStudioFluencyHeld(t, app, app.rooms[id], original)
			}
			before := time.Now().UnixMilli()
			requestStudioFluencyPause(t, control, "/_fluency/clone/"+result["trial"].(string)+"/release", map[string]any{}, http.StatusNoContent)
			after := time.Now().UnixMilli()
			for _, id := range trial.Rooms {
				room := app.rooms[id]
				if !reflect.DeepEqual(*room.Module, original) || room.TurnDeadline != original.Deadline+room.ClockOffsetMS {
					t.Fatal("release did not restore every original control field", room.Module, original, room.TurnDeadline, "attention nil", room.Module.Attention == nil, original.Attention == nil, "log nil", room.Module.Log == nil, original.Log == nil, "pause", trial.Pause)
				}
				elapsed := room.ClockOffsetMS - trial.Offset
				if elapsed < before-trial.Captured || elapsed > after-trial.Captured || room.gameNow(time.UnixMilli(trial.Captured+elapsed)) != base.Room.gameNow(time.UnixMilli(base.Captured)) {
					t.Fatal("release advanced the held logical clock", room.ClockOffsetMS, trial, before, after)
				}
				if err := app.modules[room.Kind].ValidateMatch(*room.Module, len(room.Seats)); err != nil {
					t.Fatal("restored snapshot fails the real module contract", err)
				}
				if moduleViewData(room, *room.Module, nil)["paused"] == true {
					t.Fatal("restored public projection remains paused")
				}
			}
			if app.rooms[trial.Rooms[0]].ClockOffsetMS != app.rooms[trial.Rooms[1]].ClockOffsetMS {
				t.Fatal("branches resumed at different logical times")
			}
		})
	}
}

func TestStudioFluencyCloneRejectsDifferentProjectedOrigins(t *testing.T) {
	app, control, source := studioFluencyPauseFixture(t, nil)
	requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusOK)
	module := app.modules[source.Kind]
	view := module.View
	calls := 0
	module.View = func(match gameapi.Match, seat int) (any, error) {
		projected, err := view(match, seat)
		calls++
		if calls == 2 {
			projected.(map[string]any)["frame"] = int64(124)
		}
		return projected, err
	}
	app.mu.Lock()
	app.modules[source.Kind] = module
	app.mu.Unlock()
	requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusConflict)
	if calls != 2 || len(control.clones) != 0 {
		t.Fatal("mismatched origins reached a live clone", calls, len(control.clones))
	}
}

func TestStudioFluencyHeldActualOnlyLeavesControlPaused(t *testing.T) {
	app, control, source := studioFluencyPauseFixture(t, nil)
	original := cloneModuleMatch(*source.Module)
	requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusOK)
	result := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
	trial := control.clones[result["trial"].(string)]
	requestStudioFluencyPause(t, control, "/_fluency/clone/"+result["trial"].(string)+"/release", map[string]any{"control": false}, http.StatusNoContent)
	if !reflect.DeepEqual(*app.rooms[trial.Rooms[0]].Module, original) {
		t.Fatal("actual branch did not restore its original control state")
	}
	assertStudioFluencyHeld(t, app, app.rooms[trial.Rooms[1]], original)
}

func TestStudioFluencyHeldReleaseFailureDoesNotPartiallyRestore(t *testing.T) {
	for _, failure := range []string{"invalid-control", "closed-database"} {
		t.Run(failure, func(t *testing.T) {
			app, control, source := studioFluencyPauseFixture(t, nil)
			requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusOK)
			result := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
			trial := control.clones[result["trial"].(string)]
			actual := app.rooms[trial.Rooms[0]]
			original := cloneModuleMatch(*actual.Module)
			version, offset := actual.Version, actual.ClockOffsetMS
			status := http.StatusConflict
			if failure == "invalid-control" {
				app.rooms[trial.Rooms[1]].Module = nil
			} else {
				status = http.StatusInternalServerError
				if err := app.db.Close(); err != nil {
					t.Fatal(err)
				}
			}
			requestStudioFluencyPause(t, control, "/_fluency/clone/"+result["trial"].(string)+"/release", map[string]any{}, status)
			if trial.Released || !reflect.DeepEqual(*actual.Module, original) || actual.Version != version || actual.ClockOffsetMS != offset {
				t.Fatal("failed release partially changed the actual branch", actual, trial)
			}
		})
	}
}

func TestStudioFluencyHeldRejectsPrePausedBaseline(t *testing.T) {
	_, control, source := studioFluencyPauseFixture(t, nil)
	source.Module.Paused, source.Module.Deadline, source.Module.SystemDeadline = true, 0, 0
	source.Module.TimeoutActors, source.Module.Attention = nil, []int{}
	source.TurnDeadline = 0
	requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusConflict)
	if len(control.bases) != 0 {
		t.Fatal("pre-paused world became an active baseline")
	}
}

func TestStudioFluencyRuntimeLineUsesOnlyTrustedNonceAndSixIntegers(t *testing.T) {
	kernel := [6]uint64{1, 2, 3, 4, 5, 10485760}
	for _, nonce := range []string{"", "short", strings.Repeat("A", 32), strings.Repeat("g", 32)} {
		if len(studioFluencyRuntimeLine(nonce, kernel)) != 0 {
			t.Fatal("untrusted runtime nonce emitted a diagnostic")
		}
	}
	nonce := strings.Repeat("a", 32)
	raw := studioFluencyRuntimeLine(nonce, kernel)
	prefix := "studio.fluency.runtime "
	if !bytes.HasPrefix(raw, []byte(prefix)) || !bytes.HasSuffix(raw, []byte("\n")) {
		t.Fatal("runtime diagnostic is not an independent bounded line", string(raw))
	}
	var value struct {
		Revision int       `json:"revision"`
		Nonce    string    `json:"nonce"`
		Kernel   [6]uint64 `json:"kernel"`
	}
	if json.Unmarshal(raw[len(prefix):], &value) != nil || value.Revision != 1 || value.Nonce != nonce || value.Kernel != kernel {
		t.Fatal("runtime diagnostic identity or integer array changed", string(raw))
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw[len(prefix):], &fields) != nil || len(fields) != 3 {
		t.Fatal("runtime line contains unapproved state or strings")
	}
}

func TestStudioFluencyCloneNotificationsStayScopedToTrialUsers(t *testing.T) {
	app, control, source := studioFluencyPauseFixture(t, nil)
	requestStudioFluencyPause(t, control, "/_fluency/base", map[string]any{"room": source.ID}, http.StatusOK)
	trialA := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
	trialB := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
	idA := trialA["trial"].(string)
	idB := trialB["trial"].(string)
	watchA := make(chan struct{}, 4)
	watchB := make(chan struct{}, 4)
	watchOther := make(chan struct{}, 4)
	app.mu.Lock()
	userA := control.clones[idA].Users[0]
	userB := control.clones[idB].Users[0]
	app.watchers[watchA] = true
	app.connections[watchA] = userA
	app.watchers[watchB] = true
	app.connections[watchB] = userB
	app.watchers[watchOther] = true
	app.connections[watchOther] = "unrelated-lobby-user"
	app.mu.Unlock()
	drain := func(ch chan struct{}) int {
		count := 0
		for {
			select {
			case <-ch:
				count++
			default:
				return count
			}
		}
	}
	trialC := requestStudioFluencyPause(t, control, "/_fluency/clone", map[string]any{"room": source.ID}, http.StatusOK)
	if drain(watchA) != 0 || drain(watchB) != 0 || drain(watchOther) != 0 {
		t.Fatal("cloning a new trial woke unrelated connections")
	}
	requestStudioFluencyPause(t, control, "/_fluency/clone/"+idA+"/release", map[string]any{}, http.StatusNoContent)
	if drain(watchA) == 0 {
		t.Fatal("releasing a trial did not wake its own connected seat")
	}
	if drain(watchB) != 0 || drain(watchOther) != 0 {
		t.Fatal("releasing trial A woke unrelated trial B or lobby watchers")
	}
	req := httptest.NewRequest(http.MethodDelete, "/_fluency/clone/"+trialC["trial"].(string), nil)
	req.Header.Set("Authorization", "Bearer "+control.token)
	res := httptest.NewRecorder()
	control.ServeHTTP(res, req)
	if res.Code != http.StatusNoContent {
		t.Fatalf("delete status=%d body=%s", res.Code, res.Body.String())
	}
	if drain(watchA) != 0 || drain(watchB) != 0 || drain(watchOther) != 0 {
		t.Fatal("removing trial C woke unrelated active connections")
	}
}
