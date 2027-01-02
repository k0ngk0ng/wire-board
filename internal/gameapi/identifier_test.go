package gameapi

import (
	"regexp"
	"strings"
	"testing"
)

func TestIdentifierValidationMatchesOriginalByteLanguages(t *testing.T) {
	modulePattern := regexp.MustCompile(`^[a-z][a-z0-9_-]*$`)
	slotPattern := regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	values := []string{"", "a", "z", "a-b", "a_b", "a\n", "a\r\n", "a\x00", "中文", "á", "aé", "Ａ", "aＡ", "a\u200b", strings.Repeat("a", 31), strings.Repeat("a", 32), strings.Repeat("a", 33), strings.Repeat("a", 4096)}
	for first := range 256 {
		values = append(values, string([]byte{byte(first)}))
		for second := range 256 {
			values = append(values, string([]byte{byte(first), byte(second)}))
		}
		values = append(values, "a"+string([]byte{byte(first)})+"z")
	}
	module := pausedClockModule()
	for _, value := range values {
		module.ID = value
		if got, want := module.Validate() == nil, modulePattern.MatchString(value); got != want {
			t.Fatalf("module %q: got %v, want %v", value, got, want)
		}
		validSlot := slotPattern.MatchString(value)
		if got := ValidatePlayerSlots(map[string]int{value: 1}) == nil; got != validSlot {
			t.Fatalf("slot %q: got %v, want %v", value, got, validSlot)
		}
		var data PlayerData
		if _, err := data.Load(0, value, new(int)); (err == nil) != validSlot {
			t.Fatalf("load %q: got %v, want %v", value, err, validSlot)
		}
	}
}

func TestIdentifierValidModuleValidationDoesNotAllocate(t *testing.T) {
	module := pausedClockModule()
	if err := module.Validate(); err != nil {
		t.Fatal(err)
	}
	allocations := testing.AllocsPerRun(32, func() {
		if err := module.Validate(); err != nil {
			panic(err)
		}
	})
	if allocations != 0 {
		t.Fatalf("valid module validation allocated %v objects per call", allocations)
	}
}
