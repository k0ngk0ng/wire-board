package engine

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"sync"
)

var browserGzipPool = sync.Pool{
	New: func() any {
		writer, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
		return writer
	},
}

func (w *World) CRC(ctx context.Context) (uint32, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	values, err := w.call(ctx, "raWorldCRC")
	if err != nil || len(values) != 1 {
		return 0, errors.New("original redalert CRC failed")
	}
	return uint32(values[0]), nil
}

func (w *World) BrowserCheckpoint(ctx context.Context) ([]byte, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed || w.module == nil {
		return nil, errors.New("redalert world is closed")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	memory := w.module.Memory()
	data, ok := memory.Read(0, memory.Size())
	if !ok || len(data) > 134217728 {
		return nil, errors.New("redalert browser checkpoint memory limit exceeded")
	}
	header := make([]byte, 80)
	copy(header, "RAWC0001")
	copy(header[8:40], w.factory.coreHash[:])
	copy(header[40:72], w.factory.filesHash[:])
	binary.LittleEndian.PutUint32(header[72:76], w.frame)
	binary.LittleEndian.PutUint32(header[76:80], uint32(len(data)))
	var output bytes.Buffer
	output.Grow(524288)
	output.Write(header)
	writer := browserGzipPool.Get().(*gzip.Writer)
	writer.Reset(&output)
	if _, err := writer.Write(data); err != nil {
		writer.Reset(io.Discard)
		browserGzipPool.Put(writer)
		return nil, err
	}
	if err := writer.Close(); err != nil {
		writer.Reset(io.Discard)
		browserGzipPool.Put(writer)
		return nil, err
	}
	writer.Reset(io.Discard)
	browserGzipPool.Put(writer)
	sum := sha256.Sum256(output.Bytes())
	output.Write(sum[:])
	return output.Bytes(), nil
}

func (f *WorldFactory) RestoreBrowser(ctx context.Context, checkpoint []byte) (*World, error) {
	if len(checkpoint) < 113 || len(checkpoint) > 33554432 || string(checkpoint[:8]) != "RAWC0001" || !bytes.Equal(checkpoint[8:40], f.coreHash[:]) || !bytes.Equal(checkpoint[40:72], f.filesHash[:]) {
		return nil, errors.New("redalert browser checkpoint identity mismatch")
	}
	payload := checkpoint[:len(checkpoint)-32]
	sum := sha256.Sum256(payload)
	if !bytes.Equal(sum[:], checkpoint[len(checkpoint)-32:]) {
		return nil, errors.New("redalert browser checkpoint checksum mismatch")
	}
	length := binary.LittleEndian.Uint32(checkpoint[76:80])
	frame := binary.LittleEndian.Uint32(checkpoint[72:76])
	if length < 67108864 || length > 134217728 || length%65536 != 0 || frame > 1296000 {
		return nil, errors.New("redalert browser checkpoint bounds invalid")
	}
	input := bytes.NewReader(checkpoint[80 : len(checkpoint)-32])
	reader, err := gzip.NewReader(input)
	if err != nil {
		return nil, err
	}
	reader.Multistream(false)
	data := make([]byte, length)
	_, err = io.ReadFull(reader, data)
	var extra [1]byte
	count, end := reader.Read(extra[:])
	closeErr := reader.Close()
	if err != nil || count != 0 || end != io.EOF || closeErr != nil || input.Len() != 0 {
		return nil, errors.New("redalert browser checkpoint decompression failed")
	}
	return f.restoreMemory(ctx, data, frame)
}
