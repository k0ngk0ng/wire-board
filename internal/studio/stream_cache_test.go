package studio

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestStreamCacheFreshResultsAndOriginalErrors(t *testing.T) {
	var cache streamProjectionCache
	var calls int
	calculate := func() ([]byte, error) { calls++; return []byte(`{"value":7}`), nil }
	first, err := cache.project("same", calculate)
	if err != nil {
		t.Fatal(err)
	}
	first[0] = 'x'
	second, err := cache.project("same", calculate)
	if err != nil || string(second) != `{"value":7}` || calls != 1 {
		t.Fatal(string(second), calls, err)
	}
	sentinel := errors.New("controlled-original-error")
	fail := func() ([]byte, error) { calls++; return nil, sentinel }
	for range 2 {
		if _, err := cache.project("failed", fail); err != sentinel {
			t.Fatal(err)
		}
	}
	if calls != 3 {
		t.Fatal(calls)
	}
}

func TestStreamCacheBoundsKeysAndLargeResults(t *testing.T) {
	var cache streamProjectionCache
	calls := 0
	calculate := func() ([]byte, error) { calls++; return []byte(`{"ok":true}`), nil }
	for i := range 17 {
		if _, err := cache.project(fmt.Sprint(i), calculate); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := cache.project("16", calculate); err != nil {
		t.Fatal(err)
	}
	if calls != 17 {
		t.Fatal(calls)
	}
	if _, err := cache.project("0", calculate); err != nil {
		t.Fatal(err)
	}
	if calls != 18 {
		t.Fatal("oldest entry remained beyond the fixed16 entry bound", calls)
	}
	for _, size := range []int{65535, 65536, 65537} {
		var current streamProjectionCache
		count := 0
		large := func() ([]byte, error) { count++; return bytes.Repeat([]byte{7}, size), nil }
		for range 2 {
			value, err := current.project("size", large)
			if err != nil || len(value) != size {
				t.Fatal(size, err)
			}
		}
		want := 1
		if size > 65536 {
			want = 2
		}
		if count != want {
			t.Fatal(size, count, want)
		}
	}
}

func TestStreamCacheSameKeySharesOnePendingCalculation(t *testing.T) {
	var cache streamProjectionCache
	var calls atomic.Int32
	entered, release := make(chan struct{}), make(chan struct{})
	calculate := func() ([]byte, error) {
		if calls.Add(1) == 1 {
			close(entered)
		}
		<-release
		return []byte("shared"), nil
	}
	var group sync.WaitGroup
	for range 16 {
		group.Go(func() {
			value, err := cache.project("same", calculate)
			if err != nil || string(value) != "shared" {
				t.Error(string(value), err)
			}
		})
	}
	<-entered
	close(release)
	group.Wait()
	if calls.Load() != 1 {
		t.Fatal(calls.Load())
	}
}

func TestStreamCacheFullPendingSetNeverBlocksOtherKeys(t *testing.T) {
	var cache streamProjectionCache
	entered, release := make(chan struct{}, 16), make(chan struct{})
	var group sync.WaitGroup
	for i := range 16 {
		group.Go(func() {
			_, err := cache.project(fmt.Sprint(i), func() ([]byte, error) { entered <- struct{}{}; <-release; return []byte("held"), nil })
			if err != nil {
				t.Error(err)
			}
		})
	}
	for range 16 {
		<-entered
	}
	value, err := cache.project("independent", func() ([]byte, error) { return []byte("immediate"), nil })
	if err != nil || string(value) != "immediate" {
		t.Fatal(string(value), err)
	}
	close(release)
	group.Wait()
}

func TestStreamCacheCloseRejectsCachedAndLateResults(t *testing.T) {
	var cache streamProjectionCache
	_, err := cache.project("cached", func() ([]byte, error) { return []byte("original"), nil })
	if err != nil {
		t.Fatal(err)
	}
	entered, release, done := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	go func() {
		_, err := cache.project("pending", func() ([]byte, error) { close(entered); <-release; return []byte("late"), nil })
		done <- err
	}()
	<-entered
	cache.close()
	close(release)
	if err := <-done; err == nil {
		t.Fatal("late result accepted after close")
	}
	invoked := false
	_, err = cache.project("cached", func() ([]byte, error) { invoked = true; return nil, nil })
	if err == nil || invoked {
		t.Fatal(err, invoked)
	}
}

func TestStreamCacheCloseAlsoRejectsUncachedOverflowCompletion(t *testing.T) {
	var cache streamProjectionCache
	entered, release := make(chan struct{}, 16), make(chan struct{})
	var group sync.WaitGroup
	for i := range 16 {
		group.Go(func() {
			cache.project(fmt.Sprint(i), func() ([]byte, error) {
				entered <- struct{}{}
				<-release
				return []byte("held"), nil
			})
		})
	}
	for range 16 {
		<-entered
	}
	overflow, result := make(chan struct{}), make(chan error, 1)
	go func() {
		_, err := cache.project("overflow", func() ([]byte, error) {
			close(overflow)
			<-release
			return []byte("late"), nil
		})
		result <- err
	}()
	<-overflow
	cache.close()
	close(release)
	if err := <-result; err == nil {
		t.Error("overflow returned a successful result after close")
	}
	group.Wait()
}

func TestStreamCacheActualWASIProjectionIsolation(t *testing.T) {
	fixture := os.Getenv("STUDIO_STREAM_CACHE_FIXTURE")
	if fixture == "" {
		t.Skip("requires an explicit compiled WASI fixture")
	}
	raw, err := os.ReadFile(filepath.Join(fixture, "normal.zip"))
	if err != nil {
		t.Fatal(err)
	}
	project, err := ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	raw, err = os.ReadFile(filepath.Join(fixture, "results/compiled/normal/compiled.json"))
	if err != nil {
		t.Fatal(err)
	}
	var output Output
	if err = json.Unmarshal(raw, &output); err != nil {
		t.Fatal(err)
	}
	instance, err := Load(t.Context(), project.Meta, output)
	if err != nil {
		t.Fatal(err)
	}
	defer instance.Close()
	module := instance.Module
	ctx := gameapi.Context{Actor: -1, Players: 2, Now: time.UnixMilli(1800000000000), Version: 1, Automated: []bool{false, true}}
	options, err := module.Configure(2, nil)
	if err != nil {
		t.Fatal(err)
	}
	match, err := module.Start(ctx, options)
	if err != nil {
		t.Fatal(err)
	}
	for tick := range 8 {
		for _, seat := range []int{0, 1, 2, -1} {
			first, err := module.StreamView(match, seat, "")
			if err != nil {
				t.Fatal(err)
			}
			before, err := json.Marshal(first)
			if err != nil {
				t.Fatal(err)
			}
			first.Data.(map[string]any)["frame"] = 99999
			repeated, err := module.StreamView(match, seat, "")
			if err != nil {
				t.Fatal(err)
			}
			after, err := json.Marshal(repeated)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(before, after) {
				t.Fatal("caller changed another projection", tick, seat)
			}
			var direct gameapi.StreamViewResult
			if err := instance.invoke(call{Op: "stream", Match: match, Actor: seat}, &direct); err != nil {
				t.Fatal(err)
			}
			reference, err := json.Marshal(direct)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(after, reference) {
				t.Fatal("cached projection differs from a fresh WASI", tick, seat)
			}
			unchanged, err := module.StreamView(match, seat, repeated.Cursor)
			if err != nil || !unchanged.Unchanged {
				t.Fatal("private cursor changed", tick, seat, err)
			}
		}
		ctx.Now = ctx.Now.Add(50 * time.Millisecond)
		match, err = module.OnTimer(ctx, match)
		if err != nil {
			t.Fatal(err)
		}
	}
	instance.Close()
	if _, err := module.StreamView(match, 0, ""); err == nil {
		t.Fatal("closed runtime returned a cached projection")
	}
}
