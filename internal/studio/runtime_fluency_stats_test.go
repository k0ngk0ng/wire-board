package studio

import (
	"encoding/json"
	"testing"
	"time"
)

type runtimeFluencyObserver interface {
	EnableFluencyStats(string) bool
	FluencyKernel() [6]uint64
	recordFluency(string, time.Duration, uint64)
	beginFluency(string) func(uint64)
}

func statsObserver(t *testing.T, r *Runtime) runtimeFluencyObserver {
	t.Helper()
	value, ok := any(r).(runtimeFluencyObserver)
	if !ok {
		t.Fatal("runtime has no opt-in fluency observation")
	}
	return value
}

func TestRuntimeFluencyStatsDefaultOffAndTrustedNonce(t *testing.T) {
	observer := statsObserver(t, &Runtime{})
	observer.recordFluency("timer", time.Second, 4096)
	if observer.FluencyKernel() != [6]uint64{} || observer.beginFluency("timer") != nil {
		t.Fatal("ordinary production runtime enabled statistics")
	}
	for _, nonce := range []string{"", "short", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "0123456789abcdef0123456789abcdeZ"} {
		if observer.EnableFluencyStats(nonce) {
			t.Fatal("invalid nonce enabled runtime observation")
		}
	}
	if !observer.EnableFluencyStats("0123456789abcdef0123456789abcdef") {
		t.Fatal("trusted nonce did not enable runtime observation")
	}
}

func TestRuntimeFluencyStatsClassificationsMaximaAndCapacity(t *testing.T) {
	observer := statsObserver(t, &Runtime{})
	observer.EnableFluencyStats("0123456789abcdef0123456789abcdef")
	for index, op := range []string{"timer", "stream", "applyInputAtomicV1", "sync", "applyInput"} {
		observer.recordFluency(op, time.Duration(index+1)*time.Microsecond+time.Nanosecond, uint64(100+index))
		observer.recordFluency(op, time.Nanosecond, 1)
	}
	if got := observer.FluencyKernel(); got != [6]uint64{2, 3, 4, 5, 6, 104} {
		t.Fatal("runtime operation maxima or allocation capacity incorrect", got)
	}
	observer.EnableFluencyStats("fedcba9876543210fedcba9876543210")
	if observer.FluencyKernel() != [6]uint64{2, 3, 4, 5, 6, 104} {
		t.Fatal("repeated enable erased already observed maxima")
	}
}

func TestRuntimeFluencyStatsFinishIncludesDeferredCleanup(t *testing.T) {
	observer := statsObserver(t, &Runtime{})
	observer.EnableFluencyStats("0123456789abcdef0123456789abcdef")
	func() {
		finish := observer.beginFluency("stream")
		defer finish(8192)
		defer func() { time.Sleep(3 * time.Millisecond) }()
	}()
	if got := observer.FluencyKernel(); got[1] < 3000 || got[5] != 8192 {
		t.Fatal("deferred cleanup was omitted from measured invocation", got)
	}
}

func TestRuntimeFluencyStatsActualInvokeErrorIsObservedWithoutChangingReply(t *testing.T) {
	r := &Runtime{}
	observer := statsObserver(t, r)
	observer.EnableFluencyStats("0123456789abcdef0123456789abcdef")
	if r.invoke(call{Op: "timer", Action: json.RawMessage(`invalid`)}, nil) == nil {
		t.Fatal("malformed original invocation unexpectedly succeeded")
	}
	if got := observer.FluencyKernel(); got[0] == 0 || got[1] != 0 || got[5] != 0 {
		t.Fatal("actual invoke path did not retain its original failure and timing", got)
	}
}
