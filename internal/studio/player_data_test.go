package studio

import (
	"bytes"
	"os"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestPlayerDataLegacyTemplate(t *testing.T) {
	api, err := os.ReadFile("../gameapi/module.go")
	if err != nil {
		t.Fatal(err)
	}
	var legacy []byte
	apiBeforeClient := previousClientInterface(api)
	apiBeforeSlots := bytes.Replace(apiBeforeClient, []byte("\tif err := ValidatePlayerSlots(m.PlayerSlots); err != nil {\n\t\treturn err\n\t}\n"), nil, 1)
	for line := range bytes.SplitAfterSeq(apiBeforeSlots, []byte("\n")) {
		if !bytes.Contains(line, []byte("PlayerSlots")) && !bytes.Contains(line, []byte("PlayerData")) && !bytes.Contains(line, []byte("PlayerWrites")) {
			legacy = append(legacy, line...)
		}
	}
	if Digest(legacy) != "35cc6a3cd1106cdb92f08eb7f1b2540f81240258307a71e5ae7877aedbd8faee" {
		t.Fatal("expected authentic previous API")
	}
	base := &Project{Files: map[string][]byte{"internal/gameapi/module.go": api, "internal/gameapi/player_data.go": []byte("trusted")}}
	old := &Project{Files: map[string][]byte{"internal/gameapi/module.go": legacy}}
	if err = CheckProject(base, old); err != nil {
		t.Fatal(err)
	}
	old.Files["internal/gameapi/module.go"] = append(legacy, ' ')
	if CheckProject(base, old) == nil {
		t.Fatal("untrusted interface accepted")
	}
	old.Files["internal/gameapi/module.go"] = api
	if CheckProject(base, old) == nil {
		t.Fatal("partial new interface accepted")
	}
	old.Files["internal/gameapi/player_data.go"] = []byte("forged")
	if CheckProject(base, old) == nil {
		t.Fatal("edited storage API accepted")
	}
}

func TestPlayerStorageTransition(t *testing.T) {
	slots := map[string]int{"user": 1}
	writes := []gameapi.PlayerWrite{{Seat: 0, Slot: "user", Delete: true}}
	for _, op := range []string{"start", "configure", "restore", "reclaim", "apply", "timer", "bot", "view"} {
		err := validatePlayerTransition(op, slots, writes, 2)
		if (err == nil) != (op == "apply" || op == "timer") {
			t.Fatal(op, err)
		}
	}
	if validatePlayerTransition("apply", nil, writes, 2) == nil {
		t.Fatal("module without storage permission")
	}
}
