package dota

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func snapshot(match gameapi.Match, actor int) (any, error) {
	if match.Schema == hostSchema {
		return relaySync(match, actor)
	}
	s, e := readState(match)
	if e != nil {
		return nil, e
	}
	return map[string]any{"epoch": s.Epoch, "frame": s.Data.Frame, "state": slices.Clone(s.Data.State), "revision": s.Revision, "actor": actor, "identity": rulesIdentity}, nil
}

func project(s state, actor int) map[string]any {
	return map[string]any{"epoch": s.Epoch, "frame": s.Data.Frame, "phase": s.Data.Phase, "revision": s.Revision, "sequences": slices.Clone(s.Data.Sequences), "checksum": s.Data.Checksum}
}
func view(match gameapi.Match, actor int) (any, error) {
	if match.Schema == hostSchema {
		s, e := readRelay(match)
		if e != nil {
			return nil, e
		}
		return relayView(s, actor), nil
	}
	s, e := readState(match)
	if e != nil {
		return nil, e
	}
	return project(s, actor), nil
}
func streamView(match gameapi.Match, actor int, cursor string) (gameapi.StreamViewResult, error) {
	if match.Schema == hostSchema {
		return relayStream(match, actor, cursor)
	}
	s, e := readState(match)
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	next := fmt.Sprintf("%s:%d:%d", s.Epoch, s.Revision, s.Data.Frame/20)
	if cursor == next {
		return gameapi.StreamViewResult{Cursor: next, Unchanged: true}, nil
	}
	v := project(s, actor)
	result := gameapi.StreamViewResult{Data: v, Cursor: next}
	if cursor == "" {
		return result, nil
	}
	start, ok := operationOffset(s, cursor)
	if !ok {
		v["recover"] = true
		return result, nil
	}
	if start < len(s.Operations) {
		encoded, err := packOperations(s.Operations[start:])
		if err != nil {
			return gameapi.StreamViewResult{}, err
		}
		v["operations"] = encoded
	}
	return result, nil
}

func operationOffset(s state, cursor string) (int, bool) {
	parts := strings.Split(cursor, ":")
	if len(parts) != 3 || parts[0] != s.Epoch {
		return 0, false
	}
	revision, err := strconv.Atoi(parts[1])
	if err != nil || revision < 0 || revision > s.Revision {
		return 0, false
	}
	clock, err := strconv.Atoi(parts[2])
	if err != nil || clock < 0 || clock > s.Data.Frame/20 {
		return 0, false
	}
	missing := s.Revision - revision
	return len(s.Operations) - missing, missing <= len(s.Operations)
}
