package server

import "testing"

func TestAdminSpectatesLockedRoomsWithPublicVisibilityE2E(t *testing.T) {
	s, ts, root := adminServer(t)
	a, b, ordinary := newClient(t, ts.URL), newClient(t, ts.URL), newClient(t, ts.URL)
	a.register("管理观战房主")
	b.register("管理观战玩家")
	ordinary.register("普通观战玩家")
	r := a.post("/api/rooms", map[string]any{"name": "管理员免密观战", "kind": "splendor", "capacity": 2, "password": "room-private-secret"}, 201)
	id := r["id"].(string)
	path := "/api/rooms/" + id
	b.post(path, map[string]any{"type": "join", "version": r["version"], "nonce": "admin-watch-join", "password": "room-private-secret"}, 200)
	a.command(current(a), "ready", nil, 200)
	b.command(current(b), "ready", nil, 200)
	a.command(current(a), "start", nil, 200)
	actor := a
	if int(current(a)["game"].(map[string]any)["turn"].(float64)) == 1 {
		actor = b
	}
	actor.command(current(actor), "action", map[string]any{"type": "reserve", "tier": 1}, 200)
	before := current(a)
	ordinary.post(path+"/watch", map[string]any{}, 403)
	ordinary.post("/api/admin/rooms/"+id+"/watch", map[string]any{}, 403)
	newClient(t, ts.URL).post("/api/admin/rooms/"+id+"/watch", map[string]any{}, 401)
	root.post("/api/admin/rooms/"+id+"/watch", map[string]any{}, 200)
	view := current(root)
	if view["spectating"] != true || int(view["you"].(float64)) != -1 || len(view["seats"].([]any)) != 2 {
		t.Fatal("admin observer gained a participant seat")
	}
	for _, player := range view["game"].(map[string]any)["splendor"].(map[string]any)["players"].([]any) {
		if _, exists := player.(map[string]any)["reserved"]; exists {
			t.Fatal("admin observer received private cards")
		}
	}
	root.command(view, "action", map[string]any{"type": "reserve", "tier": 1}, 400)
	if current(a)["version"] != before["version"] || current(a)["turnDeadline"] != before["turnDeadline"] {
		t.Fatal("admin observing changed the match clock or version")
	}
	root.post(path+"/watch", map[string]any{"leave": true}, 200)
	root.post("/api/admin/games/splendor", map[string]bool{"enabled": false}, 200)
	root.post("/api/admin/rooms/"+id+"/watch", map[string]any{}, 200)
	c, d := newClient(t, ts.URL), newClient(t, ts.URL)
	c.register("切换观战房主")
	d.register("切换观战玩家")
	other := startRoom(t, c, d, "rail")
	otherID := other["id"].(string)
	if _, err := s.db.Exec("CREATE TRIGGER fail_admin_watch BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'admin watch rollback'); END"); err != nil {
		t.Fatal(err)
	}
	root.post("/api/admin/rooms/"+otherID+"/watch", map[string]any{}, 500)
	if current(root)["id"] != id {
		t.Fatal("failed observation switch lost the original room")
	}
	if _, err := s.db.Exec("DROP TRIGGER fail_admin_watch"); err != nil {
		t.Fatal(err)
	}
	root.post("/api/admin/rooms/"+otherID+"/watch", map[string]any{}, 200)
	if current(root)["id"] != otherID || int(current(a)["spectatorCount"].(float64)) != 0 {
		t.Fatal("admin observer remained in multiple rooms")
	}
	var audits int
	if err := s.db.QueryRow("SELECT count(*) FROM admin_audit WHERE action='room_watched' AND target=?", id).Scan(&audits); err != nil || audits < 1 {
		t.Fatal("admin observing was not audited", err)
	}
	platformExecutionEvidence(t, map[string]any{"passed": true, "lockedRoomBypass": true, "unpublishedRoomAllowed": true, "ordinaryStillRequiresPassword": true, "privateCardsHidden": true, "auditRows": audits})
}
