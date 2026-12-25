package runemaster_test

import (
	"fmt"
	"reflect"
	"testing"
)

func TestRuneMasterHTTPNewRoomDefaults(t *testing.T) {
	table := runeNewHTTPTable(t, false)
	owner := table.owner
	owner.request("POST", "/api/rooms", map[string]any{"kind": "runemaster", "name": "默认难度验收", "capacity": 1}, 201)
	options := owner.room()["options"].(map[string]any)
	if options["difficulty"] != "normal" || runeHTTPNumber(options["target"]) != 5000 {
		t.Fatal("new room did not use requested defaults", options)
	}
	owner.command("start", nil, 200)
	data := runeHTTPData(owner.room())
	if data["difficulty"] != "normal" || runeHTTPNumber(data["target"]) != 5000 {
		t.Fatal("start lost defaults", data)
	}
	table.restart()
	restored := runeHTTPData(owner.room())
	if restored["difficulty"] != "normal" || runeHTTPNumber(restored["target"]) != 5000 {
		t.Fatal("SQLite restart lost defaults", restored)
	}
	table.verifyReplay()
}

func TestRuneMasterHTTPConfiguredTargetDifficultySaveAndRestart(t *testing.T) {
	for _, mode := range []string{"easy", "normal", "hard"} {
		t.Run(mode, func(t *testing.T) {
			table := runeNewHTTPTable(t, true)
			owner := table.owner
			for _, options := range []map[string]any{{"target": 99}, {"target": 1000001}, {"difficulty": "medium"}, {"difficulty": mode, "seed": 1}} {
				owner.request("POST", "/api/rooms", map[string]any{"kind": "runemaster", "name": "无效符文配置", "capacity": 1, "options": options}, 400)
				if owner.state()["room"] != nil {
					t.Fatal("invalid options left an active room")
				}
			}
			options := map[string]any{"difficulty": mode, "target": 12345}
			owner.request("POST", "/api/rooms", map[string]any{"kind": "runemaster", "name": "自定目标验收", "capacity": 1, "options": options}, 201)
			waiting := owner.room()
			if waiting["options"].(map[string]any)["difficulty"] != mode || runeHTTPNumber(waiting["options"].(map[string]any)["target"]) != 12345 {
				t.Fatal("configured target absent from waiting room", waiting["options"])
			}
			table.restart()
			if !reflect.DeepEqual(waiting["options"], owner.room()["options"]) {
				t.Fatal("waiting room lost configured rules across SQLite restart")
			}
			owner.command("options", map[string]any{"options": map[string]any{"difficulty": mode, "target": 12346}}, 200)
			owner.command("start", nil, 200)
			table.releaseLoading()
			initial := runeHTTPData(owner.room())
			limit := 3
			if mode == "hard" {
				limit = 1
			}
			if initial["difficulty"] != mode || runeHTTPNumber(initial["target"]) != 12346 || runeHTTPNumber(initial["continueLimit"]) != limit || runeHTTPNumber(initial["lives"]) != limit || runeHTTPNumber(initial["initialSpirit"]) != 15 || runeHTTPNumber(initial["stormStart"]) != 50 {
				t.Fatal("normal start did not use room options", initial)
			}
			id := owner.room()["id"].(string)
			table.observer.request("POST", "/api/rooms/"+id+"/watch", map[string]any{}, 200)
			table.observer.command("action", map[string]any{"action": runeHTTPFields(initial, "restart", 0, 0)}, 400)
			if !reflect.DeepEqual(initial, runeHTTPData(owner.room())) {
				t.Fatal("observer restarted another player's challenge")
			}
			owner.command("action", map[string]any{"action": runeHTTPFields(initial, "hint", 0, 0)}, 200)
			before := runeHTTPData(owner.room())
			if runeHTTPNumber(before["spirit"]) != 15 || runeHTTPNumber(before["target"]) != 12346 {
				t.Fatal("configured hint changed spirit or target")
			}
			owner.command("save", nil, 200)
			if owner.state()["room"] != nil {
				t.Fatal("configured save did not release seat")
			}
			table.restart()
			owner.request("POST", "/api/saves/"+id+"/resume", map[string]any{}, 200)
			after := runeHTTPData(owner.room())
			for _, key := range []string{"board", "score", "spirit", "target", "difficulty", "lives", "continueLimit", "initialSpirit", "stormStart", "moves"} {
				if !reflect.DeepEqual(before[key], after[key]) {
					t.Fatal("saved custom challenge changed", key)
				}
			}
			table.releaseLoading()
			table.observer.request("POST", "/api/rooms/"+id+"/watch", map[string]any{}, 403)
			owner.command("action", map[string]any{"action": runeHTTPFields(after, "restart", 0, 0)}, 200)
			restarted := runeHTTPData(owner.room())
			if restarted["session"] == after["session"] || restarted["difficulty"] != mode || runeHTTPNumber(restarted["target"]) != 12346 || runeHTTPNumber(restarted["spirit"]) != 15 || runeHTTPNumber(restarted["lives"]) != limit || runeHTTPNumber(restarted["moves"]) != 0 || runeHTTPNumber(restarted["score"]) != 0 {
				t.Fatal("HTTP restart failed to restore configured starting state", restarted)
			}
			owner.command("action", map[string]any{"action": runeHTTPFields(after, "restart", 0, 0)}, 400)
			user := owner.state()["user"].(map[string]any)
			profile := owner.request("GET", "/api/players/"+user["id"].(string), nil, 200)
			rating := profile["rating"].(map[string]any)
			if runeHTTPNumber(rating["played"]) != 0 || runeHTTPNumber(rating["points"]) != 1000 {
				t.Fatal("restart changed competitive rating", fmt.Sprint(rating))
			}
			table.verifyReplay()
		})
	}
}
