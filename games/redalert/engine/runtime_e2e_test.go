package engine_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

type referenceResult struct {
	MaxPlayers     int   `json:"maxPlayers"`
	TicksPerSecond int   `json:"ticksPerSecond"`
	Houses         []int `json:"houses"`
	Cases          []struct {
		Seed   uint32 `json:"seed"`
		Values []int  `json:"values"`
		Ranges []struct {
			Min    int   `json:"min"`
			Max    int   `json:"max"`
			Values []int `json:"values"`
		} `json:"ranges"`
		FinalSeed uint32 `json:"finalSeed"`
	} `json:"cases"`
}

func loadInputs(t *testing.T) ([]byte, string, referenceResult) {
	t.Helper()
	program, err := os.ReadFile(os.Getenv("REDALERT_TEST_WASM"))
	if err != nil {
		t.Fatal("run python3 -B games/redalert/tests/bootstrap_e2e_test.py:", err)
	}
	data, err := os.ReadFile(os.Getenv("REDALERT_TEST_REFERENCE"))
	if err != nil {
		t.Fatal(err)
	}
	var reference referenceResult
	if err = json.Unmarshal(data, &reference); err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(program)
	return program, hex.EncodeToString(digest[:]), reference
}

func TestOriginalCoreBootstrapE2E(t *testing.T) {
	program, digest, reference := loadInputs(t)
	ctx := context.Background()
	runtime, err := engine.NewRuntime(ctx, program, digest)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { runtime.Close(ctx) })
	metadata := runtime.Metadata()
	if metadata.MaxPlayers != 8 || metadata.MaxPlayers != reference.MaxPlayers || metadata.TicksPerSecond != reference.TicksPerSecond || metadata.ABI != 1 {
		t.Fatalf("unexpected original metadata: %+v", metadata)
	}
	for seat, expected := range reference.Houses {
		house, err := runtime.HouseForSeat(seat)
		if err != nil || house != expected {
			t.Fatalf("seat %d: house %d, want %d: %v", seat, house, expected, err)
		}
	}
	for _, seat := range []int{-1, 8, 9, 2147483647} {
		if _, err := runtime.HouseForSeat(seat); err == nil {
			t.Fatalf("accepted invalid seat %d", seat)
		}
	}
	for _, item := range reference.Cases {
		stream, err := runtime.NewRandom(ctx, item.Seed)
		if err != nil {
			t.Fatal(err)
		}
		for index, expected := range item.Values {
			actual, err := stream.Next(ctx)
			if err != nil || actual != expected {
				t.Fatalf("seed %d draw %d: %d != %d: %v", item.Seed, index, actual, expected, err)
			}
		}
		for _, interval := range item.Ranges {
			for index, expected := range interval.Values {
				actual, err := stream.Range(ctx, interval.Min, interval.Max)
				if err != nil || actual != expected {
					t.Fatalf("seed %d range %d..%d draw %d: %d != %d: %v", item.Seed, interval.Min, interval.Max, index, actual, expected, err)
				}
			}
		}
		checkpoint, err := stream.Checkpoint(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var saved struct {
			Seed uint32 `json:"seed"`
		}
		if json.Unmarshal(checkpoint, &saved) != nil || saved.Seed != item.FinalSeed {
			t.Fatal("original random state was not preserved")
		}
		restored, err := runtime.RestoreRandom(ctx, checkpoint)
		if err != nil {
			t.Fatal(err)
		}
		for step := 0; step < 128; step++ {
			first, firstErr := stream.Next(ctx)
			second, secondErr := restored.Next(ctx)
			if firstErr != nil || secondErr != nil || first != second {
				t.Fatalf("restored stream diverged at %d", step)
			}
		}
		stream.Close(ctx)
		restored.Close(ctx)
	}
}

func TestConcurrentBootstrapInstancesE2E(t *testing.T) {
	program, digest, reference := loadInputs(t)
	ctx := context.Background()
	runtime, err := engine.NewRuntime(ctx, program, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close(ctx)
	var workers sync.WaitGroup
	for room := 0; room < 8; room++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for seat := 0; seat < 8; seat++ {
				item := reference.Cases[(room+seat)%len(reference.Cases)]
				stream, err := runtime.NewRandom(ctx, item.Seed)
				if err != nil {
					t.Error(err)
					return
				}
				for _, expected := range item.Values {
					actual, err := stream.Next(ctx)
					if err != nil || actual != expected {
						t.Errorf("room %d seat %d shared another instance: %v", room, seat, err)
						break
					}
				}
				stream.Close(ctx)
			}
		}()
	}
	workers.Wait()
}

func TestBootstrapInvalidInputsE2E(t *testing.T) {
	program, digest, _ := loadInputs(t)
	ctx := context.Background()
	for _, item := range []struct {
		program []byte
		digest  string
	}{{program, "bad"}, {program, string(bytes.Repeat([]byte("0"), 64))}, {[]byte("broken wasm"), digest}} {
		if runtime, err := engine.NewRuntime(ctx, item.program, item.digest); err == nil {
			runtime.Close(ctx)
			t.Fatal("invalid runtime accepted")
		}
	}
	for name, expected := range map[string]string{"missing-export.wasm": "export", "wrong-abi.wasm": "contract mismatch", "wrong-seats.wasm": "contract mismatch", "import-host.wasm": "cannot import"} {
		malformed, err := os.ReadFile(filepath.Join(filepath.Dir(os.Getenv("REDALERT_TEST_WASM")), name))
		if err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256(malformed)
		if runtime, err := engine.NewRuntime(ctx, malformed, hex.EncodeToString(sum[:])); err == nil {
			runtime.Close(ctx)
			t.Fatalf("accepted %s", name)
		} else if !strings.Contains(err.Error(), expected) {
			t.Fatalf("%s rejected for an unexpected reason: %v", name, err)
		}
	}
	runtime, err := engine.NewRuntime(ctx, program, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close(ctx)
	stream, err := runtime.NewRandom(ctx, 95)
	if err != nil {
		t.Fatal(err)
	}
	checkpoint, err := stream.Checkpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	json.Unmarshal(checkpoint, &fields)
	for _, mutation := range []struct {
		key   string
		value string
	}{{"schema", "2"}, {"coreSHA256", `"wrong"`}, {"seed", "4294967296"}, {"seed", "-1"}, {"seed", "null"}, {"extra", "true"}} {
		var candidate map[string]json.RawMessage
		json.Unmarshal(checkpoint, &candidate)
		candidate[mutation.key] = json.RawMessage(mutation.value)
		data, _ := json.Marshal(candidate)
		if restored, err := runtime.RestoreRandom(ctx, data); err == nil {
			restored.Close(ctx)
			t.Fatalf("accepted checkpoint mutation %s=%s", mutation.key, mutation.value)
		}
	}
	for _, key := range []string{"schema", "coreSHA256", "seed"} {
		var candidate map[string]json.RawMessage
		json.Unmarshal(checkpoint, &candidate)
		delete(candidate, key)
		data, _ := json.Marshal(candidate)
		if restored, err := runtime.RestoreRandom(ctx, data); err == nil {
			restored.Close(ctx)
			t.Fatalf("accepted missing %s", key)
		}
	}
	for _, bounds := range [][2]int{{-1, 3}, {0, 32768}, {-2147483648, 2147483647}} {
		if _, err := stream.Range(ctx, bounds[0], bounds[1]); err == nil {
			t.Fatal("accepted invalid range", bounds)
		}
	}
	after, _ := stream.Checkpoint(ctx)
	if !bytes.Equal(after, checkpoint) {
		t.Fatal("rejected operation changed state")
	}
	stream.Close(ctx)
	stream.Close(ctx)
	if _, err := stream.Next(ctx); err == nil {
		t.Fatal("closed instance accepted a call")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if fresh, err := runtime.NewRandom(cancelled, 1); err == nil {
		fresh.Close(ctx)
		t.Fatal("cancelled creation succeeded")
	}
}
