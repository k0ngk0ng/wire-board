package server

import (
	"errors"
	"sync"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type studioFrameDocument struct {
	body   []byte
	policy string
	digest string
}

type studioFramePending struct {
	done     chan struct{}
	document studioFrameDocument
	err      error
}

type studioFrameCache struct {
	mu      sync.Mutex
	entries map[string]studioFrameDocument
	order   []string
	pending map[string]*studioFramePending
	bytes   int
}

func (c *studioFrameCache) load(key string, build func() (studioFrameDocument, error)) (studioFrameDocument, error) {
	c.mu.Lock()
	if document, ok := c.entries[key]; ok {
		c.mu.Unlock()
		return document, nil
	}
	if active := c.pending[key]; active != nil {
		c.mu.Unlock()
		<-active.done
		return active.document, active.err
	}
	if len(c.pending) >= 4 {
		c.mu.Unlock()
		return build()
	}
	if c.pending == nil {
		c.pending = map[string]*studioFramePending{}
	}
	active := &studioFramePending{done: make(chan struct{})}
	c.pending[key] = active
	c.mu.Unlock()
	finished := false
	defer func() {
		if !finished {
			c.mu.Lock()
			active.err = errors.New("画面生成异常")
			delete(c.pending, key)
			close(active.done)
			c.mu.Unlock()
		}
	}()
	document, err := build()
	c.mu.Lock()
	if err == nil && len(document.body) > 0 && len(document.body) <= 32<<20 && len(document.policy) <= 16384 && len(document.digest) <= 64 && len(key) <= 1024 {
		weight := len(document.body) + len(document.policy) + len(document.digest) + len(key)
		for len(c.entries) >= 8 || c.bytes+weight > 64<<20 {
			old := c.order[0]
			value := c.entries[old]
			c.bytes -= len(value.body) + len(value.policy) + len(value.digest) + len(old)
			delete(c.entries, old)
			c.order = c.order[1:]
		}
		body := make([]byte, len(document.body))
		copy(body, document.body)
		document.body = body
		if c.entries == nil {
			c.entries = map[string]studioFrameDocument{}
		}
		c.entries[key] = document
		c.order = append(c.order, key)
		c.bytes += weight
	}
	active.document, active.err = document, err
	delete(c.pending, key)
	close(active.done)
	finished = true
	c.mu.Unlock()
	return document, err
}

type studioFrameError struct {
	status  int
	message string
}

func (e studioFrameError) Error() string { return e.message }

func studioFrameMaterial(source, compiled []byte, hash, identity, mode string) (studioFrameDocument, error) {
	project, output, err := studioArtifact(source, compiled, hash, identity)
	if err != nil {
		return studioFrameDocument{}, studioFrameError{500, err.Error()}
	}
	if mode == "content" {
		body, err := studio.Payload(project, output)
		if err != nil {
			return studioFrameDocument{}, studioFrameError{404, ""}
		}
		return studioFrameDocument{body: body, digest: studio.Digest(body)}, nil
	}
	var body []byte
	var policy string
	if mode == "shell" {
		body, policy, err = studio.Shell(nil, output)
	} else {
		body, policy, err = studio.Frame(project, output)
	}
	if err != nil {
		return studioFrameDocument{}, studioFrameError{500, "画面加载失败"}
	}
	return studioFrameDocument{body: body, policy: policy}, nil
}
