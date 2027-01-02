package studio

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"runtime"
	"slices"
	"sync"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/experimental"
)

const reusableHeapBytes = 10 << 20
const reusableHeapBlocks = 16
const reusableHeapBlockBytes = 64 << 20
const reusableHeapTotalBytes = 160 << 20
const streamReplyMagic0 = 0
const streamReplyMagic1 = 'S'
const streamReplyMagic2 = 'R'
const streamReplyMagic3 = 1
const madviseZeroMinBytes = uint64(8 << 20)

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

type activeSpan struct {
	start uint64
	end   uint64
	snap  []byte
}

type zeroSpan struct {
	start uint64
	end   uint64
}

var zeroPage [4096]byte

func pageAllZero(chunk []byte) bool {
	for len(chunk) > 0 {
		n := min(len(chunk), len(zeroPage))
		if !bytes.Equal(chunk[:n], zeroPage[:n]) {
			return false
		}
		chunk = chunk[n:]
	}
	return true
}

func residentZeroRuns(vec []byte, spanStart, spanEnd, pageSize uint64) []zeroSpan {
	if len(vec) == 0 || pageSize == 0 || spanEnd <= spanStart || pageAllZero(vec) {
		return nil
	}
	var runs []zeroSpan
	i := 0
	for i < len(vec) {
		for i < len(vec) && vec[i]&1 == 0 {
			i++
		}
		if i >= len(vec) {
			break
		}
		runStart := i
		for i < len(vec) && vec[i]&1 != 0 {
			i++
		}
		lo := spanStart + uint64(runStart)*pageSize
		hi := min(spanEnd, spanStart+uint64(i)*pageSize)
		if lo < hi {
			runs = append(runs, zeroSpan{start: lo, end: hi})
		}
	}
	return runs
}

func partitionSnapshotSpans(data []byte) ([]activeSpan, []zeroSpan) {
	total := uint64(len(data))
	if total == 0 {
		return nil, nil
	}
	const pageSize = uint64(4096)
	const cushion = uint64(64 << 10)
	const minGap = uint64(128 << 10)
	var raw [][2]uint64
	for offset := uint64(0); offset < total; offset += pageSize {
		end := min(offset+pageSize, total)
		if pageAllZero(data[offset:end]) {
			continue
		}
		lo := uint64(0)
		if offset > cushion {
			lo = offset - cushion
		}
		hi := min(total, end+cushion)
		if n := len(raw); n > 0 && lo <= raw[n-1][1]+minGap {
			if hi > raw[n-1][1] {
				raw[n-1][1] = hi
			}
		} else {
			raw = append(raw, [2]uint64{lo, hi})
		}
	}
	if len(raw) == 0 {
		return nil, []zeroSpan{{start: 0, end: total}}
	}
	if raw[0][0] < minGap {
		raw[0][0] = 0
	}
	if total-raw[len(raw)-1][1] < minGap {
		raw[len(raw)-1][1] = total
	}
	var active []activeSpan
	var zeros []zeroSpan
	cursor := uint64(0)
	for _, interval := range raw {
		if interval[0] > cursor {
			zeros = append(zeros, zeroSpan{start: cursor, end: interval[0]})
		}
		snap := make([]byte, interval[1]-interval[0])
		copy(snap, data[interval[0]:interval[1]])
		active = append(active, activeSpan{start: interval[0], end: interval[1], snap: snap})
		cursor = interval[1]
	}
	if cursor < total {
		zeros = append(zeros, zeroSpan{start: cursor, end: total})
	}
	return active, zeros
}

type snapshotMemory struct {
	platform  *platformSnapshot
	data      []byte
	active    []activeSpan
	zeros     []zeroSpan
	snapLen   uint64
	limit     uint64
	grewFlag  bool
	closeOnce sync.Once
}

func (m *snapshotMemory) memoryBytes() []byte {
	if m.platform != nil {
		return m.platform.memoryBytes()
	}
	return m.data
}

func (m *snapshotMemory) findOffset(dst []byte) (uint64, bool) {
	if len(dst) == 0 {
		return 0, false
	}
	raw := m.memoryBytes()
	spans := m.active
	if m.platform != nil {
		spans = m.platform.activeSpans()
	}
	dst[0] ^= 0x55
	defer func() { dst[0] ^= 0x55 }()
	for _, span := range spans {
		for rel := uint64(0); rel < uint64(len(span.snap)); rel++ {
			off := span.start + rel
			if off < uint64(len(raw)) && raw[off] != span.snap[rel] {
				return off, true
			}
		}
	}
	return 0, false
}

func (m *snapshotMemory) matchesOffset(dst []byte, offset uint64) bool {
	raw := m.memoryBytes()
	if len(dst) == 0 || offset >= uint64(len(raw)) {
		return false
	}
	before := raw[offset]
	dst[0] ^= 0x55
	changed := raw[offset] == before^0x55
	dst[0] ^= 0x55
	return changed
}

func newSnapshotMemory(limit uint64) *snapshotMemory {
	return &snapshotMemory{platform: newPlatformSnapshot(limit), limit: limit}
}

func (m *snapshotMemory) Allocate(_ uint64, limit uint64) experimental.LinearMemory {
	if m.limit == 0 || limit < m.limit {
		m.limit = limit
	}
	return m
}

func (m *snapshotMemory) Reallocate(size uint64) []byte {
	if size > m.limit {
		return nil
	}
	if m.platform != nil {
		return m.platform.reallocate(size)
	}
	if m.snapLen > 0 && size > m.snapLen {
		m.grewFlag = true
	}
	if size > uint64(cap(m.data)) {
		next := make([]byte, size, max(size, min(m.limit, reusableHeapBytes)))
		copy(next, m.data)
		m.data = next
	} else {
		if size < uint64(len(m.data)) {
			clear(m.data[size:])
		}
		m.data = m.data[:size]
	}
	return m.data[:size:size]
}

func (m *snapshotMemory) Free() {}

func (m *snapshotMemory) captureSnapshot() error {
	if m.platform != nil {
		return m.platform.capture()
	}
	m.snapLen = uint64(len(m.data))
	m.active, m.zeros = partitionSnapshotSpans(m.data)
	return nil
}

func (m *snapshotMemory) reset() error {
	if m.platform != nil {
		return m.platform.reset()
	}
	if m.snapLen == 0 {
		return nil
	}
	const step = uint64(4096)
	for _, span := range m.active {
		for rel := uint64(0); rel < uint64(len(span.snap)); rel += step {
			end := min(rel+step, uint64(len(span.snap)))
			dst := m.data[span.start+rel : span.start+end]
			ref := span.snap[rel:end]
			if !bytes.Equal(dst, ref) {
				copy(dst, ref)
			}
		}
	}
	for _, span := range m.zeros {
		for offset := span.start; offset < span.end; offset += step {
			end := min(offset+step, span.end)
			chunk := m.data[offset:end]
			if !pageAllZero(chunk) {
				clear(chunk)
			}
		}
	}
	return nil
}

func (m *snapshotMemory) grew() bool {
	if m.platform != nil {
		return m.platform.grew()
	}
	return m.grewFlag
}

func (m *snapshotMemory) snapSize() uint64 {
	if m.platform != nil {
		return m.platform.snapSize()
	}
	return m.snapLen
}

func (m *snapshotMemory) close() {
	m.closeOnce.Do(func() {
		if m.platform != nil {
			m.platform.close()
		}
		m.data = nil
		m.active = nil
		m.zeros = nil
	})
}

type streamReply struct {
	data []byte
	grew bool
	err  error
}

type streamPipeWriter struct {
	header    [8]byte
	headerPos int
	expected  uint32
	body      []byte
	ready     bool
	failed    bool
}

func (w *streamPipeWriter) resetForCall() {
	w.headerPos = 0
	w.expected = 0
	w.body = w.body[:0]
	w.ready = false
	w.failed = false
}

func (w *streamPipeWriter) Write(p []byte) (int, error) {
	if w.failed {
		return 0, errors.New("broken stream output")
	}
	total := len(p)
	if w.headerPos < len(w.header) {
		n := copy(w.header[w.headerPos:], p)
		w.headerPos += n
		p = p[n:]
		if w.headerPos == len(w.header) {
			if w.header[0] != streamReplyMagic0 || w.header[1] != streamReplyMagic1 || w.header[2] != streamReplyMagic2 || w.header[3] != streamReplyMagic3 {
				w.failed = true
				return 0, errors.New("invalid stream magic")
			}
			w.expected = binary.BigEndian.Uint32(w.header[4:8])
			if w.expected == 0 || w.expected > 2<<20 {
				w.failed = true
				return 0, errors.New("invalid stream size")
			}
		}
	}
	if len(p) > 0 {
		if uint64(len(w.body))+uint64(len(p)) > uint64(w.expected) {
			w.failed = true
			return 0, errors.New("excess stream output")
		}
		w.body = append(w.body, p...)
	}
	if w.headerPos == len(w.header) && uint32(len(w.body)) == w.expected {
		w.ready = true
	}
	return total, nil
}

func (w *streamPipeWriter) take() ([]byte, bool) {
	if !w.ready || w.failed {
		return nil, false
	}
	return slices.Clone(w.body), true
}

type streamPipeReader struct {
	worker     *streamWorker
	buf        []byte
	warming    bool
	inFlight   bool
	hasSnapDst bool
	snapDstOff uint64
}

func (p *streamPipeReader) Read(dst []byte) (int, error) {
	if len(p.buf) > 0 {
		n := copy(dst, p.buf)
		p.buf = p.buf[n:]
		return n, nil
	}
	if p.inFlight {
		replyData, ok := p.worker.writer.take()
		if !ok {
			return 0, io.EOF
		}
		p.inFlight = false
		p.worker.writer.resetForCall()
		if p.warming {
			err := p.worker.mem.captureSnapshot()
			p.warming = false
			if err == nil {
				p.snapDstOff, p.hasSnapDst = p.worker.mem.findOffset(dst)
				if !p.hasSnapDst {
					err = errors.New("stream snapshot frame anchor missing")
				}
			}
			p.worker.respCh <- streamReply{data: replyData, err: err}
			if err != nil {
				return 0, io.EOF
			}
		} else {
			grew := p.worker.mem.grew() || !p.hasSnapDst || !p.worker.mem.matchesOffset(dst, p.snapDstOff)
			var resetErr error
			if !grew {
				resetErr = p.worker.mem.reset()
			}
			p.worker.respCh <- streamReply{data: replyData, grew: grew, err: resetErr}
			if grew || resetErr != nil {
				return 0, io.EOF
			}
		}
	}
	select {
	case next, open := <-p.worker.reqCh:
		if !open {
			return 0, io.EOF
		}
		p.buf = next
		p.inFlight = true
		n := copy(dst, p.buf)
		p.buf = p.buf[n:]
		return n, nil
	case <-p.worker.ctx.Done():
		return 0, io.EOF
	}
}

type streamWorker struct {
	ctx      context.Context
	cancel   context.CancelFunc
	mem      *snapshotMemory
	reader   *streamPipeReader
	writer   *streamPipeWriter
	reqCh    chan []byte
	respCh   chan streamReply
	done     chan struct{}
	stopOnce sync.Once
}

func (w *streamWorker) stop() {
	w.stopOnce.Do(func() {
		w.cancel()
		<-w.done
		w.mem.close()
	})
}

func encodeStreamFrame(payload []byte, preamble bool) []byte {
	prefix := 4
	if preamble {
		prefix = 5
	}
	frame := make([]byte, prefix+len(payload))
	offset := 0
	if preamble {
		frame[0] = 0
		offset = 1
	}
	binary.BigEndian.PutUint32(frame[offset:offset+4], uint32(len(payload)))
	copy(frame[offset+4:], payload)
	return frame
}

func (r *Runtime) startWorker(ctx context.Context) (*streamWorker, error) {
	wCtx, wCancel := context.WithCancel(context.Background())
	w := &streamWorker{
		ctx:    wCtx,
		cancel: wCancel,
		mem:    newSnapshotMemory(reusableHeapBlockBytes),
		writer: &streamPipeWriter{},
		reqCh:  make(chan []byte, 1),
		respCh: make(chan streamReply, 1),
		done:   make(chan struct{}),
	}
	warmupPayload := []byte(`{"Op":"__studio_warmup__"}`)
	w.reader = &streamPipeReader{
		worker:   w,
		buf:      encodeStreamFrame(warmupPayload, true),
		warming:  true,
		inFlight: true,
	}
	r.workersMu.Lock()
	if r.workersClosed {
		r.workersMu.Unlock()
		w.mem.close()
		wCancel()
		close(w.done)
		return nil, errors.New("runtime closed")
	}
	if r.liveWorkers == nil {
		r.liveWorkers = make(map[*streamWorker]struct{})
	}
	r.liveWorkers[w] = struct{}{}
	r.workersMu.Unlock()
	go func() {
		defer close(w.done)
		modCtx := experimental.WithMemoryAllocator(w.ctx, w.mem)
		cfg := wazero.NewModuleConfig().WithName("").WithRandSource(rand.Reader).WithStdin(w.reader).WithStdout(w.writer)
		mod, _ := r.box.InstantiateModule(modCtx, r.compiled, cfg)
		if mod != nil {
			_ = mod.Close(context.Background())
		}
	}()
	select {
	case reply := <-w.respCh:
		if reply.err != nil {
			r.discardWorker(w)
			return nil, reply.err
		}
		return w, nil
	case <-w.done:
		r.discardWorker(w)
		return nil, errors.New("worker exited during warmup")
	case <-ctx.Done():
		r.discardWorker(w)
		return nil, ctx.Err()
	}
}

func (r *Runtime) takeWorker(ctx context.Context) (*streamWorker, error) {
	r.workersMu.Lock()
	if r.workersClosed {
		r.workersMu.Unlock()
		return nil, errors.New("runtime closed")
	}
	if n := len(r.workers); n > 0 {
		w := r.workers[n-1]
		r.workers[n-1] = nil
		r.workers = r.workers[:n-1]
		r.workersMu.Unlock()
		return w, nil
	}
	r.workersMu.Unlock()
	return r.startWorker(ctx)
}

func (r *Runtime) returnWorker(w *streamWorker) {
	limit := invocationCapacity(runtime.GOMAXPROCS(0))
	r.workersMu.Lock()
	if !r.workersClosed && len(r.workers) < limit {
		r.workers = append(r.workers, w)
		r.workersMu.Unlock()
		return
	}
	delete(r.liveWorkers, w)
	r.workersMu.Unlock()
	w.stop()
}

func (r *Runtime) discardWorker(w *streamWorker) {
	r.workersMu.Lock()
	delete(r.liveWorkers, w)
	r.workersMu.Unlock()
	w.stop()
}

func (r *Runtime) closeWorkers() {
	r.workersMu.Lock()
	r.workersClosed = true
	live := make([]*streamWorker, 0, len(r.liveWorkers))
	for w := range r.liveWorkers {
		live = append(live, w)
	}
	r.workers = nil
	r.liveWorkers = nil
	r.workersMu.Unlock()
	for _, w := range live {
		w.stop()
	}
}

func (r *Runtime) workerCount() int {
	r.workersMu.Lock()
	defer r.workersMu.Unlock()
	return len(r.liveWorkers)
}

func (r *Runtime) invokeStream(ctx context.Context, op string, payload []byte) ([]byte, uint64, error) {
	w, err := r.takeWorker(ctx)
	if err != nil {
		return nil, 0, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
	}
	capBytes := w.mem.snapSize()
	frame := encodeStreamFrame(payload, false)
	select {
	case w.reqCh <- frame:
	case <-w.done:
		r.discardWorker(w)
		return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
	case <-ctx.Done():
		r.discardWorker(w)
		return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
	}
	select {
	case reply := <-w.respCh:
		if reply.err != nil {
			r.discardWorker(w)
			return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
		}
		if reply.grew {
			r.discardWorker(w)
		} else {
			r.returnWorker(w)
		}
		return reply.data, capBytes, nil
	case <-w.done:
		select {
		case reply := <-w.respCh:
			r.discardWorker(w)
			if reply.err != nil {
				return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
			}
			return reply.data, capBytes, nil
		default:
			r.discardWorker(w)
			return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
		}
	case <-ctx.Done():
		r.discardWorker(w)
		return nil, capBytes, fmt.Errorf("sandbox.limits %s 规则执行失败或超时", op)
	}
}

