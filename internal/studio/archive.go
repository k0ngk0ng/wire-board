package studio

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

const MaxArchive = 24 << 20
const MaxOutput = 48 << 20
const Format = "joyverse-go-react-1"
const LocalArtworkLicense = "LicenseRef-Local-Only"
const ProvidedArtworkLicense = "LicenseRef-User-Provided"

type Artwork struct {
	Digest  string `json:"sha256"`
	Bytes   int    `json:"bytes"`
	License string `json:"license"`
	Source  string `json:"source,omitempty"`
	Notice  string `json:"notice,omitempty"`
}

func (a Artwork) validLicense(local bool) bool {
	switch a.License {
	case "MITNC-1.0":
		return true
	case LocalArtworkLicense:
		return local
	case ProvidedArtworkLicense:
		return strings.TrimSpace(a.Source) != "" && strings.TrimSpace(a.Notice) != "" && utf8.RuneCountInString(a.Source) <= 512 && utf8.RuneCountInString(a.Notice) <= 1500
	}
	return false
}

type Spec struct {
	Fluency     *FluencyScenario   `json:"fluency,omitempty"`
	Prediction  bool               `json:"prediction,omitempty"`
	SourceOnly  bool               `json:"sourceOnly,omitempty"`
	Brief       string             `json:"brief,omitempty"`
	Cover       string             `json:"cover,omitempty"`
	Artwork     map[string]Artwork `json:"artwork,omitempty"`
	ID          string             `json:"id"`
	Source      string             `json:"source"`
	Title       string             `json:"title"`
	Version     string             `json:"version"`
	API         int                `json:"api"`
	Protocol    int                `json:"protocol"`
	License     string             `json:"license"`
	Description string             `json:"description"`
	Guide       string             `json:"guide"`
	Players     []int              `json:"players"`
	Options     json.RawMessage    `json:"options"`
}
type Template struct {
	Spec
	Limitation string `json:"limitation"`
	Digest     string `json:"digest"`
	Assets     int    `json:"assets"`
	Files      int    `json:"files"`
	Bytes      int    `json:"bytes"`
}
type Project struct {
	Meta    Spec
	Digest  string
	Files   map[string][]byte
	Archive []byte `json:"-"`
}

func (m Spec) Kind() string { return "ugc_" + m.ID }
func (m Spec) CheckDistribution() error {
	for _, art := range m.Artwork {
		if art.License == LocalArtworkLicense {
			return fmt.Errorf("bundle.license 工程包含仅限本机使用的素材，不能上传或送审")
		}
		if !art.validLicense(false) {
			return fmt.Errorf("bundle.license 请登记素材来源与原权利声明")
		}
	}
	return nil
}
func Digest(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

var idPattern = regexp.MustCompile(`^[a-z][a-z0-9_]{1,30}$`)
var hashPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)
var versionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)
var filePattern = regexp.MustCompile(`^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$`)
var devicePattern = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)`)
var secretPattern = regexp.MustCompile(`(?i)(-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:^|/)(?:secrets?|credentials|node_modules|vendor)(?:/|$)|^//go:(?:linkname|generate))`)
var editSuffix = regexp.MustCompile(`(\.(c|h|cpp|csv)|/(LICENSE|NOTICE)\.(upstream|SDLPAL))$`)
var suffixPattern = regexp.MustCompile(`\.(?:go|ts|tsx|js|mjs|md|py|css|txt|json|geojson|png|webp|jpe?g|wav|flac|ogg|mp3|svg|gz)$`)

func ValidDigest(v string) bool { return hashPattern.MatchString(v) }
func Newer(old, next string) bool {
	if !versionPattern.MatchString(next) || !versionPattern.MatchString(old) {
		return false
	}
	a, b := strings.Split(old, "."), strings.Split(next, ".")
	for i := range a {
		if a[i] != b[i] {
			x, _ := strconv.Atoi(a[i])
			y, _ := strconv.Atoi(b[i])
			return y > x
		}
	}
	return false
}
func strict(raw []byte, dst any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	var scan func(int) error
	scan = func(depth int) error {
		if depth > 32 {
			return fmt.Errorf("层级过深")
		}
		t, e := dec.Token()
		if e != nil {
			return e
		}
		if t != json.Delim('{') && t != json.Delim('[') {
			return nil
		}
		keys := map[string]bool{}
		for dec.More() {
			if t == json.Delim('{') {
				k, e := dec.Token()
				if e != nil {
					return e
				}
				name := strings.ToLower(k.(string))
				if keys[name] {
					return fmt.Errorf("重复字段 %s", name)
				}
				keys[name] = true
			}
			if e = scan(depth + 1); e != nil {
				return e
			}
		}
		_, e = dec.Token()
		return e
	}
	if !utf8.Valid(raw) || !json.Valid(raw) {
		return fmt.Errorf("JSON 无效")
	}
	if e := scan(0); e != nil {
		return e
	}
	dec = json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}
func Starter(id string) bool { return id == "blank" || id == "turnbased" || id == "realtime" }
func Guidance(source, name string) bool {
	return name == "SKILL.md" && idPattern.MatchString(source) || Starter(source) && (name == "AGENTS.md" || name == "CLAUDE.md" || name == "rules/"+source+".md")
}
func CheckSpec(m Spec) error {
	if !validSpec(m) {
		return fmt.Errorf("请检查作品 ID、三段版本号、递增人数、封面和必填内容")
	}
	return nil
}
func validSpec(m Spec) bool {
	if m.Fluency != nil && m.Fluency.Validate(m) != nil {
		return false
	}
	if m.Prediction && (m.Source != "realtime" || m.SourceOnly) {
		return false
	}
	if utf8.RuneCountInString(m.Brief) > 4000 {
		return false
	}
	if m.Cover != "" {
		if _, ok := m.Artwork[m.Cover]; !ok {
			return false
		}
	}
	if !idPattern.MatchString(m.ID) || !idPattern.MatchString(m.Source) || !versionPattern.MatchString(m.Version) || m.API != 1 || m.Protocol != 1 || m.License != "MITNC-1.0" || len(m.Players) == 0 || len(m.Options) == 0 || m.Options[0] != '{' || len(m.Options) > 8192 {
		return false
	}
	for text, limit := range map[string]int{m.Title: 32, m.Description: 220, m.Guide: 1500} {
		if strings.TrimSpace(text) == "" || utf8.RuneCountInString(text) > limit {
			return false
		}
	}
	if utf8.RuneCountInString(m.Title) > 32 || utf8.RuneCountInString(m.Description) > 220 {
		return false
	}
	prev := 0
	for _, n := range m.Players {
		if n <= prev || n > 10 || n > 8 && !m.SourceOnly {
			return false
		}
		prev = n
	}
	return true
}
func readSource(name string, raw []byte, id string) error {
	if !utf8.Valid(raw) || bytes.Contains(raw, []byte{0}) || bytes.Contains(raw, []byte("PRIVATE KEY-----")) {
		return fmt.Errorf("project.layout %s 不是有效文本或包含受限信息", name)
	}
	if !strings.HasSuffix(name, ".go") {
		return nil
	}
	f, err := parser.ParseFile(token.NewFileSet(), name, raw, parser.ParseComments)
	if err != nil {
		return fmt.Errorf("project.lint %w", err)
	}
	for _, c := range f.Comments {
		for _, line := range c.List {
			if secretPattern.MatchString(line.Text) {
				return fmt.Errorf("project.lint %s 不支持编译器指令", name)
			}
		}
	}
	if !strings.Contains(name, "/server/") && !strings.Contains(name, "/engine/") && !strings.Contains(name, "/maps/") {
		return nil
	}
	runtimeName := ""
	for _, im := range f.Imports {
		key, e := strconv.Unquote(im.Path.Value)
		if key == "runtime" {
			runtimeName = "runtime"
			if im.Name != nil {
				runtimeName = im.Name.Name
			}
			if runtimeName == "." || runtimeName == "_" {
				return fmt.Errorf("project.dependencies %s 只能通过命名导入读取 runtime.GOOS", name)
			}
		}
		if key == "github.com/k0ngk0ng/wire-board/internal/gameapi" || strings.HasPrefix(key, "github.com/k0ngk0ng/wire-board/games/"+id+"/") || key == "github.com/corentings/chess/v2" || strings.HasPrefix(key, "golang.org/x/text/") {
			continue
		}
		top, _, _ := strings.Cut(key, "/")
		if e != nil || strings.ContainsAny(key, ".\\:") || strings.Contains(key, "//") || top == "net" || top == "syscall" || top == "plugin" || top == "unsafe" || top == "os" && (key != "os" || !strings.HasSuffix(name, "_test.go")) || top == "runtime" && key != "runtime" || top == "C" {
			return fmt.Errorf("project.dependencies %s 未授权导入 %s", name, key)
		}
	}
	if runtimeName != "" {
		invalid := false
		ast.Inspect(f, func(node ast.Node) bool {
			selector, ok := node.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			owner, ok := selector.X.(*ast.Ident)
			if ok && owner.Name == runtimeName && selector.Sel.Name != "GOOS" {
				invalid = true
			}
			return true
		})
		if invalid {
			return fmt.Errorf("project.dependencies %s 只允许读取 runtime.GOOS", name)
		}
	}
	return nil
}
func ReadProject(raw []byte) (*Project, error)   { return readArchive(raw, false) }
func ReadWorkspace(raw []byte) (*Project, error) { return readArchive(raw, true) }
func readArchive(raw []byte, editing bool) (*Project, error) {
	if len(raw) == 0 || len(raw) > MaxArchive {
		return nil, fmt.Errorf("bundle.contents ZIP 大小超限")
	}
	z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if e != nil || len(z.File) > 1200 {
		return nil, fmt.Errorf("bundle.contents ZIP 目录无效")
	}
	files := map[string][]byte{}
	seen := map[string]bool{}
	total := 0
	for _, entry := range z.File {
		name := entry.Name
		if entry.FileInfo().IsDir() {
			name = strings.TrimSuffix(name, "/")
		}
		for _, part := range strings.Split(name, "/") {
			if !filePattern.MatchString(part) || strings.HasSuffix(part, ".") || devicePattern.MatchString(part) {
				return nil, fmt.Errorf("project.layout 路径不合法 %q", name)
			}
		}
		lower := strings.ToLower(name)
		if seen[lower] || len(name) > 224 || secretPattern.MatchString(name) {
			return nil, fmt.Errorf("project.layout 重复或受限的路径 %q", name)
		}
		seen[lower] = true
		if entry.FileInfo().IsDir() {
			continue
		}
		if !entry.Mode().IsRegular() || entry.UncompressedSize64 > 8<<20 || name != "LICENSE" && !suffixPattern.MatchString(name) && !(editing && editSuffix.MatchString(name)) {
			return nil, fmt.Errorf("bundle.contents 文件类型或大小不合法 %s", name)
		}
		limit := 8 << 20
		switch path.Ext(name) {
		case ".go", ".ts", ".tsx", ".mjs", ".js", ".css":
			limit = 1 << 20
		}
		if int(entry.UncompressedSize64) > limit || total+int(entry.UncompressedSize64) > 48<<20 {
			return nil, fmt.Errorf("bundle.contents 超出文件限制 %s", name)
		}
		input, err := entry.Open()
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(io.LimitReader(input, int64(limit+1)))
		input.Close()
		if err != nil || len(data) != int(entry.UncompressedSize64) {
			return nil, fmt.Errorf("bundle.integrity %s 校验失败", name)
		}
		total += len(data)
		files[name] = data
	}
	var spec Spec
	if len(files["studio.json"]) > 32768 || strict(files["studio.json"], &spec) != nil || !validSpec(spec) {
		return nil, fmt.Errorf("project.api studio.json 请检查标识、版本、许可、人数和接口声明")
	}
	if !editing {
		if err := spec.CheckDistribution(); err != nil {
			return nil, err
		}
	}
	root := "games/" + spec.Source + "/"
	required := []string{"LICENSE", root + "web/catalog.tsx", root + "web/module.tsx"}
	if spec.SourceOnly {
		if !editing {
			return nil, fmt.Errorf("project.scope 此工程只有源码，不能作为运行包提交")
		}
		required = append(required, root+"assets/studio-assets.json")
	} else {
		required = append(required, root+"server/module.go")
	}
	for _, name := range required {
		if len(files[name]) == 0 {
			return nil, fmt.Errorf("bundle.contents 缺少 %s", name)
		}
	}
	for name, data := range files {
		if !Guidance(spec.Source, name) && !strings.HasPrefix(name, root) && !strings.HasPrefix(name, "internal/gameapi/") && name != "web/src/game-api/module.ts" && name != "studio.json" && name != "LICENSE" && name != "docs/THIRD_PARTY.md" && name != "rules/"+spec.Source+".md" {
			return nil, fmt.Errorf("project.layout 非本工程文件 %s", name)
		}
		if editSuffix.MatchString(name) && !spec.SourceOnly {
			return nil, fmt.Errorf("project.scope 仅源码工程支持 %s", name)
		}
		if name == "studio.json" || name == "LICENSE" || name == "docs/THIRD_PARTY.md" {
			continue
		}
		switch path.Ext(name) {
		case ".go", ".tsx", ".ts", ".mjs", ".js", ".css", ".md", ".py", ".json", ".txt", ".c", ".cpp", ".h", ".csv", ".upstream", ".SDLPAL":
			if spec.SourceOnly {
				if !utf8.Valid(data) || bytes.Contains(data, []byte{0}) || bytes.Contains(data, []byte("PRIVATE KEY-----")) {
					return nil, fmt.Errorf("project.layout %s 文本无效", name)
				}
				continue
			}
			if e := readSource(name, data, spec.Source); e != nil {
				return nil, e
			}
		}
	}
	return &Project{Meta: spec, Digest: Digest(raw), Files: files, Archive: raw}, nil
}
