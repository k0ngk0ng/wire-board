package studio

import (
	"sync/atomic"
	"time"
)

type runtimeFluencyStats struct {
	values [6]atomic.Uint64
}

func (r *Runtime) EnableFluencyStats(nonce string) bool {
	if len(nonce) != 32 {
		return false
	}
	for _, value := range nonce {
		if !(value >= '0' && value <= '9' || value >= 'a' && value <= 'f') {
			return false
		}
	}
	r.fluency.CompareAndSwap(nil, &runtimeFluencyStats{})
	return true
}

func (r *Runtime) FluencyKernel() [6]uint64 {
	var values [6]uint64
	if stats := r.fluency.Load(); stats != nil {
		for i := range values {
			values[i] = stats.values[i].Load()
		}
	}
	return values
}

func (r *Runtime) recordFluency(op string, duration time.Duration, capacity uint64) {
	stats := r.fluency.Load()
	if stats == nil {
		return
	}
	index := 4
	switch op {
	case "timer":
		index = 0
	case "stream":
		index = 1
	case "applyInputAtomicV1":
		index = 2
	case "sync":
		index = 3
	}
	value := uint64(0)
	if duration > 0 {
		value = uint64(duration / time.Microsecond)
		if duration%time.Microsecond != 0 {
			value++
		}
	}
	for _, item := range []struct {
		index int
		value uint64
	}{{index, value}, {5, capacity}} {
		field := &stats.values[item.index]
		for old := field.Load(); item.value > old; old = field.Load() {
			if field.CompareAndSwap(old, item.value) {
				break
			}
		}
	}
}

func (r *Runtime) beginFluency(op string) func(uint64) {
	if r.fluency.Load() == nil {
		return nil
	}
	started := time.Now()
	return func(capacity uint64) { r.recordFluency(op, time.Since(started), capacity) }
}
