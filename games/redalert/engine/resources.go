package engine

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"io"
	"io/fs"
	"sort"
	"strings"
	"time"
)

type memoryResources struct {
	files map[string][]byte
	names []string
}

type resourceInfo struct {
	name string
	size int64
	dir  bool
}

type resourceFile struct {
	*bytes.Reader
	info   resourceInfo
	names  []string
	files  map[string][]byte
	offset int
	closed bool
}

func copyResources(source fs.FS) (*memoryResources, [32]byte, error) {
	result := &memoryResources{files: make(map[string][]byte)}
	entries, err := fs.ReadDir(source, ".")
	if err != nil {
		return nil, [32]byte{}, err
	}
	total := 0
	seen := map[string]bool{}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || entry.Type()&fs.ModeSymlink != 0 || !fs.ValidPath(name) || strings.Contains(name, "/") || seen[strings.ToUpper(name)] {
			return nil, [32]byte{}, errors.New("invalid redalert resource file")
		}
		data, err := fs.ReadFile(source, name)
		if err != nil {
			return nil, [32]byte{}, err
		}
		total += len(data)
		if len(data) > 33554432 || total > 67108864 {
			return nil, [32]byte{}, errors.New("redalert resource size limit exceeded")
		}
		result.files[name] = append([]byte(nil), data...)
		result.names = append(result.names, name)
		seen[strings.ToUpper(name)] = true
	}
	sort.Strings(result.names)
	hash := sha256.New()
	for _, name := range result.names {
		hash.Write([]byte(name))
		hash.Write([]byte{0})
		sum := sha256.Sum256(result.files[name])
		hash.Write(sum[:])
	}
	var identity [32]byte
	copy(identity[:], hash.Sum(nil))
	return result, identity, nil
}

func (r *memoryResources) Open(name string) (fs.File, error) {
	if name == "." {
		return &resourceFile{Reader: bytes.NewReader(nil), info: resourceInfo{name: ".", dir: true}, names: r.names, files: r.files}, nil
	}
	data, ok := r.files[name]
	if !ok || !fs.ValidPath(name) {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
	}
	return &resourceFile{Reader: bytes.NewReader(data), info: resourceInfo{name: name, size: int64(len(data))}}, nil
}

func (r *resourceFile) Stat() (fs.FileInfo, error) {
	if r.closed {
		return nil, fs.ErrClosed
	}
	return r.info, nil
}

func (r *resourceFile) Close() error {
	r.closed = true
	return nil
}

func (r *resourceFile) ReadDir(count int) ([]fs.DirEntry, error) {
	if r.closed {
		return nil, fs.ErrClosed
	}
	if !r.info.dir {
		return nil, fs.ErrInvalid
	}
	if r.offset >= len(r.names) && count > 0 {
		return nil, io.EOF
	}
	end := len(r.names)
	if count > 0 && r.offset+count < end {
		end = r.offset + count
	}
	entries := make([]fs.DirEntry, 0, end-r.offset)
	for _, name := range r.names[r.offset:end] {
		entries = append(entries, resourceInfo{name: name, size: int64(len(r.files[name]))})
	}
	r.offset = end
	return entries, nil
}

func (r resourceInfo) Name() string               { return r.name }
func (r resourceInfo) Size() int64                { return r.size }
func (r resourceInfo) ModTime() time.Time         { return time.Unix(0, 0) }
func (r resourceInfo) IsDir() bool                { return r.dir }
func (r resourceInfo) Sys() any                   { return nil }
func (r resourceInfo) Type() fs.FileMode          { return r.Mode().Type() }
func (r resourceInfo) Info() (fs.FileInfo, error) { return r, nil }
func (r resourceInfo) Mode() fs.FileMode {
	if r.dir {
		return fs.ModeDir | 0555
	}
	return 0444
}
