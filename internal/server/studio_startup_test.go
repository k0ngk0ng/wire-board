package server

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type startupQuery struct {
	SQL  string
	Args []driver.NamedValue
}

type startupConnector struct {
	driver.Connector
	mu      sync.Mutex
	queries []startupQuery
}

type startupConnection struct {
	driver.Conn
	owner *startupConnector
}

func (c *startupConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	return &startupConnection{Conn: conn, owner: c}, nil
}

func (c *startupConnection) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.owner.mu.Lock()
	c.owner.queries = append(c.owner.queries, startupQuery{query, append([]driver.NamedValue(nil), args...)})
	c.owner.mu.Unlock()
	return c.Conn.(driver.QueryerContext).QueryContext(ctx, query, args)
}

func startupDatabase(t *testing.T, path string) (*Server, *startupConnector) {
	t.Helper()
	c := &startupConnector{Connector: newSessionConnector(path, newVerifiedSessions())}
	db := sql.OpenDB(c)
	db.SetMaxOpenConns(1)
	s := &Server{db: db, cfg: Config{StudioURL: "http://127.0.0.1:1", StudioToken: strings.Repeat("k", 32)}, modules: map[string]gameapi.Module{}, gameNames: map[string]string{}}
	t.Cleanup(func() {
		if s.workshop != nil {
			for _, slot := range s.workshop.slots {
				slot.Close()
			}
		}
		db.Close()
	})
	return s, c
}

func startupDatabasePath(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	s, err := New(Config{DataDir: dir, InviteCode: "startup-test"}, fstest.MapFS{"index.html": {Data: []byte("startup")}})
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	return filepath.Join(dir, "wire-board.db")
}

func startupBlobDatabase(t *testing.T) string {
	t.Helper()
	path := startupDatabasePath(t)
	s, _ := startupDatabase(t, path)
	for i := 0; i < 6; i++ {
		hash := fmt.Sprintf("%064x", i+1)
		project := fmt.Sprintf("large_%d", i)
		storageExec(t, s, "INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,'1.0.0','large','test','published','invalid','{}',zeroblob(?),zeroblob(?),0)", hash, project, 8<<20, 12<<20)
		storageExec(t, s, "INSERT INTO studio_active(project,hash) VALUES(?,?)", project, hash)
	}
	if _, err := s.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestStudioStartupSortProjection(t *testing.T) {
	path := startupBlobDatabase(t)
	s, trace := startupDatabase(t, path)
	if err := s.initStudio(); err == nil || !strings.Contains(err.Error(), "发布内容校验失败") {
		t.Fatalf("expected selected invalid source to fail validation: %v", err)
	}
	var ordered string
	for _, query := range trace.queries {
		if strings.Contains(query.SQL, "FROM studio_builds WHERE status='published'") {
			ordered = query.SQL
		}
	}
	if ordered == "" {
		t.Fatal("startup selection query was not executed")
	}
	rows, err := s.db.Query(ordered + " LIMIT 0")
	if err != nil {
		t.Fatal(err)
	}
	columns, err := rows.Columns()
	rows.Close()
	if err != nil || !reflect.DeepEqual(columns, []string{"hash"}) {
		t.Errorf("sort projection includes publication payloads: %v %v", columns, err)
	}
	var table int
	if err := s.db.QueryRow("SELECT rootpage FROM sqlite_schema WHERE name='studio_builds'").Scan(&table); err != nil {
		t.Fatal(err)
	}
	plan, err := s.db.Query("EXPLAIN " + ordered)
	if err != nil {
		t.Fatal(err)
	}
	defer plan.Close()
	cursors := map[int]bool{}
	for plan.Next() {
		var addr, p1, p2, p3, p5 int
		var op string
		var p4, description sql.NullString
		if err := plan.Scan(&addr, &op, &p1, &p2, &p3, &p4, &p5, &description); err != nil {
			t.Fatal(err)
		}
		if op == "OpenRead" && p2 == table && p3 == 0 {
			cursors[p1] = true
		}
		if op == "Column" && cursors[p1] && (p2 == 7 || p2 == 9 || p2 == 10) {
			t.Errorf("sort reads large publication column %d at instruction %d", p2, addr)
		}
	}
	if err := plan.Err(); err != nil {
		t.Fatal(err)
	}
}

func startupProgram(t *testing.T) []byte {
	t.Helper()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	main := filepath.Join(dir, "main.go")
	bridge := bytes.ReplaceAll(flowRead(t, "../../sdk/studio/build/bridge.go.in"), []byte("SOURCE_ID"), []byte("turnbased"))
	flowWrite(t, main, bridge)
	overlay := filepath.Join(dir, "overlay.json")
	flowWrite(t, overlay, flowJSON(t, map[string]any{"Replace": map[string]string{
		filepath.Join(root, "games/turnbased/server/module.go"):      filepath.Join(root, "sdk/studio/starters/turnbased/server/module.go.in"),
		filepath.Join(root, "sdk/studio/starters/turnbased/main.go"): main,
	}}))
	program := filepath.Join(dir, "rules.wasm")
	cmd := exec.CommandContext(t.Context(), "go", "build", "-overlay", overlay, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", program, "./sdk/studio/starters/turnbased")
	cmd.Dir = root
	cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build startup guest: %v %s", err, out)
	}
	return flowRead(t, program)
}

func startupRelease(t *testing.T, program []byte, id, version string) (*studio.Project, studio.Output) {
	t.Helper()
	m := studio.Spec{ID: id, Source: "turnbased", Title: id, Version: version, API: 1, Protocol: 1, License: "MITNC-1.0", Description: "startup", Guide: "startup", Players: []int{2}, Options: json.RawMessage("{}")}
	raw := flowZip(t, &studio.Project{Meta: m, Files: map[string][]byte{
		"LICENSE":                          flowRead(t, "../../LICENSE"),
		"games/turnbased/server/module.go": flowRead(t, "../../sdk/studio/starters/turnbased/server/module.go.in"),
		"games/turnbased/web/module.tsx":   []byte("export default {};"),
		"games/turnbased/web/catalog.tsx":  []byte("export default {};"),
	}})
	p, err := studio.ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	out := studio.Output{Digest: p.Digest, Toolchain: "sha256:" + strings.Repeat("a", 64), Program: program, Board: []byte("startup"), Style: []byte("body{}")}
	p.Files["startup-archive"] = raw
	return p, out
}

func startupSeed(t *testing.T, s *Server, p *studio.Project, out studio.Output) {
	t.Helper()
	raw := p.Files["startup-archive"]
	delete(p.Files, "startup-archive")
	proof := s.studioProof(p, out, 1, "test", true)
	storageExec(t, s, "INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,'published',?,?,?,?,0)", p.Digest, p.Meta.ID, p.Meta.Version, p.Meta.Title, "test", out.Identity(), proof, raw, flowJSON(t, out))
}

func TestStudioStartupSingleConnectionVersions(t *testing.T) {
	program := startupProgram(t)
	path := startupDatabasePath(t)
	s, _ := startupDatabase(t, path)
	active, a := startupRelease(t, program, "startup_demo", "1.0.0")
	newer, b := startupRelease(t, program, "startup_demo", "1.0.2")
	older, c := startupRelease(t, program, "startup_demo", "1.0.1")
	startupSeed(t, s, active, a)
	startupSeed(t, s, newer, b)
	startupSeed(t, s, older, c)
	storageExec(t, s, "INSERT INTO studio_active(project,hash) VALUES(?,?)", active.Meta.ID, active.Digest)
	storageExec(t, s, "INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,'9.9.9','unreferenced','test','published','','{}',x'00',x'00',0)", strings.Repeat("f", 64), active.Meta.ID)
	for i, hash := range []string{newer.Digest, newer.Digest, older.Digest} {
		storageExec(t, s, "INSERT INTO rooms(id,snapshot) VALUES(?,?)", fmt.Sprint(i), flowJSON(t, map[string]any{"module": map[string]any{"data": map[string]any{"digest": hash}}}))
	}
	loaded, trace := startupDatabase(t, path)
	done := make(chan error, 1)
	go func() { done <- loaded.initStudio() }()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	running := true
	for running {
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
			running = false
		case <-ticker.C:
			if loaded.db.Stats().WaitCount != 0 {
				loaded.db.SetMaxOpenConns(2)
				<-done
				t.Fatal("startup waited for its single connection")
			}
		}
	}
	slot := loaded.workshop.slots[active.Meta.Kind()]
	if slot == nil || slot.Current().Code != active.Digest || slot.Version(newer.Digest) == nil || slot.Version(older.Digest) == nil || slot.Version(strings.Repeat("f", 64)) != nil {
		t.Fatal("active rollback or pinned versions changed")
	}
	var order []string
	for _, query := range trace.queries {
		if strings.Contains(query.SQL, "FROM studio_builds WHERE hash=") {
			order = append(order, query.Args[0].Value.(string))
		}
	}
	if !reflect.DeepEqual(order, []string{newer.Digest, older.Digest, active.Digest}) {
		t.Fatalf("publication read order changed: %v", order)
	}
	for _, hash := range []string{newer.Digest, older.Digest} {
		rt := slot.Version(hash)
		c := gameapi.Context{Players: 2, Now: time.Unix(1, 0)}
		state, err := rt.Module.Start(c, json.RawMessage("{}"))
		if err != nil {
			t.Fatal(err)
		}
		state.Data = flowJSON(t, map[string]any{"digest": hash, "state": state.Data})
		if _, err := slot.Module().View(state, 0); err != nil {
			t.Fatalf("old room lost its pinned version: %v", err)
		}
	}
}

func TestStudioStartupRejectsCorruptPublication(t *testing.T) {
	program := startupProgram(t)
	for _, column := range []string{"source", "compiled", "identity", "report"} {
		t.Run(column, func(t *testing.T) {
			path := startupDatabasePath(t)
			s, _ := startupDatabase(t, path)
			p, out := startupRelease(t, program, "startup_demo", "1.0.0")
			startupSeed(t, s, p, out)
			storageExec(t, s, "INSERT INTO studio_active(project,hash) VALUES(?,?)", p.Meta.ID, p.Digest)
			storageExec(t, s, "UPDATE studio_builds SET "+column+"=?", []byte("invalid"))
			loaded, _ := startupDatabase(t, path)
			if err := loaded.initStudio(); err == nil {
				t.Fatal("selected corrupt publication was skipped")
			}
		})
	}
}

func TestStudioStartupFileLimit(t *testing.T) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" {
		t.Skip("requires POSIX file limits")
	}
	path := startupBlobDatabase(t)
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"legacy", "startup"} {
		t.Run(mode, func(t *testing.T) {
			tmp := t.TempDir()
			program := "import os,resource,signal,sys; signal.signal(signal.SIGXFSZ,signal.SIG_IGN); resource.setrlimit(resource.RLIMIT_FSIZE,(33554432,33554432)); os.execv(sys.argv[1],sys.argv[1:])"
			cmd := exec.CommandContext(t.Context(), "python3", "-B", "-c", program, executable, "-test.run=^TestStudioStartupFileLimitChild$", "-test.timeout=30s")
			cmd.Env = append(os.Environ(), "STUDIO_STARTUP_CAP_MODE="+mode, "STUDIO_STARTUP_CAP_DB="+path, "SQLITE_TMPDIR="+tmp, "TMPDIR="+tmp, "TMP="+tmp, "TEMP="+tmp)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("32 MiB temporary-file profile %s: %v %s", mode, err, out)
			}
		})
	}
}

func TestStudioStartupFileLimitChild(t *testing.T) {
	mode := os.Getenv("STUDIO_STARTUP_CAP_MODE")
	if mode == "" {
		return
	}
	s, _ := startupDatabase(t, os.Getenv("STUDIO_STARTUP_CAP_DB"))
	storageExec(t, s, "PRAGMA temp_store=FILE")
	storageExec(t, s, "PRAGMA cache_size=-64")
	if mode == "startup" {
		if err := s.initStudio(); err == nil || !strings.Contains(err.Error(), "发布内容校验失败") {
			t.Fatalf("hash-only startup did not reach source validation: %v", err)
		}
		return
	}
	rows, err := s.db.Query("SELECT hash,source,compiled FROM studio_builds ORDER BY hash IN (SELECT hash FROM studio_active),rowid")
	if err == nil {
		for rows.Next() {
			var hash string
			var source, compiled []byte
			if err = rows.Scan(&hash, &source, &compiled); err != nil {
				break
			}
		}
		if err == nil {
			err = rows.Err()
		}
		rows.Close()
	}
	if err == nil {
		t.Fatal("large BLOB sort unexpectedly fit the 32 MiB file limit")
	}
}
