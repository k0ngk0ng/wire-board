package dotatest

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type tavernSnapshot struct {
	Epoch    string `json:"epoch"`
	Frame    int    `json:"frame"`
	Revision int    `json:"revision"`
	State    struct {
		Frame     int    `json:"frame"`
		Phase     string `json:"phase"`
		Sequences []int  `json:"sequences"`
		Wave      int    `json:"wave"`
	} `json:"state"`
}

func awaitTavernStock(t *testing.T, c *client, hero int) int {
	t.Helper()
	const unlock = 300
	if c.room(t)["loading"] != nil {
		t.Fatal("the loading barrier must complete before checking tavern stock")
	}
	read := func() tavernSnapshot {
		t.Helper()
		raw, err := json.Marshal(c.snapshot(t))
		if err != nil {
			t.Fatal(err)
		}
		var snapshot tavernSnapshot
		if err = json.Unmarshal(raw, &snapshot); err != nil {
			t.Fatal(err)
		}
		if snapshot.State.Phase != "picking" || snapshot.Epoch == "" || snapshot.Frame != snapshot.State.Frame || snapshot.Revision != 0 || snapshot.State.Wave != 0 || len(snapshot.State.Sequences) < 2 {
			t.Fatalf("waiting for the original taverns changed the draft: %+v", snapshot)
		}
		for _, sequence := range snapshot.State.Sequences {
			if sequence != 0 {
				t.Fatal("the stock gate consumed an input", snapshot)
			}
		}
		return snapshot
	}
	before := read()
	if before.Frame >= unlock {
		t.Fatal("opening probe missed the locked interval", before.Frame)
	}
	c.operation(t, "pick", 1, hero, nil, 400)
	after := read()
	if after.Epoch != before.Epoch || after.Frame >= unlock {
		t.Fatal("unexpected first stock probe", before.Frame, after.Frame)
	}
	deadline := time.Now().Add(50 * time.Second)
	current := after
	for current.Frame < unlock {
		if time.Now().After(deadline) {
			t.Fatal("authoritative tavern clock stalled", current.Frame)
		}
		time.Sleep(time.Duration(min(20, unlock-current.Frame)) * 50 * time.Millisecond)
		current = read()
		if current.Epoch != before.Epoch || current.Frame < after.Frame {
			t.Fatal("opening reset the current game", before.Frame, current.Frame)
		}
	}
	folder := filepath.Join("..", "..", "..", ".local", "dota", "validation", "opening-go")
	if err := os.MkdirAll(folder, 0755); err != nil {
		t.Fatal(err)
	}
	body, err := json.MarshalIndent(map[string]any{"scope": "Authenticated AP after load, refused pick and first observed unlocked frame", "before": before, "rejected": after, "opened": current, "stockFrame": unlock}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(folder, t.Name()+".json"), body, 0644); err != nil {
		t.Fatal(err)
	}
	return current.Frame
}
