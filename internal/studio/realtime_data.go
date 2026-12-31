package studio

import (
	"bytes"
	"cmp"
	"encoding/binary"
	"slices"
)

type wasmBytes []byte

func (p *wasmBytes) number() (int, bool) {
	v, n := binary.Uvarint(*p)
	if n <= 0 || n > 5 || v > 64<<20 {
		return 0, false
	}
	*p = (*p)[n:]
	return int(v), true
}
func (p *wasmBytes) offset() (int, bool) {
	before := *p
	value, ok := p.number()
	return value, ok && before[len(before)-len(*p)-1]&0x40 == 0
}
func (p *wasmBytes) blob() (wasmBytes, bool) {
	n, ok := p.number()
	if !ok || n > len(*p) {
		return nil, false
	}
	out := (*p)[:n]
	*p = (*p)[n:]
	return out, true
}
func compactStudioData(raw []byte) []byte {
	if len(raw) < 8 || len(raw) > 16<<20 || !bytes.Equal(raw[:8], []byte{0, 97, 115, 109, 1, 0, 0, 0}) {
		return nil
	}
	rest := wasmBytes(raw[8:])
	var data wasmBytes
	var last byte
	var limit, start, end int
	for sections := 0; len(rest) > 0; sections++ {
		if sections >= 64 {
			return nil
		}
		offset := len(raw) - len(rest)
		id := rest[0]
		rest = rest[1:]
		body, ok := rest.blob()
		if !ok {
			return nil
		}
		if id == 0 {
			name, valid := body.blob()
			if !valid || string(name) != "go:buildid" && string(name) != "producers" {
				return nil
			}
			continue
		}
		if id <= last || id == 8 || id > 11 {
			return nil
		}
		last = id
		switch id {
		case 5:
			if len(body) < 3 || body[0] != 1 || body[1] != 0 {
				return nil
			}
			body = body[2:]
			pages, ok := body.number()
			if !ok || pages < 1 || pages > 1024 || len(body) > 0 {
				return nil
			}
			limit = pages << 16
		case 11:
			data = body
			start = offset
			end = len(raw) - len(rest)
		}
	}
	if limit == 0 || len(data) == 0 {
		return nil
	}
	payload := compactActiveData(data, limit)
	if len(payload) == 0 {
		return nil
	}
	buf := binary.AppendUvarint([]byte{11}, uint64(len(payload)))
	if len(raw)-(end-start)+len(buf)+len(payload) > 16<<20 {
		return nil
	}
	out := make([]byte, 0, len(raw)-(end-start)+len(buf)+len(payload))
	out = append(out, raw[:start]...)
	out = append(out, buf...)
	out = append(out, payload...)
	return append(out, raw[end:]...)
}

type memorySpan struct {
	offset int
	body   []byte
}

func (span memorySpan) end() int { return span.offset + len(span.body) }

func compactActiveData(in wasmBytes, limit int) []byte {
	n, ok := in.number()
	if !ok || n < 2 || n > 65536 || n > len(in)/6 {
		return nil
	}
	var runs []memorySpan
	var written int
	zeroes := [64]byte{}
	for range n {
		if len(in) < 6 || in[0] != 0 || in[1] != 0x41 {
			return nil
		}
		in = in[2:]
		offset, ok := in.offset()
		if !ok || offset >= limit || len(in) == 0 || in[0] != 0x0b {
			return nil
		}
		in = in[1:]
		block, ok := in.blob()
		if !ok || len(block) == 0 || len(block) > limit-offset {
			return nil
		}
		written += len(block)
		if written > 16<<20 {
			return nil
		}
		if len(runs) > 0 {
			run := &runs[len(runs)-1]
			gap := offset - run.end()
			if gap >= 0 && gap <= len(zeroes) {
				written += gap
				if written > 16<<20 {
					return nil
				}
				run.body = append(run.body, zeroes[:gap]...)
				run.body = append(run.body, block...)
				continue
			}
		}
		runs = append(runs, memorySpan{offset: offset, body: bytes.Clone(block)})
	}
	if len(in) != 0 || len(runs) == n {
		return nil
	}
	ranges := slices.Clone(runs)
	slices.SortFunc(ranges, func(a, b memorySpan) int { return cmp.Compare(a.offset, b.offset) })
	for i := 1; i < len(ranges); i++ {
		if ranges[i-1].end() > ranges[i].offset {
			return nil
		}
	}
	result := binary.AppendUvarint(nil, uint64(len(runs)))
	for _, span := range runs {
		result = append(result, 0, 0x41)
		result = binary.AppendUvarint(result, uint64(span.offset))
		if result[len(result)-1]&0x40 != 0 {
			result[len(result)-1] |= 128
			result = append(result, 0)
		}
		result = append(result, 0x0b)
		result = binary.AppendUvarint(result, uint64(len(span.body)))
		result = append(result, span.body...)
	}
	return result
}
