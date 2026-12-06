package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

type resourceRecord struct {
	Name   string `json:"name"`
	Mode   string `json:"mode"`
	Source string `json:"source"`
	Result string `json:"result"`
	Bytes  int    `json:"bytes"`
}

func hash(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func short(data []byte, offset int) int {
	return int(binary.LittleEndian.Uint16(data[offset:]))
}

func long(data []byte, offset int) int {
	return int(binary.LittleEndian.Uint32(data[offset:]))
}

func metadata(name string, data []byte) ([]byte, string, error) {
	fail := func() ([]byte, string, error) { return nil, "", fmt.Errorf("unsupported metadata resource %s", name) }
	switch filepath.Ext(name) {
	case ".SHP", ".TEM", ".SNO":
		if len(data) < 14 {
			return fail()
		}
		if len(data) >= 40 && short(data, 0) == 24 && short(data, 2) == 24 {
			count := short(data, 4)
			if count < 1 || count > 4096 || short(data, 8)*short(data, 10) > count {
				return fail()
			}
			controlCount := short(data, 8) * short(data, 10)
			control, mapping := long(data, 32), long(data, 36)
			if controlCount < 1 || control < 40 || control+controlCount > len(data) || mapping < 40 || mapping+count > len(data) {
				return fail()
			}
			out := make([]byte, 617+controlCount+count)
			copy(out, data[:40])
			binary.LittleEndian.PutUint32(out[12:], uint32(len(out)))
			binary.LittleEndian.PutUint32(out[16:], 40)
			binary.LittleEndian.PutUint32(out[20:], 0)
			binary.LittleEndian.PutUint32(out[24:], 0)
			binary.LittleEndian.PutUint32(out[28:], 616)
			binary.LittleEndian.PutUint32(out[32:], 617)
			binary.LittleEndian.PutUint32(out[36:], uint32(617+controlCount))
			copy(out[617:], data[control:control+controlCount])
			for index, value := range data[mapping : mapping+count] {
				if value == 255 {
					out[617+controlCount+index] = 255
				}
			}
			return out, "terrain-control", nil
		}
		frames, width, height := short(data, 0), short(data, 6), short(data, 8)
		if frames < 1 || frames > 4096 || width < 1 || width > 512 || height < 1 || height > 512 {
			return fail()
		}
		offset := 14 + (frames+2)*8
		out := make([]byte, offset)
		copy(out[:14], data[:14])
		binary.LittleEndian.PutUint16(out[12:], 0)
		for frame := 0; frame < frames+2; frame++ {
			binary.LittleEndian.PutUint32(out[14+frame*8:], uint32(offset)|0x80000000)
		}
		for remaining := width * height; remaining > 0; {
			count := min(remaining, 65535)
			out = append(out, 254, byte(count), byte(count>>8), 0)
			remaining -= count
		}
		out = append(out, 128)
		return out, "transparent-shape", nil
	case ".FNT":
		if len(data) < 20 || short(data, 0) != len(data) || (data[2] > 1 || data[3] != 5) {
			return nil, "", fmt.Errorf("invalid font header %s length=%d header=%x", name, len(data), data[:min(20, len(data))])
		}
		out := make([]byte, len(data))
		copy(out, data[:20])
		count := int(data[17]) + 1
		for _, table := range []struct{ offset, width int }{{6, 2}, {8, 1}, {12, 2}} {
			start := short(data, table.offset)
			end := start + count*table.width
			if start < 20 || end > len(data) {
				return fail()
			}
			copy(out[start:end], data[start:end])
		}
		return out, "font-metrics", nil
	case ".INI", ".ENG":
		return data, "rule-text", nil
	case ".PAL":
		if len(data) != 768 {
			return fail()
		}
		return data, "palette", nil
	}
	return fail()
}

func resourceCRC(name string) int32 {
	data := []byte(strings.ToUpper(name))
	for len(data)%4 != 0 {
		data = append(data, 0)
	}
	var value uint32
	for offset := 0; offset < len(data); offset += 4 {
		value = value<<1 | value>>31
		value += binary.LittleEndian.Uint32(data[offset:])
	}
	return int32(value)
}

func pack(files map[string][]byte) ([]byte, error) {
	type entry struct {
		crc  int32
		data []byte
	}
	entries := []entry{}
	seen := map[int32]bool{}
	total := 0
	for name, data := range files {
		crc := resourceCRC(name)
		if seen[crc] || len(data) > 10485760 || total+len(data) > 16777216 {
			return nil, errors.New("resource CRC collision or size overflow")
		}
		seen[crc] = true
		entries = append(entries, entry{crc, data})
		total += len(data)
	}
	if len(entries) == 0 || len(entries) > 32767 {
		return nil, errors.New("invalid resource entry count")
	}
	sort.Slice(entries, func(a, b int) bool { return entries[a].crc < entries[b].crc })
	out := make([]byte, 6+12*len(entries), 6+12*len(entries)+total)
	binary.LittleEndian.PutUint16(out, uint16(len(entries)))
	binary.LittleEndian.PutUint32(out[2:], uint32(total))
	offset := 0
	for index, item := range entries {
		block := out[6+index*12:]
		binary.LittleEndian.PutUint32(block, uint32(item.crc))
		binary.LittleEndian.PutUint32(block[4:], uint32(offset))
		binary.LittleEndian.PutUint32(block[8:], uint32(len(item.data)))
		offset += len(item.data)
	}
	for _, item := range entries {
		out = append(out, item.data...)
	}
	return out, nil
}

func run() error {
	source := flag.String("source", "", "")
	resources := flag.String("resources", "", "")
	core := flag.String("core", "", "")
	art := flag.String("art", "", "")
	output := flag.String("out", "", "")
	flag.Parse()
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	base := filepath.Join(root, ".local/redalert")
	destination, err := filepath.Abs(*output)
	if err != nil || !strings.HasPrefix(destination, base+string(os.PathSeparator)) {
		return errors.New("rule output must use .local/redalert")
	}
	for path := destination; path != root; path = filepath.Dir(path) {
		if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSymlink != 0 {
			return errors.New("rule output cannot traverse symlinks")
		}
	}
	if err := os.MkdirAll(destination, 0755); err != nil {
		return err
	}
	program, err := os.ReadFile(*core)
	if err != nil {
		return err
	}
	ctx := context.Background()
	world, err := engine.NewWorld(ctx, program, os.DirFS(*resources))
	if err != nil {
		return err
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 8, 95); err != nil {
		return err
	}
	files := map[string][]byte{}
	records := []resourceRecord{}
	add := func(name string, data []byte) error {
		if files[name] != nil {
			return errors.New("duplicate resource: " + name)
		}
		out, mode, err := metadata(name, data)
		if err != nil {
			return err
		}
		files[name] = out
		records = append(records, resourceRecord{name, mode, hash(data), hash(out), len(out)})
		return nil
	}
	archive, err := zip.OpenReader(*art)
	if err != nil {
		return err
	}
	defer archive.Close()
	for _, entry := range archive.File {
		if !strings.HasPrefix(entry.Name, "shapes/") {
			continue
		}
		reader, err := entry.Open()
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(reader, 10485761))
		reader.Close()
		if err != nil || len(data) > 10485760 {
			return errors.New("invalid art archive resource")
		}
		if err := add(strings.TrimPrefix(entry.Name, "shapes/"), data); err != nil {
			return err
		}
	}
	names := map[string]bool{"RULES.INI": true, "CONQUER.ENG": true, "TEMPERAT.PAL": true, "SNOW.PAL": true}
	pattern := regexp.MustCompile(`"([A-Za-z0-9_-]{1,16}\.(?:[Ii][Nn][Ii]|[Ff][Nn][Tt]|[Pp][Aa][Ll]|[Ee][Nn][Gg]))"`)
	err = filepath.WalkDir(*source, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() || filepath.Ext(path) != ".cpp" && filepath.Ext(path) != ".h" {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, match := range pattern.FindAllSubmatch(data, -1) {
			names[strings.ToUpper(string(match[1]))] = true
		}
		return nil
	})
	if err != nil {
		return err
	}
	sorted := []string{}
	for name := range names {
		sorted = append(sorted, name)
	}
	sort.Strings(sorted)
	for _, name := range sorted {
		data, err := world.File(ctx, name)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if err := add(name, data); err != nil {
			return err
		}
	}
	if files["RULES.INI"] == nil || files["CONQUER.ENG"] == nil {
		return errors.New("missing original rules or strings")
	}
	bundle, err := pack(files)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(destination, "LOCAL.MIX"), bundle, 0644); err != nil {
		return err
	}
	type archiveEntry struct {
		name string
		data []byte
	}
	entries := []archiveEntry{{"LOCAL.MIX", bundle}}
	for _, spec := range engine.Maps() {
		mapName := spec.ID + ".MPR"
		mapData, err := os.ReadFile(filepath.Join(*resources, mapName))
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(destination, mapName), mapData, 0644); err != nil {
			return err
		}
		entries = append(entries, archiveEntry{mapName, mapData})
	}
	sort.Slice(records, func(a, b int) bool { return records[a].Name < records[b].Name })
	report, _ := json.MarshalIndent(map[string]any{"files": len(files), "bytes": len(bundle), "pixelBytes": 0, "audioBytes": 0, "sha256": hash(bundle), "resources": records}, "", "  ")
	if err := os.WriteFile(filepath.Join(destination, "manifest.json"), append(report, '\n'), 0644); err != nil {
		return err
	}
	var compressed bytes.Buffer
	writer := zip.NewWriter(&compressed)
	sort.Slice(entries, func(a, b int) bool { return entries[a].name < entries[b].name })
	for _, item := range entries {
		entry, err := writer.Create(item.name)
		if err != nil {
			return err
		}
		if _, err := entry.Write(item.data); err != nil {
			return err
		}
	}
	if err := writer.Close(); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(destination, "rules.zip"), compressed.Bytes(), 0644); err != nil {
		return err
	}
	fmt.Printf("files=%d metadata=%d compressed=%d sha256=%s\n", len(files), len(bundle), compressed.Len(), hash(bundle))
	return nil
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
