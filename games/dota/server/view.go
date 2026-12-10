package dota

import (
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"strconv"
	"strings"
)

func snapshot(match gameapi.Match, actor int) (any, error) {
	s, e := decode(match)
	if e != nil {
		return nil, e
	}
	return map[string]any{"epoch": s.Epoch, "frame": s.Data.Frame, "state": s.Data.State, "revision": s.Revision, "actor": actor, "identity": rulesIdentity}, nil
}

func project(s state, actor int) map[string]any {
	return map[string]any{"epoch": s.Epoch, "frame": s.Data.Frame, "phase": s.Data.Phase, "revision": s.Revision, "sequences": s.Data.Sequences, "checksum": s.Data.Checksum}
}
func view(match gameapi.Match, actor int) (any, error) {
	s, e := decode(match)
	if e != nil {
		return nil, e
	}
	return project(s, actor), nil
}
func streamView(match gameapi.Match, actor int, cursor string) (gameapi.StreamViewResult, error) {
	s, e := decode(match)
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	next := fmt.Sprintf("%s:%d:%d", s.Epoch, s.Revision, s.Data.Frame/20)
	if cursor == next {
		return gameapi.StreamViewResult{Cursor: next, Unchanged: true}, nil
	}
	start := 0
	parts := strings.Split(cursor, ":")
	if len(parts) == 3 && parts[0] == s.Epoch {
		start, _ = strconv.Atoi(parts[1])
	}
	ops := []Operation{}
	for i, op := range s.Operations {
		if s.Revision-len(s.Operations)+i+1 > start {
			ops = append(ops, op)
		}
	}
	v := project(s, actor)
	v["operations"], e = packOperations(ops)
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	if start < s.Revision-len(s.Operations) {
		v["recover"] = true
	}
	return gameapi.StreamViewResult{Data: v, Cursor: next}, nil
}
