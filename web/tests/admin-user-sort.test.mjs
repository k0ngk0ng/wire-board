import test from "node:test";
import assert from "node:assert/strict";
import { sortAdminUsers } from "../src/admin/user-sort.ts";

test("sortAdminUsers places online users before offline and sorts each group by registration time descending", () => {
  const input = [
    { id: "u1", name: "Alice", online: false, createdAt: 500 },
    { id: "u2", name: "Zoe", online: true, createdAt: 100 },
    { id: "u3", name: "Bob", online: false, createdAt: 200 },
    { id: "u4", name: "Aaron", online: true, createdAt: 300 },
    { id: "u5", name: "Carl", online: true, createdAt: 300 },
    { id: "u6", name: "Dave", online: false, createdAt: 500 },
  ];
  const snapshot = input.map((u) => u.id);
  const sorted = sortAdminUsers(input);
  assert.deepEqual(
    sorted.map((u) => u.id),
    ["u4", "u5", "u2", "u1", "u6", "u3"],
  );
  assert.deepEqual(
    input.map((u) => u.id),
    snapshot,
  );
});
