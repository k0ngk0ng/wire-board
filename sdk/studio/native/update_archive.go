package main

import (
	"archive/zip"
	"bytes"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func (f releaseFeed) prepare(m releaseInfo, raw []byte) (string, error) {
	reader, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil || len(reader.File) > 4096 {
		return "", badUpdate
	}
	prefix, binary, core := "Joyverse Studio/", "Studio.exe", "Resources/studio-core.exe"
	if m.Platform == "macos-aarch64" {
		prefix = "Joyverse Studio.app/Contents/"
		binary, core = "MacOS/Studio", "Resources/studio-core"
	}
	entries := map[string]*zip.File{}
	var total uint64
	for _, item := range reader.File {
		name := item.Name
		if !item.Mode().IsRegular() || !strings.HasPrefix(name, prefix) || !fs.ValidPath(name) || strings.ContainsAny(name, "\\:\x00") || item.UncompressedSize64 > 256<<20 {
			return "", badUpdate
		}
		for _, part := range strings.Split(name, "/") {
			if strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
				return "", badUpdate
			}
		}
		total += item.UncompressedSize64
		key := strings.ToLower(name)
		if total > 768<<20 || entries[key] != nil {
			return "", badUpdate
		}
		entries[key] = item
	}
	if entries[strings.ToLower(prefix+binary)] == nil || entries[strings.ToLower(prefix+core)] == nil {
		return "", badUpdate
	}
	dest := filepath.Join(f.cache, m.SHA256)
	existing, err := os.Lstat(dest)
	fresh := os.IsNotExist(err)
	work := dest
	if fresh {
		work, err = os.MkdirTemp(f.cache, ".extract-")
		if err != nil {
			return "", diskError
		}
		defer os.RemoveAll(work)
	} else if err != nil || !existing.IsDir() || existing.Mode()&os.ModeSymlink != 0 {
		return "", badUpdate
	}
	if !fresh {
		seen := 0
		err = filepath.WalkDir(work, func(path string, d fs.DirEntry, e error) error {
			if e != nil || d.Type()&os.ModeSymlink != 0 {
				return badUpdate
			}
			if !d.IsDir() {
				seen++
			}
			return nil
		})
		if err != nil || seen != len(entries) {
			return "", badUpdate
		}
	}
	for _, item := range reader.File {
		file := filepath.Join(work, filepath.FromSlash(item.Name))
		handle, e := item.Open()
		if e != nil {
			return "", badUpdate
		}
		data, e := io.ReadAll(io.LimitReader(handle, int64(item.UncompressedSize64)+1))
		handle.Close()
		if e != nil || uint64(len(data)) != item.UncompressedSize64 {
			return "", badUpdate
		}
		if item.Name == prefix+binary && !verifyUpdate(f.packages, data, m.ApplicationSignature) {
			return "", badUpdate
		}
		if fresh {
			mode := os.FileMode(0600)
			if item.Mode()&0111 != 0 {
				mode = 0700
			}
			if os.MkdirAll(filepath.Dir(file), 0700) != nil || os.WriteFile(file, data, mode) != nil {
				return "", diskError
			}
		} else {
			fileBytes, e := regular(file, int64(len(data)))
			if e != nil || !bytes.Equal(fileBytes, data) {
				return "", badUpdate
			}
		}
	}
	if fresh && os.Rename(work, dest) != nil {
		return "", diskError
	}
	return filepath.Join(dest, filepath.FromSlash(prefix+binary)), nil
}
