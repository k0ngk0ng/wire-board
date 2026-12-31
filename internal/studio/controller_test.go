package studio

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestStudioRealtimeControllerDeclaration(t *testing.T) {
	spec := Spec{ID: "arena_pad", Source: "realtime", Title: "四人手柄", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "测试", Guide: "走到终点", Players: []int{4}, Options: json.RawMessage("{}")}
	for _, tc := range []struct{ declaration, want string }{
		{`{Layout:"classic-2"}`, "classic-2"},
		{`{Layout:"md-6"}`, "md-6"},
		{`{Layout:"navigation"}`, ""},
		{`{Layout:"classic-2", LegacyProfile:"game:another"}`, ""},
		{`{Layout:"md-6", Actions:[]gameapi.ControllerAction{{ID:"x"}}}`, ""},
	} {
		code := buildRealtimeGuestSource(t, "&gameapi.ControllerDefinition"+tc.declaration)
		rt, err := Load(context.Background(), spec, Output{Program: code, Digest: Digest(code)})
		if err != nil {
			if tc.want != "" {
				t.Fatal(tc.declaration, err)
			}
			continue
		}
		rt.Close()
		if tc.want == "" || rt.Module.Controls == nil || rt.Module.Controls.Layout != tc.want || rt.Module.Controls.LegacyProfile != "" || len(rt.Module.Controls.Actions) != 0 {
			t.Fatalf("%s: unexpected preset %#v", tc.declaration, rt.Module.Controls)
		}
		slot := &Slot{}
		slot.Activate(rt)
		if slot.Module().ID != "ugc_arena_pad" || !slot.Accepts(rt) {
			t.Fatal("controller not published")
		}
		next := &Runtime{Meta: spec, Module: rt.Module}
		next.Module.Controls = nil
		if slot.Accepts(next) {
			t.Fatal("removed preset accepted")
		}
		for _, other := range []string{"classic-2", "md-6"} {
			next.Module.Controls = &gameapi.ControllerDefinition{Layout: other}
			if slot.Accepts(next) != (other == tc.want) {
				t.Fatal("wrong compatibility", tc.want, other)
			}
		}
	}
}

func TestStudioFCComboDeclaration(t *testing.T) {
	spec := Spec{ID: "fc_arena", Source: "realtime", Title: "热身", Version: "1.1.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "测试", Guide: "测试", Players: []int{4}, Options: json.RawMessage("{}")}
	for _, tc := range []struct {
		declaration string
		accept      bool
	}{
		{`{Layout:"classic-2",Actions:[]gameapi.ControllerAction{{ID:"ab"}}}`, true},
		{`{Layout:"classic-2",Actions:[]gameapi.ControllerAction{{ID:"ab"},{ID:"ab"}}}`, false},
		{`{Layout:"classic-2",Actions:[]gameapi.ControllerAction{{ID:"ab",Keys:[]string{"KeyX"}}}}`, false},
		{`{Layout:"md-6",Actions:[]gameapi.ControllerAction{{ID:"ab"}}}`, false},
	} {
		code := buildRealtimeGuestSource(t, "&gameapi.ControllerDefinition"+tc.declaration)
		rt, err := Load(context.Background(), spec, Output{Program: code, Digest: Digest(code)})
		if err != nil {
			if tc.accept {
				t.Fatalf("%s: %v", tc.declaration, err)
			}
			continue
		}
		rt.Close()
		c := rt.Module.Controls
		if !tc.accept || c == nil || c.Layout != "classic-2" || len(c.Actions) != 1 || c.Actions[0].ID != "ab" {
			t.Fatalf("%s: %+v", tc.declaration, c)
		}
	}
}
