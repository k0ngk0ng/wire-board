package studio

import (
	"bytes"
	"os"
	"reflect"
	"runtime"
	"syscall"
)

const mincoreZeroMinBytes = uint64(256 << 10)

type platformSnapshot struct {
	mapped     []byte
	snapLen    uint64
	activeLen  uint64
	limit      uint64
	pageSize   uint64
	mincoreBuf []byte
	active     []activeSpan
	zeros      []zeroSpan
	grewFlag   bool
	closed     bool
}

func newPlatformSnapshot(limit uint64) *platformSnapshot {
	if limit == 0 || limit > 64<<20 {
		return nil
	}
	mapped, err := syscall.Mmap(-1, 0, int(limit), syscall.PROT_READ|syscall.PROT_WRITE, syscall.MAP_PRIVATE|syscall.MAP_ANON)
	if err != nil {
		return nil
	}
	ps := uint64(os.Getpagesize())
	if ps == 0 {
		ps = 4096
	}
	return &platformSnapshot{mapped: mapped, limit: limit, pageSize: ps}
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
	var maxPages uint64
	for _, span := range p.zeros {
		if span.end-span.start >= mincoreZeroMinBytes {
			if err := syscall.Madvise(p.mapped[span.start:span.end], syscall.MADV_DONTNEED); err != nil {
				return err
			}
			pages := (span.end - span.start + p.pageSize - 1) / p.pageSize
			if pages > maxPages {
				maxPages = pages
			}
		}
	}
	if maxPages > 0 {
		p.mincoreBuf = make([]byte, maxPages)
	}
	return nil
}

func (p *platformSnapshot) resetLargeZeroSpan(span zeroSpan) error {
	length := span.end - span.start
	if length == 0 {
		return nil
	}
	if span.start%p.pageSize == 0 && length%p.pageSize == 0 {
		pages := length / p.pageSize
		if uint64(len(p.mincoreBuf)) < pages {
			p.mincoreBuf = make([]byte, pages)
		}
		vec := p.mincoreBuf[:pages]
		addr := reflect.ValueOf(p.mapped[span.start:span.end]).Pointer()
		vecAddr := reflect.ValueOf(vec).Pointer()
		_, _, errno := syscall.Syscall(syscall.SYS_MINCORE, addr, uintptr(length), vecAddr)
		runtime.KeepAlive(p.mapped)
		runtime.KeepAlive(vec)
		if errno == 0 {
			for _, run := range residentZeroRuns(vec, span.start, span.end, p.pageSize) {
				if err := syscall.Madvise(p.mapped[run.start:run.end], syscall.MADV_DONTNEED); err != nil {
					return err
				}
			}
			return nil
		}
	}
	return syscall.Madvise(p.mapped[span.start:span.end], syscall.MADV_DONTNEED)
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
		if span.end-span.start >= mincoreZeroMinBytes {
			if err := p.resetLargeZeroSpan(span); err != nil {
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
		_ = syscall.Munmap(p.mapped)
		p.mapped = nil
	}
	p.mincoreBuf = nil
	p.active = nil
	p.zeros = nil
}
