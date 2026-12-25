import test from "node:test";
import assert from "node:assert/strict";
import { sortAdminUsers } from "../src/admin/user-sort.ts";

test("sortAdminUsers places online users before offline and sorts each group by most recent activity without mutating the response", () => {
  const input = [
    { id: "u1", name: "Alice", lastSeen: 350, online: false, createdAt: 500 },
    { id: "u2", name: "Zoe", lastSeen: 200, online: true, createdAt: 100 },
    { id: "u3", name: "Bob", lastSeen: 450, online: false, createdAt: 200 },
    { id: "u4", name: "Aaron", lastSeen: 100, online: true, createdAt: 300 },
    { id: "u5", name: "Carl", lastSeen: 100, online: true, createdAt: 300 },
    { id: "u6", name: "Dave", lastSeen: 0, online: false, createdAt: 500 },
  ];
  const snapshot = input.map((u) => u.id);
  const sorted = sortAdminUsers(input);
  assert.deepEqual(
    sorted.map((u) => u.id),
    ["u2", "u4", "u5", "u3", "u1", "u6"],
  );
  assert.deepEqual(
    input.map((u) => u.id),
    snapshot,
  );
});

test("missing activity sorts last in its group and ties keep the server order", () => {
  const users = [
    { id: "unseen", online: false, createdAt: 700 },
    { id: "older", online: false, lastSeen: 10, createdAt: 100 },
    { id: "current", online: true, lastSeen: 0 },
    { id: "newer", online: false, lastSeen: 10, createdAt: 600 },
    { id: "zero", online: false, lastSeen: 0 },
  ];
  assert.deepEqual(
    sortAdminUsers(users).map((user) => user.id),
    ["current", "older", "newer", "unseen", "zero"],
  );
});
