package engine

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io/fs"
	"regexp"
)

type AssetFrame struct {
	Width  int
	Height int
	Frames int
	Pixels []byte
}

type MapLayout struct {
	X       int                 `json:"x"`
	Y       int                 `json:"y"`
	Width   int                 `json:"width"`
	Height  int                 `json:"height"`
	Theater int                 `json:"theater"`
	Cells   [][]json.RawMessage `json:"cells"`
}

func (w *World) MapLayout(ctx context.Context) (MapLayout, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result MapLayout
	err := w.readJSON(ctx, "raWorldMap", &result, 2097152)
	return result, err
}

var assetFilename = regexp.MustCompile(`^[A-Z0-9_-]{1,16}\.[A-Z0-9]{1,3}$`)

func (w *World) readFile(ctx context.Context, name string) ([]byte, error) {
	if !assetFilename.MatchString(name) || len(name) >= 64 {
		return nil, errors.New("invalid original resource name")
	}
	values, err := w.call(ctx, "raWorldFileName")
	if err != nil {
		return nil, err
	}
	if !w.module.Memory().Write(uint32(values[0]), append([]byte(name), 0)) {
		return nil, errors.New("original resource name exceeds memory")
	}
	values, err = w.call(ctx, "raWorldReadFile")
	if err != nil {
		return nil, err
	}
	length := uint32(values[0])
	if length == 0 {
		return nil, fs.ErrNotExist
	}
	values, err = w.call(ctx, "raWorldFileData")
	if err != nil {
		return nil, err
	}
	data, ok := w.module.Memory().Read(uint32(values[0]), length)
	if !ok {
		return nil, errors.New("original resource exceeds memory")
	}
	return append([]byte(nil), data...), nil
}

func (w *World) File(ctx context.Context, name string) ([]byte, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.readFile(ctx, name)
}

func (w *World) Asset(ctx context.Context, name string, frame int) (AssetFrame, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var result AssetFrame
	if frame < 0 || frame > 4095 {
		return result, errors.New("invalid original frame")
	}
	if _, err := w.readFile(ctx, name); err != nil {
		return result, err
	}
	values, err := w.call(ctx, "raWorldDecodeAsset", uint64(frame))
	if err != nil {
		return result, err
	}
	if len(values) != 1 || values[0] == 0 {
		return result, errors.New("original asset decode failed")
	}
	info, ok := w.module.Memory().Read(uint32(values[0]), 12)
	if !ok {
		return result, errors.New("original asset metadata exceeds memory")
	}
	result.Width = int(binary.LittleEndian.Uint32(info))
	result.Height = int(binary.LittleEndian.Uint32(info[4:]))
	result.Frames = int(binary.LittleEndian.Uint32(info[8:]))
	values, err = w.call(ctx, "raWorldAssetPixels")
	if err != nil {
		return result, err
	}
	data, ok := w.module.Memory().Read(uint32(values[0]), uint32(result.Width*result.Height))
	if !ok {
		return result, errors.New("original asset pixels exceed memory")
	}
	result.Pixels = append([]byte(nil), data...)
	return result, nil
}

func (w *World) Palette(ctx context.Context) ([]byte, []byte, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	read := func(name string, length uint32) ([]byte, error) {
		values, err := w.call(ctx, name)
		if err != nil {
			return nil, err
		}
		data, ok := w.module.Memory().Read(uint32(values[0]), length)
		if !ok {
			return nil, errors.New("original palette exceeds memory")
		}
		return append([]byte(nil), data...), nil
	}
	palette, err := read("raWorldPalette", 768)
	if err != nil {
		return nil, nil, err
	}
	remaps, err := read("raWorldRemaps", 2048)
	return palette, remaps, err
}
