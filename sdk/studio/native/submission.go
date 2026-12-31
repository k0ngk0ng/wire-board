package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

var platformOrigin string

type platformSession struct {
	approvedProject  string
	pipeline         bool
	client           *http.Client
	user             string
	digest, identity string
}

type receipt struct {
	Status, Digest, Identity string
	Report                   struct {
		Host, SHA256, Identity, Signature string
		Submitted                         bool
		Checks                            []string
	}
}

func (s *platformSession) resetProof() {
	s.digest, s.identity = "", ""
}

func (s *platformSession) disconnect() {
	if s.client != nil {
		s.client.CloseIdleConnections()
	}
	*s = platformSession{}
}

func (s *platformSession) request(path string, data []byte, result any) error {
	endpoint, err := url.Parse(platformOrigin)
	if err != nil || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.Path != "" || endpoint.RawQuery != "" || endpoint.Fragment != "" || (endpoint.Scheme != "https" && !(endpoint.Scheme == "http" && endpoint.Hostname() == "127.0.0.1" && endpoint.Port() != "")) {
		return errors.New("未配置平台地址。仍可在本机开发和导出")
	}
	if s.client == nil {
		jar, err := cookiejar.New(nil)
		if err != nil {
			return errors.New("无法创建登录会话")
		}
		s.client = &http.Client{Jar: jar, Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	method := "GET"
	if data != nil {
		method = "POST"
	}
	req, err := http.NewRequest(method, platformOrigin+"/api/"+path, bytes.NewReader(data))
	if err != nil {
		return errors.New("平台地址无效")
	}
	req.Header.Set("Origin", platformOrigin)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Cache-Control", "no-store")
	client := *s.client
	if strings.HasPrefix(path, "studio/") && data != nil {
		client.Timeout = 5 * time.Minute
		req.Header.Set("Content-Type", "application/zip")
	} else if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := client.Do(req)
	if err != nil {
		return errors.New("无法连接平台，请检查网络并刷新审核记录")
	}
	defer res.Body.Close()
	if res.StatusCode == 401 {
		s.disconnect()
		if path == "login" {
			return errors.New("账号或密码不正确")
		}
		return errors.New("登录已过期，请刷新后重新登录")
	}
	const limit = 4 << 20
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(raw) > limit {
		return errors.New("平台响应异常，请刷新审核记录")
	}
	if res.StatusCode != 200 && !(res.StatusCode == 202 && strings.HasPrefix(path, "studio/queue/")) {
		var failure struct{ Error string }
		if res.StatusCode >= 400 && json.Unmarshal(raw, &failure) == nil && failure.Error != "" && len(failure.Error) <= 8192 {
			return errors.New(failure.Error)
		}
		return fmt.Errorf("平台请求失败（%d），请稍后刷新", res.StatusCode)
	}
	if json.Unmarshal(raw, result) != nil {
		return errors.New("平台返回了无效的审核信息，请刷新")
	}
	return nil
}

func (e *engine) account(q request) (response, error) {
	s := &e.platform
	if q.Op == "logout" {
		defer s.disconnect()
		if s.user != "" {
			if err := s.request("logout", []byte("{}"), &struct{}{}); err != nil {
				return response{"warning": "已退出本机会话，未能确认服务器退出"}, nil
			}
		}
		return response{}, nil
	}
	if s.user != "" {
		return nil, errors.New("请先退出当前账号")
	}
	s.disconnect()
	name := strings.TrimSpace(q.Name)
	if name == "" || q.Password == "" {
		return nil, errors.New("请填写乐境账号和密码")
	}
	payload, err := json.Marshal(map[string]string{"name": name, "password": q.Password})
	if err != nil {
		return nil, errors.New("无法读取登录信息")
	}
	var user struct{ Name string }
	if err = s.request("login", payload, &user); err != nil {
		s.disconnect()
		return nil, err
	}
	u, _ := url.Parse(platformOrigin)
	for _, cookie := range s.client.Jar.Cookies(u) {
		if cookie.Name == "wb_session" && cookie.Value != "" && user.Name != "" {
			s.user = user.Name
			return response{"user": s.user}, nil
		}
	}
	s.disconnect()
	return nil, errors.New("未获得平台会话，请重新登录")
}

func (s *platformSession) availability(base *studio.Project) (string, error) {
	var catalog struct {
		Host, Pipeline string
		Online         bool
		Templates      []studio.Template
	}
	if err := s.request("studio/templates", nil, &catalog); err != nil {
		return "", err
	}
	s.pipeline = catalog.Pipeline == "github"
	if !catalog.Online && !s.pipeline {
		return "平台复验暂未开放。可继续本机检查和导出 ZIP", nil
	}
	if catalog.Host != studio.Format {
		return "平台接口已更新，请更新工作室", nil
	}
	for _, item := range catalog.Templates {
		if item.Source == base.Meta.Source {
			if item.Digest != base.Digest {
				return "模板已更新，请先更新工作室并核对工程", nil
			}
			return "", nil
		}
	}
	return "平台尚未开放这个工程来源", nil
}

func (s *platformSession) coverMode(p *studio.Project) string {
	if p.Meta.Cover == "" && s.user != "" && s.approvedProject == p.Meta.ID {
		return "published"
	}
	if studio.CheckCover(p) != nil {
		return "required"
	}
	if p.Meta.Cover == "" {
		return "template"
	}
	return "custom"
}
func (s *platformSession) checkCover(p *studio.Project) error {
	if s.coverMode(p) == "published" {
		return nil
	}
	return studio.CheckCover(p)
}
func (e *engine) review(p, base *studio.Project, size int) (response, error) {
	if err := p.Meta.CheckDistribution(); err != nil {
		return nil, err
	}
	s := &e.platform
	var list struct {
		Published          bool
		User, Relationship string
		Jobs               []struct{ Version, Digest, Status, Reason string }
		Items              []struct {
			Project, Author, Version, Status, Digest, Reason string
			Active                                           bool
		}
	}
	if s.user != "" {
		if err := s.request("studio/entries?project="+url.QueryEscape(p.Meta.ID), nil, &list); err != nil {
			return nil, err
		}
		if list.User != s.user || list.Items == nil {
			s.disconnect()
			return nil, errors.New("账号信息不一致，请重新登录")
		}
	}
	status := "draft"
	note := ""
	locked := false
	var history []string
	var hold reviewState
	for _, row := range list.Items {
		if row.Author != s.user || row.Project != p.Meta.ID {
			continue
		}
		label := map[string]string{"checked": "已复验，未提交", "pending": "待审核", "rejected": "已退回", "published": "已批准"}[row.Status]
		if label == "" || !studio.ValidDigest(row.Digest) {
			return nil, errors.New("审核记录不完整，请刷新")
		}
		if row.Status == "pending" && !hold.waiting() {
			hold = reviewState{Project: p.Meta.ID, Title: p.Meta.Title, Digest: row.Digest, Version: row.Version, Status: row.Status}
		}
		if row.Active {
			label = "已上架 · 当前版本"
		}
		line := "v" + row.Version + "    " + label + "    " + row.Digest[:12]
		if row.Reason != "" {
			line += "\n" + row.Reason
		}
		history = append(history, line)
		if row.Version == p.Meta.Version {
			if row.Digest == p.Digest {
				status = row.Status
				note = label
				locked = status != "checked"
				if status == "rejected" {
					note = "已退回，请按意见修改并提高版本号"
				}
			} else if row.Status != "checked" {
				status = "conflict"
				note = "此版本已封存。请在项目中心提高版本号"
				locked = true
			}
		}
		if (row.Status == "pending" || row.Status == "published") && studio.Newer(p.Meta.Version, row.Version) {
			locked = true
			if status == "draft" {
				note = "平台已有更高版本。请在项目中心提高版本号"
			}
		}
	}
	var recent []string
	for _, job := range list.Jobs {
		label := map[string]string{"queued": "排队中", "running": "复验中", "failed": "复验失败"}[job.Status]
		if label == "" || !studio.ValidDigest(job.Digest) {
			return nil, errors.New("队列记录不完整，请刷新")
		}
		line := "v" + job.Version + "    " + label + "    " + job.Digest[:12]
		if job.Reason != "" {
			line += "\n" + job.Reason
		}
		recent = append(recent, line)
		if job.Status != "failed" {
			hold = reviewState{Project: p.Meta.ID, Title: p.Meta.Title, Digest: job.Digest, Version: job.Version, Status: job.Status}
			locked = true
			status = job.Status
			note = "v" + job.Version + " " + label + " · 可关闭工作室，稍后刷新查看结果"
			if job.Digest != p.Digest {
				note = "另一个原包正在复验，请等待结果再提交当前工程"
			}
		} else if job.Digest == p.Digest && !locked {
			status = "failed"
			note = "复验失败，请查看记录，修正后可重新提交"
		}
	}
	history = append(recent, history...)
	if hold.waiting() {
		locked = true
		status = hold.Status
		note = hold.label()
		s.remember(hold)
	} else if s.user != "" && list.Relationship == "owner" {
		s.remember(reviewState{Project: p.Meta.ID})
	}
	relation := list.Relationship
	s.approvedProject = ""
	if list.Published && relation == "owner" {
		s.approvedProject = p.Meta.ID
	}
	mode := s.coverMode(p)
	needsCover := mode == "required"
	if relation == "taken" {
		note = "此 ID 已有作者。请另存为新作后提交"
		locked = true
	}
	if !locked && s.user != "" && needsCover {
		note = "请选择一张有分发授权的封面"
		locked = true
	}
	if !locked && s.user != "" {
		unavailable, err := s.availability(base)
		if err != nil {
			if len(history) == 0 {
				return nil, err
			}
			unavailable = "无法确认复验服务状态，请稍后刷新"
		}
		if unavailable != "" {
			locked = true
			note = unavailable
		}
	}
	if note == "" {
		if s.user == "" {
			note = "登录后可查看审核记录。确认提交前不会上传。"
		} else {
			note = "待提交"
		}
	}
	out := response{"coverMode": mode, "relationship": relation, "needsCover": needsCover, "artCount": len(p.Meta.Artwork), "zipBytes": size, "files": len(p.Files), "cover": p.Meta.Cover, "user": s.user, "title": p.Meta.Title, "id": p.Meta.ID, "version": p.Meta.Version, "digest": p.Digest, "status": status, "message": note, "canSubmit": !locked && s.user != "", "history": strings.Join(history, "\n\n"), "pipeline": s.pipeline}
	var notices []string
	for _, art := range p.Meta.Artwork {
		if art.License == studio.ProvidedArtworkLicense {
			notices = append(notices, art.Source+"\n"+art.Notice)
		}
	}
	if len(notices) > 0 {
		slices.Sort(notices)
		out["artworkNotices"] = "素材来源与原权利声明\n" + strings.Join(slices.Compact(notices), "\n\n")
	}
	if hold.waiting() {
		hold.describe(out)
	}
	return out, nil
}

func (e *engine) upload(q request, p, base *studio.Project, data []byte) (response, error) {
	if err := p.Meta.CheckDistribution(); err != nil {
		return nil, err
	}
	s := &e.platform
	if s.user == "" {
		return nil, errors.New("请先登录乐境账号")
	}
	if err := s.checkCover(p); err != nil {
		return nil, err
	}
	if q.Base != p.Digest || e.verified != p.Digest {
		return nil, errors.New("工程已变化或尚未检查，请刷新并重新确认版本")
	}
	submit := q.Op == "submit"
	path := "studio/check"
	expected := s.identity
	if submit {
		if s.digest != p.Digest || !studio.ValidDigest(expected) {
			return nil, errors.New("请重新进行平台复验")
		}
		path = "studio/submit/" + p.Digest
	} else {
		if message, err := s.availability(base); err != nil {
			return nil, err
		} else if message != "" {
			return nil, errors.New(message)
		}
	}
	s.resetProof()
	if s.pipeline && !submit {
		var queued struct{ Status, Digest string }
		if err := s.request("studio/queue/"+p.Digest, data, &queued); err != nil {
			return nil, err
		}
		if queued.Digest != p.Digest || !(queued.Status == "queued" || queued.Status == "running" || queued.Status == "pending" || queued.Status == "published") {
			return nil, errors.New("平台接收回执无效，请刷新审核记录")
		}
		return response{"digest": p.Digest, "status": queued.Status}, nil
	}
	var r receipt
	if err := s.request(path, data, &r); err != nil {
		if submit {
			return nil, fmt.Errorf("未确认提交结果，请刷新审核记录。%w", err)
		}
		return nil, err
	}
	sealed := r.Status == "pending" || r.Status == "published"
	if !sealed && (submit || r.Status != "checked") || r.Digest != p.Digest || !studio.ValidDigest(r.Identity) || submit && expected != r.Identity ||
		r.Report.Host != studio.Format || r.Report.SHA256 != p.Digest || r.Report.Identity != r.Identity || r.Report.Submitted != sealed || !studio.ValidDigest(r.Report.Signature) || len(r.Report.Checks) == 0 {
		return nil, errors.New("平台回执与本次工程或构建结果不一致，请刷新审核记录")
	}
	if !sealed {
		s.digest, s.identity = r.Digest, r.Identity
	}
	return response{"digest": r.Digest, "status": r.Status, "checks": r.Report.Checks}, nil
}
