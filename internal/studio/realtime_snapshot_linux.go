package studio

import (
	"bytes"
	"golang.org/x/sys/unix"
)

type platformSnapshot struct {
	mapped    []byte
	snapLen   uint64
	activeLen uint64
	limit     uint64
	active    []activeSpan
	zeros     []zeroSpan
	grewFlag  bool
	closed    bool
}

func newPlatformSnapshot(limit uint64) *platformSnapshot {
	if limit == 0 || limit > 64<<20 {
		return nil
	}
	mapped, err := unix.Mmap(-1, 0, int(limit), unix.PROT_READ|unix.PROT_WRITE, unix.MAP_PRIVATE|unix.MAP_ANONYMOUS)
	if err != nil {
		return nil
	}
	return &platformSnapshot{mapped: mapped, limit: limit}
}

func (p *platformSnapshot) reallocate(size uint64) []byte {
	if size > p.limit {
		return nil
	}
	if p.snapLen > 0 && size > p.snapLen {
		p.grewFlag = true
	}
	p.activeLen = size
	return p.mapped[:size:size]
}

func (p *platformSnapshot) capture() error {
	p.snapLen = p.activeLen
	if p.snapLen == 0 {
		return nil
	}
	p.active, p.zeros = partitionSnapshotSpans(p.mapped[:p.snapLen])
	for _, span := range p.zeros {
		if span.end-span.start >= madviseZeroMinBytes {
			if err := unix.Madvise(p.mapped[span.start:span.end], unix.MADV_DONTNEED); err != nil {
				return err
			}
		}
	}
	return nil
}

func (p *platformSnapshot) reset() error {
	if p.snapLen == 0 {
		return nil
	}
	const step = 4096
	for _, span := range p.active {
		for rel := uint64(0); rel < uint64(len(span.snap)); rel += step {
			end := min(rel+step, uint64(len(span.snap)))
			dst := p.mapped[span.start+rel : span.start+end]
			ref := span.snap[rel:end]
			if !bytes.Equal(dst, ref) {
				copy(dst, ref)
			}
		}
	}
	for _, span := range p.zeros {
		if span.end-span.start >= madviseZeroMinBytes {
			if err := unix.Madvise(p.mapped[span.start:span.end], unix.MADV_DONTNEED); err != nil {
				return err
			}
			continue
		}
		for offset := span.start; offset < span.end; offset += step {
			end := min(offset+step, span.end)
			chunk := p.mapped[offset:end]
			if !pageAllZero(chunk) {
				clear(chunk)
			}
		}
	}
	return nil
}

func (p *platformSnapshot) grew() bool { return p.grewFlag }

func (p *platformSnapshot) snapSize() uint64 { return p.snapLen }

func (p *platformSnapshot) memoryBytes() []byte { return p.mapped[:p.activeLen] }

func (p *platformSnapshot) activeSpans() []activeSpan { return p.active }

func (p *platformSnapshot) close() {
	if p.closed {
		return
	}
	p.closed = true
	if p.mapped != nil {
		_ = unix.Munmap(p.mapped)
		p.mapped = nil
	}
	p.active = nil
	p.zeros = nil
}

