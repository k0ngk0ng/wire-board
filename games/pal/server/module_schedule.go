package pal

import "github.com/k0ngk0ng/wire-board/internal/gameapi"

func (s state) scheduledMatch(c gameapi.Context) (gameapi.Match, error) {
	match, err := s.match()
	if err != nil {
		return match, err
	}
	match.PrivateSystemDeadline = true
	if s.Saving || match.Result != nil || s.Public.Dialogue == nil && s.Public.Phase != "system" && s.Public.Cooperation == nil {
		return match, nil
	}
	for _, automated := range c.Automated {
		if automated {
			return match, nil
		}
	}
	match.SystemDeadline = 0
	if s.Local != nil && len(s.Local.Queue) > 0 {
		match.SystemDeadline = max(c.Now.UnixMilli()+1, s.Local.Queue[0].At+1001)
	}
	return match, nil
}

func (a adapter) automationChanged(c gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, err := decode(match)
	if err != nil {
		return match, err
	}
	return s.scheduledMatch(c)
}
