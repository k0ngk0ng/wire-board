package dota

import (
	"encoding/json"
	"errors"
	"maps"
)

type inputQueue struct {
	snapshot    json.RawMessage
	body        json.RawMessage
	Frame       json.RawMessage `json:"frame"`
	PlayerTeams json.RawMessage `json:"playerTeams"`
	Sequences   json.RawMessage `json:"sequences"`
	Pending     json.RawMessage `json:"pending"`
}

func (data ruleResult) inputQueue() (inputQueue, error) {
	if data.queueBase != nil {
		return *data.queueBase, nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data.State, &fields); err != nil {
		return inputQueue{}, err
	}
	q := inputQueue{snapshot: data.State, Frame: fields["frame"], PlayerTeams: fields["playerTeams"], Sequences: fields["sequences"], Pending: fields["pending"]}
	if q.Frame == nil || q.PlayerTeams == nil || q.Sequences == nil || q.Pending == nil {
		return inputQueue{}, errors.New("incomplete DotA command queue")
	}
	delete(fields, "sequences")
	delete(fields, "pending")
	body, err := json.Marshal(fields)
	q.body = body
	return q, err
}

func (q *inputQueue) checkpoint() json.RawMessage {
	const sequences = `,"sequences":`
	const pending = `,"pending":`
	result := make(json.RawMessage, 0, len(q.body)+len(sequences)+len(pending)+len(q.Sequences)+len(q.Pending))
	result = append(result, q.body[:len(q.body)-1]...)
	result = append(result, sequences...)
	result = append(result, q.Sequences...)
	result = append(result, pending...)
	result = append(result, q.Pending...)
	return append(result, '}')
}

func acceptInput(before ruleResult, arguments map[string]any) (ruleResult, error) {
	kind := "enqueue"
	switch arguments["command"] {
	case "learn", "buy", "sell", "move", "attackMove", "patrol", "hold", "stop", "attack", "buyback", "fortify", "use", "usePoint", "useTarget", "pickup":
	case "cast", "groundCast":
		kind = "enqueueCast"
	default:
		args := maps.Clone(arguments)
		snapshot := before.withQueue(args)
		return executeRules("input", snapshot, args)
	}
	queue, err := before.inputQueue()
	if err != nil {
		return ruleResult{}, err
	}
	var snapshot json.RawMessage
	if kind == "enqueueCast" {
		arguments = maps.Clone(arguments)
		snapshot = before.withQueue(arguments)
	} else {
		snapshot, err = json.Marshal(queue)
		if err != nil {
			return ruleResult{}, err
		}
	}
	result, err := executeRules(kind, snapshot, arguments)
	if err != nil {
		return ruleResult{}, err
	}
	queue.Pending = result.Pending
	queue.Sequences, err = json.Marshal(result.Sequences)
	if err != nil {
		return ruleResult{}, err
	}
	before.queueBase = &queue
	before.State = queue.checkpoint()
	before.Operation = result.Operation
	before.Sequences = result.Sequences
	before.Events = []json.RawMessage{}
	return before, nil
}
