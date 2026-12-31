package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

const versionsDir = ".studio-versions"

type savedVersion struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	Digest  string `json:"digest"`
}

func versions(root *os.Root) ([]savedVersion, error) {
	rows := []savedVersion{}
	dir, err := root.Lstat(versionsDir)
	if errors.Is(err, os.ErrNotExist) {
		return rows, nil
	}
	if err != nil || !dir.IsDir() {
		return nil, fmt.Errorf("版本目录无效")
	}
	d, err := root.Open(versionsDir)
	if err != nil {
		return nil, err
	}
	defer d.Close()
	items, err := d.ReadDir(501)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	if len(items) > 500 {
		return nil, fmt.Errorf("版本目录过大")
	}
	for _, file := range items {
		parts := strings.Split(strings.TrimSuffix(file.Name(), ".zip"), "-")
		if len(parts) != 3 || !strings.HasSuffix(file.Name(), ".zip") || !file.Type().IsRegular() || !studio.ValidDigest(parts[2]) || !studio.Newer("0.0.0", parts[1]) && parts[1] != "0.0.0" {
			continue
		}
		rows = append(rows, savedVersion{parts[0], parts[1], parts[2]})
	}
	slices.SortFunc(rows, func(a, b savedVersion) int {
		if a.Version == b.Version {
			return strings.Compare(a.ID, b.ID)
		}
		if studio.Newer(a.Version, b.Version) {
			return 1
		}
		return -1
	})
	return rows, nil
}
func (v savedVersion) path() string {
	return filepath.Join(versionsDir, v.ID+"-"+v.Version+"-"+v.Digest+".zip")
}
func saveVersion(root *os.Root, p *studio.Project, raw []byte) (response, error) {
	rows, err := versions(root)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		if row.ID == p.Meta.ID && row.Version == p.Meta.Version {
			return nil, fmt.Errorf("已有同版本快照，请先提高版本号")
		}
	}
	if len(rows) >= 500 {
		return nil, fmt.Errorf("版本数量已达上限")
	}
	if err = root.MkdirAll(versionsDir, 0700); err != nil {
		return nil, err
	}
	v := savedVersion{p.Meta.ID, p.Meta.Version, p.Digest}
	name := v.path()
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return nil, err
	}
	_, err = file.Write(raw)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		root.Remove(name)
		return nil, err
	}
	return response{"digest": p.Digest}, nil
}
func (e *engine) restore(root *os.Root, s *snapshot, q request) (response, error) {
	if !studio.ValidDigest(q.Path) || !filepath.IsAbs(q.Archive) {
		return nil, fmt.Errorf("版本或目标目录无效")
	}
	rows, err := versions(root)
	if err != nil {
		return nil, err
	}
	for _, v := range rows {
		if v.Digest != q.Path {
			continue
		}
		file, err := root.Open(v.path())
		if err != nil {
			return nil, err
		}
		defer file.Close()
		raw, err := io.ReadAll(io.LimitReader(file, studio.MaxArchive+1))
		if err != nil || studio.Digest(raw) != q.Path {
			return nil, fmt.Errorf("版本快照已损坏")
		}
		p, err := studio.ReadWorkspace(raw)
		if err != nil || p.Meta.ID != v.ID || p.Meta.Version != v.Version || p.Meta.Source != s.meta.Source {
			return nil, fmt.Errorf("快照来源不一致")
		}
		original, err := e.original(p.Meta.Source)
		if err != nil {
			return nil, err
		}
		if err = studio.CheckWorkspace(original, p); err != nil {
			return nil, err
		}
		dir, err := writeProject(q.Archive, p)
		if err != nil {
			return nil, err
		}
		e.clear()
		e.owner = dir
		e.problem = ""
		return e.handle(request{Op: "open", Dir: dir})
	}
	return nil, fmt.Errorf("找不到版本")
}
func (e *engine) overview(r *os.Root, s *snapshot, base *studio.Project) (response, error) {
	rows, err := versions(r)
	if err != nil {
		return nil, err
	}
	hash := ""
	var issue string
	if data, err := s.pack(); err != nil {
		issue = err.Error()
	} else if p, err := studio.ReadWorkspace(data); err != nil {
		issue = err.Error()
	} else if base == nil {
		issue = "原工程未开放"
	} else if err = studio.CheckWorkspace(base, p); err != nil {
		issue = err.Error()
	} else {
		hash = p.Digest
	}
	row := e.originRow(s.meta.Source)
	mode := e.platform.coverMode(&studio.Project{Meta: s.meta, Files: s.files})
	return response{"sourceOnly": row.SourceOnly, "limitation": row.Limitation, "coverMode": mode, "key": studio.Digest(s.files["studio.json"]), "spec": s.meta, "history": rows, "checked": hash != "" && e.verified == hash, "digest": hash, "issue": issue, "diagnostic": e.problem}, nil
}
func (e *engine) configure(r *os.Root, s *snapshot, q request) (response, error) {
	var spec studio.Spec
	if err := json.Unmarshal([]byte(q.Body), &spec); err != nil {
		return nil, fmt.Errorf("请检查作品配置")
	}
	updated := s.meta
	updated.Title = strings.TrimSpace(spec.Title)
	updated.ID = spec.ID
	updated.Version = spec.Version
	updated.Players = spec.Players
	updated.Guide = spec.Guide
	updated.Description = spec.Description
	updated.Cover = spec.Cover
	updated.Brief = spec.Brief
	if len(spec.Options) > 0 {
		updated.Options = spec.Options
	}
	if err := studio.CheckSpec(updated); err != nil {
		return nil, err
	}
	raw, err := json.MarshalIndent(updated, "", "  ")
	if err != nil || len(raw) >= 32768 {
		return nil, fmt.Errorf("工程清单过大")
	}
	e.clear()
	return save(r, s, request{Path: "studio.json", Base: q.Base, Body: string(raw) + "\n"})
}
