package studio

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
)

func TestRealtimeInvocationSharesExactlyTwoSlotsPerRuntime(t *testing.T) {
	var instance Runtime
	instance.invocationOnce.Do(func() { instance.invocationSlots = make(chan struct{}, 2) })
	first, err := instance.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	second, err := instance.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if release, err := instance.acquireInvocation(ctx); !errors.Is(err, context.Canceled) || release != nil {
		t.Fatal("cancelled waiter entered", err)
	}
	var other Runtime
	independent, err := other.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	independent()
	first()
	second()
	third, err := instance.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	third()
}

func TestRealtimeInvocationCancellationReleasesWaitersWithoutLeakingCapacity(t *testing.T) {
	var instance Runtime
	instance.invocationOnce.Do(func() { instance.invocationSlots = make(chan struct{}, 2) })
	first, err := instance.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	second, err := instance.acquireInvocation(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() {
		release, err := instance.acquireInvocation(ctx)
		if release != nil {
			release()
		}
		done <- err
	}()
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	first()
	second()
	var active, maximum atomic.Int32
	var group sync.WaitGroup
	for range 32 {
		group.Go(func() {
			release, err := instance.acquireInvocation(t.Context())
			if err != nil {
				t.Error(err)
				return
			}
			defer release()
			count := active.Add(1)
			for old := maximum.Load(); count > old; old = maximum.Load() {
				if maximum.CompareAndSwap(old, count) {
					break
				}
			}
			if count > 2 {
				t.Error("more than two guest calls entered", count)
			}
			active.Add(-1)
		})
	}
	group.Wait()
	if maximum.Load() < 1 || maximum.Load() > 2 || active.Load() != 0 {
		t.Fatal(maximum.Load(), active.Load())
	}
}

func TestRealtimeInvocationCapacityFollowsCPUsWithinFourGuestBound(t *testing.T) {
	for _, sample := range []struct{ cpus, want int }{{-1, 1}, {0, 1}, {1, 1}, {2, 2}, {3, 3}, {4, 4}, {5, 4}, {64, 4}} {
		if got := invocationCapacity(sample.cpus); got != sample.want {
			t.Fatal(sample.cpus, got, sample.want)
		}
	}
}
