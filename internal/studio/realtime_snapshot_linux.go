package studio

import (
	"encoding/binary"
	"golang.org/x/sys/unix"
)

type platformSnapshot struct {
	fd        int
	mapped    []byte
	snapLen   uint64
	activeLen uint64
	limit     uint64
	grewFlag  bool
	closed    bool
}

func newPlatformSnapshot(limit uint64) *platformSnapshot {
	if limit == 0 || limit > 64<<20 {
		return nil
	}
	fd, err := unix.MemfdCreate("studio-wasi", unix.MFD_CLOEXEC)
	if err != nil {
		return nil
	}
	if err := unix.Ftruncate(fd, int64(limit)); err != nil {
		_ = unix.Close(fd)
		return nil
	}
	mapped, err := unix.Mmap(fd, 0, int(limit), unix.PROT_READ|unix.PROT_WRITE, unix.MAP_PRIVATE)
	if err != nil {
		_ = unix.Close(fd)
		return nil
	}
	return &platformSnapshot{fd: fd, mapped: mapped, limit: limit}
}

func pageAllZero(chunk []byte) bool {
	index := 0
	for ; index+8 <= len(chunk); index += 8 {
		if binary.LittleEndian.Uint64(chunk[index:index+8]) != 0 {
			return false
		}
	}
	for ; index < len(chunk); index++ {
		if chunk[index] != 0 {
			return false
		}
	}
	return true
}

func writePageAt(fd int, chunk []byte, offset int64) error {
	for written := 0; written < len(chunk); {
		n, err := unix.Pwrite(fd, chunk[written:], offset+int64(written))
		if err == unix.EINTR {
			continue
		}
		if err != nil {
			return err
		}
		written += n
	}
	return nil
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
	const step = 4096
	for offset := uint64(0); offset < p.snapLen; offset += step {
		end := min(offset+step, p.snapLen)
		chunk := p.mapped[offset:end]
		if !pageAllZero(chunk) {
			if err := writePageAt(p.fd, chunk, int64(offset)); err != nil {
				return err
			}
		}
	}
	if p.snapLen == 0 {
		return nil
	}
	return unix.Madvise(p.mapped[:p.snapLen], unix.MADV_DONTNEED)
}

func (p *platformSnapshot) reset() error {
	if p.snapLen == 0 {
		return nil
	}
	return unix.Madvise(p.mapped[:p.snapLen], unix.MADV_DONTNEED)
}

func (p *platformSnapshot) grew() bool { return p.grewFlag }

func (p *platformSnapshot) snapSize() uint64 { return p.snapLen }

func (p *platformSnapshot) close() {
	if p.closed {
		return
	}
	p.closed = true
	if p.mapped != nil {
		_ = unix.Munmap(p.mapped)
		p.mapped = nil
	}
	if p.fd >= 0 {
		_ = unix.Close(p.fd)
		p.fd = -1
	}
}
