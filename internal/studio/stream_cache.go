package studio

import (
	"bytes"
	"encoding/json"
	"errors"
	"sync"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type streamProjectionEntry struct {
	key   string
	done  chan struct{}
	ready bool
	data  []byte
	err   error
}

type streamProjectionCache struct {
	sync.Mutex
	entries map[string]*streamProjectionEntry
	order   []*streamProjectionEntry
	closed  bool
}

func (c *streamProjectionCache) remove(entry *streamProjectionEntry) {
	delete(c.entries, entry.key)
	for i, item := range c.order {
		if item == entry {
			copy(c.order[i:], c.order[i+1:])
			c.order[len(c.order)-1] = nil
			c.order = c.order[:len(c.order)-1]
			return
		}
	}
}

func (c *streamProjectionCache) project(key string, calculate func() ([]byte, error)) ([]byte, error) {
	c.Lock()
	if c.closed {
		c.Unlock()
		return nil, errors.New("sandbox.limits 规则运行时已关闭")
	}
	if entry := c.entries[key]; entry != nil {
		c.Unlock()
		<-entry.done
		c.Lock()
		defer c.Unlock()
		if c.closed {
			return nil, errors.New("sandbox.limits 规则运行时已关闭")
		}
		return bytes.Clone(entry.data), entry.err
	}
	if len(c.entries) >= 16 {
		for _, entry := range c.order {
			if entry.ready {
				c.remove(entry)
				break
			}
		}
		if len(c.entries) >= 16 {
			c.Unlock()
			data, err := calculate()
			c.Lock()
			closed := c.closed
			c.Unlock()
			if closed && err == nil {
				return nil, errors.New("sandbox.limits 规则运行时已关闭")
			}
			return data, err
		}
	}
	entry := &streamProjectionEntry{key: key, done: make(chan struct{})}
	if c.entries == nil {
		c.entries = make(map[string]*streamProjectionEntry)
	}
	c.entries[key] = entry
	c.order = append(c.order, entry)
	c.Unlock()
	data, err := calculate()
	c.Lock()
	defer c.Unlock()
	if c.closed && err == nil {
		data, err = nil, errors.New("sandbox.limits 规则运行时已关闭")
	}
	entry.data, entry.err, entry.ready = bytes.Clone(data), err, true
	if c.closed || err != nil || len(data) == 0 || len(data) > 64<<10 {
		c.remove(entry)
	}
	close(entry.done)
	return bytes.Clone(entry.data), entry.err
}

func (c *streamProjectionCache) close() {
	c.Lock()
	c.closed = true
	c.entries, c.order = nil, nil
	c.Unlock()
}

func (r *Runtime) streamProjection(last gameapi.Match, seat int, previous string) (gameapi.StreamViewResult, error) {
	q := call{Op: "stream", Match: last, Actor: seat, Cursor: previous}
	q.Match.PlayerWrites = nil
	key, err := json.Marshal(q)
	if err != nil || len(key) > 2<<20 {
		return gameapi.StreamViewResult{}, errors.New("sandbox.limits 规则输入不合法")
	}
	raw, err := r.stream.project(Digest(key), func() ([]byte, error) {
		var value gameapi.StreamViewResult
		if err := r.invoke(q, &value); err != nil {
			return nil, err
		}
		return json.Marshal(value)
	})
	var value gameapi.StreamViewResult
	if err != nil {
		return value, err
	}
	if json.Unmarshal(raw, &value) != nil {
		return value, errors.New("project.api stream 结果无效")
	}
	return value, nil
}
