package studio

import "github.com/tetratelabs/wazero/experimental"

const reusableHeapBytes = 10 << 20
const reusableHeapBlocks = 16
const reusableHeapBlockBytes = 64 << 20
const reusableHeapTotalBytes = 160 << 20

type guestMemory struct {
	data  []byte
	limit uint64
}

func (r *Runtime) takeMemory() *guestMemory {
	r.memoryMu.Lock()
	defer r.memoryMu.Unlock()
	if n := len(r.memory); n > 0 {
		block := r.memory[n-1]
		r.memory[n-1] = nil
		r.memory = r.memory[:n-1]
		r.memoryBytes -= uint64(cap(block.data))
		return block
	}
	return &guestMemory{}
}

func (r *Runtime) returnMemory(block *guestMemory) {
	clear(block.data[:cap(block.data)])
	block.data = block.data[:0]
	block.limit = 0
	size := uint64(cap(block.data))
	if size > reusableHeapBlockBytes {
		return
	}
	r.memoryMu.Lock()
	if !r.memoryClosed && len(r.memory) < reusableHeapBlocks && r.memoryBytes+size <= reusableHeapTotalBytes {
		r.memory = append(r.memory, block)
		r.memoryBytes += size
	}
	r.memoryMu.Unlock()
}

func (b *guestMemory) Allocate(_ uint64, limit uint64) experimental.LinearMemory {
	b.limit = limit
	return b
}

func (b *guestMemory) Reallocate(size uint64) []byte {
	if size > b.limit {
		return nil
	}
	if size > uint64(cap(b.data)) {
		next := make([]byte, size, max(size, min(b.limit, reusableHeapBytes)))
		copy(next, b.data)
		b.data = next
	} else {
		if size < uint64(len(b.data)) {
			clear(b.data[size:])
		}
		b.data = b.data[:size]
	}
	return b.data[:size:size]
}

func (b *guestMemory) Free() {}
