package studio

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"os"
	"strings"
	"testing"
)

func fixture(t *testing.T, patch map[string]string, extra ...string) []byte {
	t.Helper()
	body := map[string]string{"studio.json": `{"id":"demo","source":"demo","title":"开发样例","version":"1.0.0","api":1,"protocol":1,"license":"MITNC-1.0","description":"测试规则","players":[2],"options":{},"guide":"轮流放棋，先连三颗获胜"}`, "LICENSE": "license", "games/demo/server/module.go": "package demo", "games/demo/web/catalog.tsx": "export default {}", "games/demo/web/module.tsx": "export default {}"}
	for name, v := range patch {
		body[name] = v
	}
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	add := func(name, v string) {
		h := &zip.FileHeader{Name: name}
		if name == "games/demo/link" {
			h.SetMode(os.ModeSymlink | 0777)
		}
		f, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		f.Write([]byte(v))
	}
	for name, v := range body {
		add(name, v)
	}
	for _, name := range extra {
		add(name, "x")
	}
	w.Close()
	return b.Bytes()
}
func TestReadProject(t *testing.T) {
	data := fixture(t, nil)
	p, err := ReadProject(data)
	if err != nil || p.Meta.ID != "demo" || p.Meta.Kind() != "ugc_demo" || p.Digest != Digest(data) {
		t.Fatal(p, err)
	}
	if !bytes.Equal(p.Archive, data) || Digest(p.Archive) != p.Digest {
		t.Fatal("original archive bytes lost before isolated browser verification")
	}
	for _, name := range []string{"../x", "games/demo/../x", "C:/tmp", "games/demo/TEST.txt", "games/demo/link", "games/demo/server/module.go", "games/demo/.env", "games/demo/loader.exe", "games/demo/CON.txt", "games/demo/settings.json.", "games/alien/web/secret.ts", "games/demo/web/a\\b.js", "games/demo/server/../../s.go", "games/demo/web/module.TSX", "games/demo/assets/public/x.html", "games/demo/private.pem"} {
		if _, err := ReadProject(fixture(t, map[string]string{"games/demo/test.txt": "x"}, name)); err == nil {
			t.Errorf("accepted %q", name)
		}
	}
	invalid := []string{`{}`, `{"id":"fake","id":"demo"}`, `{"version":"01.0.1"}`, `{"api":9}`, `{"protocol":2}`, `{"players":[0]}`, `{"source":"../evil"}`, `{"license":""}`, `{"extra":1}`}
	for index, raw := range invalid {
		meta, _ := json.Marshal(p.Meta)
		if index > 1 {
			var v, patch map[string]any
			json.Unmarshal(meta, &v)
			json.Unmarshal([]byte(raw), &patch)
			for k, s := range patch {
				v[k] = s
			}
			b, _ := json.Marshal(v)
			raw = string(b)
		}
		if _, err := ReadProject(fixture(t, map[string]string{"studio.json": raw})); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
	if _, err := ReadProject(fixture(t, map[string]string{"games/demo/server/module.go": strings.Repeat("x", 2<<20)})); err == nil {
		t.Fatal("large source accepted")
	}
}
func TestVersionGate(t *testing.T) {
	for _, c := range []struct {
		a, b string
		ok   bool
	}{{"1.0.0", "1.0.0", false}, {"1.1.0", "1.0.2", false}, {"1.9.1", "1.10.0", true}, {"0.2.4", "1.0.0", true}, {"1.0.0", "1.02.0", false}} {
		if Newer(c.a, c.b) != c.ok {
			t.Fatal(c)
		}
	}
}

func TestCompilerBoundaries(t *testing.T) {
	for _, tag := range []string{"local:v1", "", "sha256:00", "sha256:" + strings.Repeat("x", 64)} {
		if PinnedImage(tag) {
			t.Error(tag)
		}
	}
	if !PinnedImage("sha256:" + strings.Repeat("c", 64)) {
		t.Fatal("digest not accepted")
	}
	buf := &limitedBuffer{max: 4}
	if _, err := io.Copy(buf, io.LimitReader(strings.NewReader("unexpected output"), 12)); err == nil || buf.Len() > 4 {
		t.Fatal("unbounded output")
	}
	for _, bad := range []string{"package demo\nimport \"os\"", "package demo\nimport \"net/http\"", "package demo\nfunc run(){}\n//go:linkname hidden main.run\nfunc hidden()"} {
		if _, err := ReadProject(fixture(t, map[string]string{"games/demo/server/module.go": bad})); err == nil {
			t.Errorf("unexpected code accepted %s", bad)
		}
	}
}

func TestProjectChanges(t *testing.T) {
	original, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"web/Cover.tsx", "assets/art.ts", "tests/legacy.mjs", "server/module_test.go"} {
		original.Files["games/demo/"+f] = []byte("registered")
	}
	for _, f := range []string{"web/Cover.tsx", "assets/art.ts", "tests/legacy.mjs", "server/module_test.go", "assets/public/sample.webp", "helpers/disallowed.go"} {
		changed := &Project{Meta: original.Meta, Files: map[string][]byte{}}
		for key, b := range original.Files {
			changed.Files[key] = b
		}
		changed.Files["games/demo/"+f] = []byte("unexpected")
		if err := compareProject(original, changed); err == nil {
			t.Errorf("unexpected edit %s", f)
		}
	}
}

func TestAuthorImage(t *testing.T) {
	source, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	name := "games/demo/assets/public/demo/studio/mark.png"
	var data bytes.Buffer
	if err = png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	p, err := ReadProject(fixture(t, map[string]string{name: data.String()}))
	if err != nil {
		t.Fatal(err)
	}
	if compareProject(source, p) == nil {
		t.Fatal("missing permission")
	}
	entry := Artwork{Digest: Digest(data.Bytes()), Bytes: data.Len(), License: "MITNC-1.0"}
	p.Meta.Artwork = map[string]Artwork{name: entry}
	if err = compareProject(source, p); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []Artwork{{Digest: entry.Digest, Bytes: entry.Bytes}, {License: entry.License, Bytes: entry.Bytes, Digest: strings.Repeat("a", 64)}, {License: entry.License, Bytes: 1, Digest: entry.Digest}} {
		p.Meta.Artwork[name] = bad
		if compareProject(source, p) == nil {
			t.Fatal("invalid permission or digest")
		}
	}
	p.Files[name] = []byte("broken")
	p.Meta.Artwork[name] = Artwork{Digest: Digest(p.Files[name]), Bytes: len(p.Files[name]), License: entry.License}
	if compareProject(source, p) == nil {
		t.Fatal("wrong media format")
	}
}
