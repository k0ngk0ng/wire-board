package server

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestStudioFluencyProgressLineKeepsOnlyActualBoundedRunnerCounters(t *testing.T) {
	nonce := strings.Repeat("a", 32)
	log := "{\"scenario\":\"normal\",\"stage\":\"held-base-ready\"}\n{\"scenario\":\"normal\",\"completedPairs\":5}\n{\"scenario\":\"delayed\",\"stage\":\"held-base-ready\"}\n{\"scenario\":\"delayed\",\"completedPairs\":15,\"secret\":\"credential-bait\"}\n"
	raw := studioFluencyProgressLine(nonce, log)
	prefix := "studio.fluency.progress "
	if !bytes.HasPrefix(raw, []byte(prefix)) || len(raw) > 180 || bytes.Contains(raw, []byte("credential")) {
		t.Fatal(string(raw))
	}
	var got struct {
		Revision int    `json:"revision"`
		Nonce    string `json:"nonce"`
		Progress [2]int `json:"progress"`
	}
	if json.Unmarshal(raw[len(prefix):], &got) != nil || got.Revision != 1 || got.Nonce != nonce || got.Progress != [2]int{1, 15} {
		t.Fatal(string(raw))
	}
	for _, invalid := range []string{"", "short", strings.Repeat("g", 32)} {
		if len(studioFluencyProgressLine(invalid, log)) != 0 {
			t.Fatal("untrusted nonce")
		}
	}
	for _, invalid := range []string{"private raw failure", `{"scenario":"untrusted","completedPairs":5}`, `{"scenario":"normal","completedPairs":-1}`, `{"scenario":"normal","completedPairs":31}`, `{"scenario":"normal","completedPairs":1.5}`, `{"scenario":"normal","completedPairs":"5"}`, `{"scenario":"normal","completedPairs":7}`} {
		if len(studioFluencyProgressLine(nonce, invalid)) != 0 {
			t.Fatal("invalid counter accepted", invalid)
		}
	}
}
