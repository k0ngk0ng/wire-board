package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func RunStudioJob(ctx context.Context, origin, token string, docker studio.Docker) (bool, error) {
	endpoint, err := url.Parse(origin)
	if err != nil || endpoint.Host == "" || endpoint.User != nil || endpoint.Path != "" || endpoint.RawQuery != "" || endpoint.Fragment != "" || endpoint.Scheme != "https" && (endpoint.Scheme != "http" || endpoint.Hostname() != "127.0.0.1") || len(token) < 32 || !studio.PinnedImage(docker.Image) || docker.Work == "" {
		return false, errors.New("runner configuration invalid")
	}
	client := http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	post := func(path string, payload any) (*http.Response, error) {
		data, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, "POST", origin+"/api/studio/ci/"+path, bytes.NewReader(data))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		return client.Do(req)
	}
	res, err := post("claim", struct{}{})
	if err != nil {
		return false, errors.New("queue unreachable")
	}
	defer res.Body.Close()
	if res.StatusCode == 204 {
		return false, nil
	}
	var ticket pipelineTicket
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 3*studio.MaxArchive)).Decode(&ticket) != nil || len(ticket.ID) != 32 || !studio.ValidDigest(ticket.Lease) || studio.Digest(ticket.Source) != ticket.Digest {
		return false, errors.New("invalid ticket")
	}
	result := pipelineResult{Lease: ticket.Lease, Digest: ticket.Digest}
	if problem := verifyStudioJob(ctx, docker, ticket, &result); problem != nil {
		result.Reason = problem.Error()
	}
	receipt, err := post("result/"+ticket.ID, result)
	if err != nil {
		return false, errors.New("receipt unreachable")
	}
	defer receipt.Body.Close()
	if receipt.StatusCode != 204 {
		return false, errors.New("receipt rejected")
	}
	if result.Reason != "" {
		return true, errors.New("verification failed")
	}
	return true, nil
}

func verifyStudioJob(ctx context.Context, docker studio.Docker, ticket pipelineTicket, result *pipelineResult) error {
	p, err := studio.ReadProject(ticket.Source)
	if err != nil {
		return err
	}
	original, err := studio.ReadProject(ticket.Template)
	if err != nil {
		return err
	}
	if err = studio.CheckProject(original, p); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	for i := 0; i < 2; i++ {
		build, err := docker.Verify(ctx, p, ticket.Source)
		result.Output, result.Fluency = build.Output, build.Fluency
		if err != nil {
			return err
		}
		identity := build.Output.Identity()
		if i == 0 {
			result.Rebuilt = identity
		} else if identity != result.Rebuilt {
			return errors.New("bundle.rebuild 两次隔离构建不一致")
		}
		runtime, err := loadPublication(ctx, p, build.Output)
		if err != nil {
			return err
		}
		host := Server{cfg: Config{DataDir: docker.Work}}
		result.Realtime = runtime.Module.Realtime
		err = host.checkStudioRoom(ctx, runtime)
		runtime.Close()
		if err != nil {
			return errors.New("room.lifecycle " + err.Error())
		}
		result.Output = build.Output
		result.Moves = build.Probe.Moves
		result.Fluency = build.Fluency
	}
	result.Room = true
	return nil
}
