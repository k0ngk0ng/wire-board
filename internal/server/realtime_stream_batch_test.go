package server

import (
	"testing"
	"time"
)

func TestRealtimeStreamSameConnectionBatch(t *testing.T) {
	for _, mode := range []string{"commit", "rollback"} {
		t.Run(mode, func(t *testing.T) {
			f := batchTableMode(t, true)
			conn := streamDial(t, f.a, true)
			streamUntil(t, conn, "state")
			before := current(f.a)
			version := int(before["version"].(float64))
			accepted, first, last, updates, applied := 200, version+1, version+2, 1, 2
			if mode == "rollback" {
				if _, err := f.s.db.Exec(`CREATE TEMP TRIGGER stream_batch_abort BEFORE INSERT ON actions WHEN NEW.nonce='ordered-last' BEGIN SELECT RAISE(ABORT,'injected transaction failure'); END;`); err != nil {
					t.Fatal(err)
				}
				accepted, first, last, updates, applied = 500, 0, 0, 0, 0
			}
			inputs := []struct {
				nonce   string
				drive   int
				status  int
				version int
			}{
				{"ordered-first", 1, accepted, first},
				{"short", 1, 400, 0},
				{"ordered-first", 1, accepted, first},
				{"ordered-invalid", 0, 400, 0},
				{"ordered-last", 1, accepted, last},
			}
			began := time.Now()
			for _, input := range inputs {
				streamSend(t, conn, map[string]any{
					"type": "input", "roomId": f.id, "version": version, "nonce": input.nonce,
					"action": map[string]any{"drive": input.drive},
				})
			}
			packets, stats := unchangedReader(t, conn), &unchangedStats{}
			for _, input := range inputs {
				ack := unchangedKind(t, packets, stats, "ack")
				if ack["nonce"] != input.nonce || unchangedInteger(t, ack["status"]) != input.status {
					t.Errorf("expected %s status %d, received %v", input.nonce, input.status, ack)
				}
				if input.status == 200 {
					if ack["durable"] != true || ack["error"] != nil || unchangedInteger(t, ack["version"]) != input.version {
						t.Errorf("invalid committed receipt %v", ack)
					}
				} else if ack["durable"] != false || ack["version"] != nil || ack["error"] == nil {
					t.Errorf("invalid rejection %v", ack)
				}
			}
			elapsed := time.Since(began).Microseconds()
			var writes, entries int
			if err := f.s.db.QueryRow("SELECT updates FROM batch_counts").Scan(&writes); err != nil {
				t.Fatal(err)
			}
			if err := f.s.db.QueryRow("SELECT COUNT(*) FROM actions WHERE room_id=? AND nonce LIKE 'ordered-%'", f.id).Scan(&entries); err != nil {
				t.Fatal(err)
			}
			after := current(f.a)
			count := realtimeData(t, after).Inputs[0]
			t.Logf("acknowledgements=%d inputToLastAckUs=%d snapshotWrites=%d journalEntries=%d applied=%d", stats.Acks, elapsed, writes, entries, count)
			if writes != updates || entries != applied || count != applied || int(after["version"].(float64)) != version+applied {
				t.Fatalf("expected %d transaction writes and %d accepted commands", updates, applied)
			}
		})
	}
}
