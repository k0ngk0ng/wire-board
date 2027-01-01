package main

import (
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestRealtimeInstructionsRequireFluencySkill(t *testing.T) {
	text := instructions(studio.Spec{Source: "realtime"})
	for _, phrase := range []string{"SKILL.md", "本地完整规则", "原生输入", "流畅度", "审核"} {
		if !strings.Contains(text, phrase) {
			t.Fatalf("即时任务缺少约束 %q", phrase)
		}
	}
	if strings.Contains(instructions(studio.Spec{Source: "turnbased"}), "即时游戏必须") {
		t.Fatal("即时规则污染回合制任务")
	}
}

func TestAllDevelopmentInstructionsRequireSharedSkill(t *testing.T) {
	for _, source := range []string{"blank", "turnbased", "realtime", "gomoku"} {
		if !strings.Contains(instructions(studio.Spec{Source: source}), "SKILL.md") {
			t.Fatal("缺少固定开发 skill", source)
		}
	}
}
