package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

var studioVersion, assetOrigin, updatePublic, packagePublic, updateTrial string

type updateEnvelope struct {
	Payload   string `json:"payload"`
	Signature string `json:"signature"`
}
type releaseInfo struct {
	Product              string `json:"product"`
	Platform             string `json:"platform"`
	Channel              string `json:"channel"`
	Version              string `json:"version"`
	SHA256               string `json:"sha256"`
	Bytes                int64  `json:"bytes"`
	PackageSignature     string `json:"package_signature"`
	ApplicationSignature string `json:"application_signature"`
}
type releaseFeed struct {
	site, assets, platform, version, cache string
	verification, packages                 ed25519.PublicKey
}

var badUpdate = errors.New("工作室更新校验失败，已保留当前版本")
var diskError = errors.New("无法写入工作室更新，请检查存储空间和目录权限")
var networkError = errors.New("暂时无法连接更新服务，请稍后重试")
var versionFormat = regexp.MustCompile(`^(0|[1-9][0-9]{0,7})[.](0|[1-9][0-9]{0,7})[.](0|[1-9][0-9]{0,7})$`)

func versionOrder(a, b string) int {
	left, right := strings.Split(a, "."), strings.Split(b, ".")
	for i := range left {
		x, _ := strconv.Atoi(left[i])
		y, _ := strconv.Atoi(right[i])
		if x != y {
			return x - y
		}
	}
	return 0
}
func studioPublicKey(text string) ed25519.PublicKey {
	raw, err := base64.StdEncoding.DecodeString(text)
	if err != nil {
		return nil
	}
	key, err := x509.ParsePKIXPublicKey(raw)
	if err != nil {
		return nil
	}
	value, _ := key.(ed25519.PublicKey)
	return value
}
func verifyUpdate(key ed25519.PublicKey, data []byte, sig string) bool {
	signature, err := base64.StdEncoding.Strict().DecodeString(sig)
	return err == nil && len(key) == ed25519.PublicKeySize && ed25519.Verify(key, data, signature)
}
func installedFeed() (releaseFeed, error) {
	f := releaseFeed{version: studioVersion, site: platformOrigin, assets: assetOrigin, verification: studioPublicKey(updatePublic), packages: studioPublicKey(packagePublic)}
	switch runtime.GOOS + "/" + runtime.GOARCH {
	case "darwin/arm64":
		f.platform = "macos-aarch64"
	case "windows/amd64":
		f.platform = "windows-x86_64"
	default:
		return f, badUpdate
	}
	if !versionFormat.MatchString(f.version) || len(f.verification) != 32 || len(f.packages) != 32 || bytes.Equal(f.verification, f.packages) {
		return f, badUpdate
	}
	for _, origin := range []string{f.site, f.assets} {
		u, e := url.Parse(origin)
		if e != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || u.Scheme != "https" && !(updateTrial == "yes" && u.Scheme == "http" && u.Hostname() == "127.0.0.1" && u.Port() != "") {
			return f, badUpdate
		}
	}
	area, err := os.UserConfigDir()
	if runtime.GOOS == "windows" {
		area, err = os.UserCacheDir()
	}
	if updateTrial == "yes" {
		area = os.Getenv("STUDIO_CHECK_DIR")
	}
	if err != nil || !filepath.IsAbs(area) {
		return f, diskError
	}
	f.cache = filepath.Join(area, "JoyverseStudio", "Updates", "stable", f.platform)
	return f, nil
}
func (f releaseFeed) decode(raw []byte) (releaseInfo, error) {
	var env updateEnvelope
	var m releaseInfo
	if len(raw) > 16384 || json.Unmarshal(raw, &env) != nil {
		return m, badUpdate
	}
	body, err := base64.StdEncoding.Strict().DecodeString(env.Payload)
	if err != nil || !verifyUpdate(f.verification, body, env.Signature) || json.Unmarshal(body, &m) != nil {
		return m, badUpdate
	}
	if m.Product != "studio" || m.Channel != "stable" || m.Platform != f.platform || !versionFormat.MatchString(m.Version) || m.Bytes <= 0 || m.Bytes > 512<<20 || !studio.ValidDigest(m.SHA256) || len(m.PackageSignature) != 88 || len(m.ApplicationSignature) != 88 {
		return m, badUpdate
	}
	return m, nil
}
func regular(path string, size int64) ([]byte, error) {
	stat, err := os.Lstat(path)
	if err != nil || !stat.Mode().IsRegular() || stat.Size() > size {
		return nil, badUpdate
	}
	raw, err := os.ReadFile(path)
	if err != nil || int64(len(raw)) > size {
		return nil, badUpdate
	}
	return raw, nil
}
func (f releaseFeed) read(name string) (releaseInfo, []byte) {
	raw, err := regular(filepath.Join(f.cache, name+".json"), 16384)
	if err == nil {
		if m, e := f.decode(raw); e == nil {
			return m, raw
		}
	}
	return releaseInfo{}, nil
}
func (f releaseFeed) write(name string, raw []byte) error {
	part, err := os.CreateTemp(f.cache, ".updating-")
	if err != nil {
		return diskError
	}
	defer os.Remove(part.Name())
	_, err = part.Write(raw)
	if err == nil {
		err = part.Sync()
	}
	if part.Close() != nil || err != nil || os.Rename(part.Name(), filepath.Join(f.cache, name)) != nil {
		return diskError
	}
	return nil
}
func (f releaseFeed) get(endpoint string, limit int64, progress func(int, string)) ([]byte, error) {
	client := http.Client{Timeout: 4 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if limit == 16384 {
		client.Timeout = 12 * time.Second
	}
	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, badUpdate
	}
	req.Header.Set("Accept-Encoding", "identity")
	if limit == 16384 {
		req.Header.Set("Cache-Control", "no-cache")
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, networkError
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.ContentLength > limit {
		return nil, networkError
	}
	var buf bytes.Buffer
	if res.ContentLength > 0 {
		buf.Grow(int(res.ContentLength))
	}
	reader := io.LimitReader(res.Body, limit+1)
	block := make([]byte, 128<<10)
	sent := -1
	for {
		n, e := reader.Read(block)
		if n > 0 {
			buf.Write(block[:n])
			if int64(buf.Len()) > limit {
				return nil, badUpdate
			}
			pct := int(int64(buf.Len()) * 92 / limit)
			if progress != nil && pct != sent {
				progress(pct, "正在下载工作室")
				sent = pct
			}
		}
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, networkError
		}
	}
	return buf.Bytes(), nil
}
func (f releaseFeed) valid(m releaseInfo, raw []byte) bool {
	return int64(len(raw)) == m.Bytes && studio.Digest(raw) == m.SHA256 && verifyUpdate(f.packages, raw, m.PackageSignature)
}
func (f releaseFeed) check(progress func(int, string)) (response, error) {
	if err := os.MkdirAll(f.cache, 0700); err != nil {
		return nil, diskError
	}
	if progress != nil {
		progress(0, "正在检查更新")
	}
	raw, err := f.get(f.site+"/studio/stable/"+f.platform+"/latest.json", 16384, nil)
	if err != nil {
		return nil, err
	}
	m, err := f.decode(raw)
	if err != nil {
		return nil, err
	}
	order := versionOrder(m.Version, f.version)
	if order < 0 {
		return nil, badUpdate
	}
	if order == 0 {
		return response{"state": "current", "version": f.version}, nil
	}
	for _, slot := range []string{"installed", "ready"} {
		if prior, data := f.read(slot); data != nil && (versionOrder(prior.Version, m.Version) > 0 || prior.Version == m.Version && prior.SHA256 != m.SHA256) {
			return nil, badUpdate
		}
	}
	zipName := m.SHA256 + ".zip"
	body, err := regular(filepath.Join(f.cache, zipName), m.Bytes)
	needsDownload := err != nil || !f.valid(m, body)
	if needsDownload {
		body, err = f.get(f.assets+"/bga/_common/"+zipName, m.Bytes, progress)
		if err != nil {
			return nil, err
		}
		if !f.valid(m, body) {
			return nil, badUpdate
		}
	}
	if progress != nil {
		progress(95, "正在核对签名与应用文件")
	}
	if _, err = f.prepare(m, body); err != nil {
		return nil, err
	}
	if needsDownload {
		if err = f.write(zipName, body); err != nil {
			return nil, err
		}
	}
	if err = f.write("ready.json", raw); err != nil {
		return nil, err
	}
	if progress != nil {
		progress(100, "下次启动时自动更新")
	}
	return response{"state": "ready", "version": f.version, "target": m.Version}, nil
}
func (f releaseFeed) activate(run func(string, releaseInfo) error) bool {
	active, before := f.read("installed")
	for _, slot := range []string{"ready", "installed", "previous"} {
		m, raw := f.read(slot)
		if raw == nil || versionOrder(m.Version, f.version) <= 0 {
			continue
		}
		if slot == "ready" && before != nil && versionOrder(m.Version, active.Version) <= 0 {
			continue
		}
		body, err := regular(filepath.Join(f.cache, m.SHA256+".zip"), m.Bytes)
		if err == nil && f.valid(m, body) {
			path, err := f.prepare(m, body)
			if err == nil && run(path, m) == nil {
				if slot == "ready" && before != nil {
					f.write("previous.json", before)
				}
				if slot != "installed" && f.write("installed.json", raw) == nil {
					os.Remove(filepath.Join(f.cache, slot+".json"))
				}
				f.trim()
				return true
			}
		}
		if slot == "ready" {
			os.Remove(filepath.Join(f.cache, "ready.json"))
		}
	}
	return false
}
func (f releaseFeed) trim() {
	keep := []string{}
	for _, slot := range []string{"ready", "installed", "previous"} {
		if m, data := f.read(slot); data != nil {
			keep = append(keep, m.SHA256)
		}
	}
	entries, _ := os.ReadDir(f.cache)
	for _, entry := range entries {
		digest := strings.TrimSuffix(entry.Name(), ".zip")
		if !studio.ValidDigest(digest) || slices.Contains(keep, digest) {
			continue
		}
		name := filepath.Join(f.cache, entry.Name())
		if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) > 24*time.Hour {
			if entry.IsDir() {
				os.RemoveAll(name)
			} else {
				os.Remove(name)
			}
		}
	}
}
