package dota

import (
	"bytes"
	"encoding/json"
	"maps"
	"reflect"
	"testing"
)

func TestPlatformQueueComparison(t *testing.T) {
	_, _, current := platformFrameRoom(t, false)
	start, err := decode(current)
	if err != nil {
		t.Fatal(err)
	}
	report := map[string]any{}
	defer motionReport(t, "orders", report)
	first := start.Data
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(first.State, &fields); err != nil {
		t.Fatal(err)
	}
	fields["nested"] = json.RawMessage(`{"pending":[1],"label":"使用 \"sequences\" 和 ,}","sequences":{"pending":"\u6781"}}`)
	first.State, err = json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	for _, broken := range []string{"null", "[]", "{", string(first.State) + "!"} {
		bad := first
		bad.State = json.RawMessage(broken)
		if _, err := acceptInput(bad, map[string]any{"command": "move", "sequence": 2, "actor": 0}); err == nil {
			t.Fatal("invalid queue source")
		}
	}
	extra, err := acceptInput(first, map[string]any{"command": "move", "sequence": 2, "actor": 0})
	if err != nil {
		t.Fatal(err)
	}
	extra, err = acceptInput(extra, map[string]any{"command": "stop", "sequence": 3, "actor": 0})
	if err != nil {
		t.Fatal(err)
	}
	var updated map[string]json.RawMessage
	if err := json.Unmarshal(extra.State, &updated); err != nil {
		t.Fatal(err)
	}
	for k, v := range fields {
		if k != "sequences" && k != "pending" && !bytes.Equal(v, updated[k]) {
			t.Fatal("unrelated data changed", k)
		}
	}
	orders := []Operation{
		{Actor: 5, Type: "attack", Target: 1},
		{Actor: 6, Type: "attack", Target: 3},
		{Actor: 8, Type: "cast", Target: 1, Arg: 3},
		{Actor: 9, Type: "attack", Target: 4},
		{Actor: 5, Type: "groundCast", X: -663, Y: 0, Queue: true},
		{Actor: 0, Type: "learn"},
		{Actor: 0, Type: "cast", Target: 6, Queue: true},
		{Actor: 2, Type: "use", Arg: 5},
		{Actor: 2, Type: "useTarget", Arg: 1, Target: 4, Queue: true},
		{Actor: 3, Type: "usePoint", X: 8191, Y: -8192},
		{Actor: 3, Type: "pickup", Target: 4},
	}
	var checked, rejected int
	for turn := range 2 {
		before := start.Data
		for i := range orders {
			op := orders[(i+turn*2)%len(orders)]
			args := map[string]any{"actor": op.Actor, "command": op.Type, "arg": op.Arg, "target": op.Target, "x": op.X, "y": op.Y, "sequence": before.Sequences[op.Actor] + 1}
			if op.Queue {
				args["queue"] = true
			}
			original := maps.Clone(args)
			saved := bytes.Clone(before.State)
			ref, err := executeRules("input", before.State, args)
			if err != nil {
				t.Fatal(op, err)
			}
			if i == 5 {
				serialized, err := json.Marshal(before)
				if err != nil {
					t.Fatal(err)
				}
				before = ruleResult{}
				if err = json.Unmarshal(serialized, &before); err != nil {
					t.Fatal(err)
				}
			}
			for _, bad := range []map[string]any{{"command": "cast", "arg": 65535}, {"command": "unitAttack", "unit": ((op.Actor + 1) % 10) + 1}, {"command": "usePoint", "x": 8192}, {"command": "pickup", "target": -1}} {
				invalid := maps.Clone(args)
				maps.Copy(invalid, bad)
				_, fullErr := executeRules("input", before.State, invalid)
				_, fastErr := acceptInput(before, invalid)
				if fullErr == nil || fastErr == nil {
					t.Fatal("incorrectly accepted", invalid, fullErr, fastErr)
				}
				rejected++
			}
			next, err := acceptInput(before, args)
			if err != nil || next.queueBase == nil || !reflect.DeepEqual(original, args) || !bytes.Equal(before.State, saved) {
				t.Fatal("immutable queue lost", i, op, err)
			}
			var actual, expected any
			if json.Unmarshal(next.State, &actual) != nil || json.Unmarshal(ref.State, &expected) != nil || !reflect.DeepEqual(actual, expected) || !reflect.DeepEqual(next.Operation, ref.Operation) || !reflect.DeepEqual(next.Sequences, ref.Sequences) || next.Checksum != ref.Checksum || !reflect.DeepEqual(next.Events, ref.Events) {
				t.Fatal("different queued order", i, op)
			}
			before = next
			checked++
		}
		args := map[string]any{"count": 3}
		body := before.withQueue(args)
		actual, err := executeRules("advance", body, args)
		if err != nil {
			t.Fatal(err)
		}
		full, err := executeRules("advance", before.State, map[string]any{"count": 3})
		if err != nil || !reflect.DeepEqual(actual, full) {
			t.Fatal("queue round trip", turn, err)
		}
	}
	report["comparisons"] = checked
	report["rejected"] = rejected
	report["orders"] = orders
}
