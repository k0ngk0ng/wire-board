package studio

import "github.com/tetratelabs/wazero/experimental"

const reusableHeapBytes = 10 << 20

type guestMemory struct {
	data  []byte
	limit uint64
}

func (r *Runtime) takeMemory() *guestMemory {
	if block, ok := r.memory.Get().(*guestMemory); ok {
		return block
	}
	return &guestMemory{}
}

func (r *Runtime) returnMemory(block *guestMemory) {
	if cap(block.data) > reusableHeapBytes {
		return
	}
	clear(block.data[:cap(block.data)])
	block.data = block.data[:0]
	block.limit = 0
	r.memory.Put(block)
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
