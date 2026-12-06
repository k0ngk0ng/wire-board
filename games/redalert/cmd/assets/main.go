package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

type shapeInfo struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Frames int    `json:"frames"`
	Bytes  int    `json:"bytes"`
	SHA256 string `json:"sha256"`
}

func run() error {
	source := flag.String("source", "", "")
	resources := flag.String("resources", "", "")
	core := flag.String("core", "", "")
	output := flag.String("out", "", "")
	hiRes := flag.Bool("hires", false, "")
	flag.Parse()
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	base := filepath.Join(root, ".local/redalert")
	destination, err := filepath.Abs(*output)
	if err != nil || !strings.HasPrefix(destination, base+string(os.PathSeparator)) {
		return errors.New("asset output must use .local/redalert")
	}
	if err = os.MkdirAll(destination, 0755); err != nil {
		return err
	}
	program, err := os.ReadFile(*core)
	if err != nil {
		return err
	}
	ctx := context.Background()
	var resourceFS fs.FS = os.DirFS(*resources)
	if *hiRes {
		files := fstest.MapFS{}
		entries, err := os.ReadDir(*resources)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if entry.IsDir() || entry.Type()&fs.ModeSymlink != 0 {
				return errors.New("invalid original resource entry")
			}
			name := entry.Name()
			input := name
			if name == "LORES.MIX" {
				input = "HIRES.MIX"
			}
			data, err := os.ReadFile(filepath.Join(*resources, input))
			if err != nil {
				return err
			}
			files[name] = &fstest.MapFile{Data: data}
		}
		resourceFS = files
	}
	factory, err := engine.NewWorldFactory(ctx, program, resourceFS)
	if err != nil {
		return err
	}
	defer factory.Close(ctx)
	names := map[string]bool{"MCV": true, "FACT": true, "CLEAR1": true, "OREMINE": true, "MINE": true}
	pattern := regexp.MustCompile(`"([A-Za-z0-9_-]{1,12})"`)
	fullPattern := regexp.MustCompile(`(?i)"([a-z0-9_-]{1,16})\.shp"`)
	for _, name := range []string{"SIDE1NA", "SIDE2NA", "SIDE3NA", "SIDE1US", "SIDE2US", "SIDE3US", "STRIPNA", "STRIPUS", "NATORADR", "USSRRADR", "NRADRFRM", "URADRFRM", "TABS", "POWER", "POWERBAR", "CLOCK", "PIPS", "REPAIR", "SELL", "MAP", "STRIPUP", "STRIPDN"} {
		names[name] = true
	}
	err = filepath.WalkDir(*source, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if entry.Name() == ".git" {
				return filepath.SkipDir
			}
			return nil
		}
		if filepath.Ext(path) != ".cpp" && filepath.Ext(path) != ".h" {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, match := range fullPattern.FindAllSubmatch(data, -1) {
			names[strings.ToUpper(string(match[1]))] = true
		}
		for _, match := range pattern.FindAllSubmatch(data, -1) {
			name := strings.ToUpper(string(match[1]))
			names[name] = true
			if len(name) <= 8 {
				names[name+"MAKE"] = true
				names[name+"ICON"] = true
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	layouts := map[string]engine.MapLayout{}
	var tempWorld, snowWorld *engine.World
	defer func() {
		if tempWorld != nil {
			tempWorld.Close(ctx)
		}
		if snowWorld != nil {
			snowWorld.Close(ctx)
		}
	}()
	for _, spec := range engine.Maps() {
		w, err := factory.New(ctx)
		if err != nil {
			return err
		}
		if err := w.StartConfigured(ctx, 8, 95, engine.WorldOptions{Map: spec.ID}); err != nil {
			w.Close(ctx)
			return fmt.Errorf("start map %s: %w", spec.ID, err)
		}
		layout, err := w.MapLayout(ctx)
		if err != nil {
			w.Close(ctx)
			return fmt.Errorf("map layout %s: %w", spec.ID, err)
		}
		layouts[spec.ID] = layout
		for _, cell := range layout.Cells {
			var name string
			if len(cell) >= 1 && json.Unmarshal(cell[0], &name) == nil {
				name = strings.ToUpper(name)
				names[strings.TrimSuffix(name, filepath.Ext(name))] = true
			}
		}
		if spec.Theater == 0 && tempWorld == nil {
			tempWorld = w
		} else if spec.Theater == 1 && snowWorld == nil {
			snowWorld = w
		} else {
			w.Close(ctx)
		}
	}
	if tempWorld == nil || snowWorld == nil {
		return errors.New("missing temperate or snow map world")
	}
	palette, remaps, err := tempWorld.Palette(ctx)
	if err != nil {
		return err
	}
	snowPalette, snowRemaps, err := snowWorld.Palette(ctx)
	if err != nil {
		return err
	}
	sorted := make([]string, 0, len(names))
	for name := range names {
		sorted = append(sorted, name)
	}
	sort.Strings(sorted)
	file, err := os.Create(filepath.Join(destination, "art.zip"))
	if err != nil {
		return err
	}
	defer file.Close()
	archive := zip.NewWriter(file)
	write := func(name string, data []byte) error {
		entry, err := archive.Create(name)
		if err != nil {
			return err
		}
		_, err = entry.Write(data)
		return err
	}
	metadata := map[string]shapeInfo{}
	count := 0
	for index, name := range sorted {
		for _, suffix := range []string{".SHP", ".TEM", ".SNO"} {
			filename := name + suffix
			if filename == "MOUSE.SHP" || *hiRes && filename == "SIDEBAR.SHP" {
				continue
			}
			reader := tempWorld
			if suffix == ".SNO" {
				reader = snowWorld
			}
			data, err := reader.File(ctx, filename)
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil {
				return err
			}
			frame, err := reader.Asset(ctx, filename, 0)
			if err != nil {
				return fmt.Errorf("decode %s: %w", filename, err)
			}
			sum := sha256.Sum256(data)
			metadata[filename] = shapeInfo{frame.Width, frame.Height, frame.Frames, len(data), hex.EncodeToString(sum[:])}
			if err = write("shapes/"+filename, data); err != nil {
				return err
			}
			count++
		}
		if index%500 == 0 {
			fmt.Printf("Scanned %d/%d candidates, found %d shapes\n", index, len(sorted), count)
		}
	}
	for _, name := range []string{"6POINT.FNT", "12METFNT.FNT", "8POINT.FNT", "LED.FNT", "GRAD6FNT.FNT"} {
		data, err := tempWorld.File(ctx, name)
		if err != nil {
			return err
		}
		if err := write("fonts/"+name, data); err != nil {
			return err
		}
	}
	if data, err := tempWorld.File(ctx, "MOUSE.SHP"); err == nil {
		if err := write("cursors/MOUSE.SHP", data); err != nil {
			return err
		}
	}
	data, err := json.Marshal(metadata)
	if err != nil {
		return err
	}
	if err = write("metadata.json", data); err != nil {
		return err
	}
	defaultLayout := layouts[engine.DefaultMapID()]
	data, err = json.Marshal(defaultLayout)
	if err != nil {
		return err
	}
	if err = write("map.json", data); err != nil {
		return err
	}
	for _, spec := range engine.Maps() {
		body, err := json.Marshal(layouts[spec.ID])
		if err != nil {
			return err
		}
		if err = write("maps/"+spec.ID+".json", body); err != nil {
			return err
		}
	}
	if err = write("palette.bin", palette); err != nil {
		return err
	}
	if err = write("remaps.bin", remaps); err != nil {
		return err
	}
	if err = write("palettes/snow.bin", snowPalette); err != nil {
		return err
	}
	if err = write("palettes/snow-remaps.bin", snowRemaps); err != nil {
		return err
	}
	if err = archive.Close(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	data, err = os.ReadFile(filepath.Join(destination, "art.zip"))
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	identity, _ := json.MarshalIndent(map[string]any{"shapes": count, "maps": len(layouts), "bytes": len(data), "sha256": hex.EncodeToString(sum[:]), "mapWidth": defaultLayout.Width, "mapHeight": defaultLayout.Height}, "", "  ")
	if err = os.WriteFile(filepath.Join(destination, "art.json"), append(identity, '\n'), 0644); err != nil {
		return err
	}
	fmt.Println(string(identity))
	return nil
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
