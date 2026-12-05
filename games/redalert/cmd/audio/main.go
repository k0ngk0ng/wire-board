package main

import (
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

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

type audioFile struct {
	Name   string `json:"name"`
	Bytes  int    `json:"bytes"`
	SHA256 string `json:"sha256"`
}

func run() error {
	source := flag.String("source", "", "")
	resources := flag.String("resources", "", "")
	core := flag.String("core", "", "")
	output := flag.String("out", "", "")
	flag.Parse()
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	base := filepath.Join(root, ".local/redalert")
	destination, err := filepath.Abs(*output)
	if err != nil || !strings.HasPrefix(destination, base+string(os.PathSeparator)) {
		return errors.New("audio output must use .local/redalert")
	}
	for path := destination; path != root; path = filepath.Dir(path) {
		if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSymlink != 0 {
			return errors.New("audio output cannot traverse symlinks")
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
	text, err := os.ReadFile(*source)
	if err != nil {
		return err
	}
	names := map[string]bool{}
	pattern := regexp.MustCompile(`"([A-Za-z0-9_-]{1,16})"`)
	for _, match := range pattern.FindAllSubmatch(text, -1) {
		names[strings.ToUpper(string(match[1]))] = true
	}
	sorted := []string{}
	for name := range names {
		sorted = append(sorted, name)
	}
	sort.Strings(sorted)
	records := []audioFile{}
	for _, name := range sorted {
		for _, suffix := range []string{".AUD", ".V00", ".V01", ".V02", ".V03", ".R00", ".R01", ".R02", ".R03", ".JUV"} {
			filename := name + suffix
			data, err := world.File(ctx, filename)
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil {
				return err
			}
			if len(data) < 12 || len(data) > 10485760 {
				return errors.New("invalid original audio length: " + filename)
			}
			sum := sha256.Sum256(data)
			records = append(records, audioFile{filename, len(data), hex.EncodeToString(sum[:])})
			if err := os.WriteFile(filepath.Join(destination, filename), data, 0644); err != nil {
				return err
			}
		}
	}
	if len(records) < 120 {
		return errors.New("original audio collection is incomplete")
	}
	manifest, _ := json.MarshalIndent(map[string]any{"files": records}, "", "  ")
	if err := os.WriteFile(filepath.Join(destination, "manifest.json"), append(manifest, '\n'), 0644); err != nil {
		return err
	}
	fmt.Printf("extracted=%d\n", len(records))
	return nil
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
