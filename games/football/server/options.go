package football

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
)

func strictJSON(raw json.RawMessage, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return errors.New("请求包含多余内容")
	}
	return nil
}

func objectFields(raw json.RawMessage, allowed ...string) (map[string]json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := strictJSON(raw, &fields); err != nil || fields == nil {
		return nil, errors.New("操作格式无效")
	}
	valid := map[string]bool{}
	for _, name := range allowed {
		valid[name] = true
	}
	for name := range fields {
		if !valid[name] {
			return nil, errors.New("操作包含未知字段")
		}
	}
	return fields, nil
}

func configure(capacity int, raw json.RawMessage) (json.RawMessage, error) {
	if capacity != 2 {
		return nil, errors.New("绿茵足球仅支持 2 人 1v1 对战")
	}
	options := engine.DefaultOptions()
	if len(raw) > 0 {
		if err := strictJSON(raw, &options); err != nil {
			return nil, errors.New("无效的足球比赛设置")
		}
	}
	if err := engine.ValidateOptions(options); err != nil {
		return nil, err
	}
	return json.Marshal(options)
}
