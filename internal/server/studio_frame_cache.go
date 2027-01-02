package server

import (
	"bytes"
	"compress/gzip"
	"errors"
	"sync"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type studioFrameDocument struct {
	body   []byte
	gzip   []byte
	policy string
	digest string
}

type studioFramePending struct {
	done     chan struct{}
	document studioFrameDocument
	err      error
}

type studioFrameMeta struct {
	identity       string
	sourceDigest   string
	compiledDigest string
}

type studioFrameCache struct {
	mu        sync.Mutex
	entries   map[string]studioFrameDocument
	order     []string
	pending   map[string]*studioFramePending
	bytes     int
	metaRev   int64
	meta      map[string]studioFrameMeta
	metaOrder []string
}

func (c *studioFrameCache) get(key string) (studioFrameDocument, bool) {
	c.mu.Lock()
	document, ok := c.entries[key]
	c.mu.Unlock()
	return document, ok
}

func (c *studioFrameCache) lookupMeta(hash, identity string, rev int64) (studioFrameMeta, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if rev <= 0 || rev != c.metaRev || c.meta == nil {
		return studioFrameMeta{}, false
	}
	entry, ok := c.meta[hash]
	if !ok || entry.identity != identity {
		return studioFrameMeta{}, false
	}
	return entry, true
}

func (c *studioFrameCache) rememberMeta(hash, identity string, rev int64, sourceDigest, compiledDigest string) {
	if rev <= 0 || len(hash) > 128 || len(identity) > 128 || len(sourceDigest) > 128 || len(compiledDigest) > 128 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.metaRev != rev {
		c.metaRev = rev
		c.meta = map[string]studioFrameMeta{}
		c.metaOrder = nil
	}
	if c.meta == nil {
		c.meta = map[string]studioFrameMeta{}
	}
	if _, exists := c.meta[hash]; !exists {
		for len(c.meta) >= 8 && len(c.metaOrder) > 0 {
			old := c.metaOrder[0]
			c.metaOrder = c.metaOrder[1:]
			delete(c.meta, old)
		}
		c.metaOrder = append(c.metaOrder, hash)
	}
	c.meta[hash] = studioFrameMeta{identity: identity, sourceDigest: sourceDigest, compiledDigest: compiledDigest}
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
	if err == nil && len(document.body) > 0 && len(document.body) <= 32<<20 && len(document.gzip) <= 32<<20 && len(document.policy) <= 16384 && len(document.digest) <= 64 && len(key) <= 1024 {
		weight := len(document.body) + len(document.gzip) + len(document.policy) + len(document.digest) + len(key)
		for len(c.entries) >= 8 || c.bytes+weight > 64<<20 {
			old := c.order[0]
			value := c.entries[old]
			c.bytes -= len(value.body) + len(value.gzip) + len(value.policy) + len(value.digest) + len(old)
			delete(c.entries, old)
			c.order = c.order[1:]
		}
		body := make([]byte, len(document.body))
		copy(body, document.body)
		document.body = body
		if len(document.gzip) > 0 {
			compressed := make([]byte, len(document.gzip))
			copy(compressed, document.gzip)
			document.gzip = compressed
		}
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
		var compressed []byte
		if len(body) >= 1024 {
			var buf bytes.Buffer
			if writer, zipErr := gzip.NewWriterLevel(&buf, gzip.BestSpeed); zipErr == nil {
				if _, writeErr := writer.Write(body); writeErr == nil && writer.Close() == nil && buf.Len() < len(body) {
					compressed = buf.Bytes()
				}
			}
		}
		return studioFrameDocument{body: body, gzip: compressed, digest: studio.Digest(body)}, nil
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
