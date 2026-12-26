import test from "node:test";
import assert from "node:assert/strict";
import { initial, move } from "./rules.mjs";

test("按席位轮流取石，先取完者获胜", () => {
  const first = initial();
  assert.throws(() => move(first, 1, 1));
  assert.throws(() => move(first, 0, 3));
  assert.throws(() => move(first, 0, 1.5));
  let state = first;
  for (const n of [2, 2, 2, 2]) state = move(state, state.turn, n);
  assert.equal(state.left, 1);
  assert.throws(() => move(state, state.turn, 2));
  state = move(state, 0, 1);
  assert.equal(state.winner, 0);
  assert.throws(() => move(state, 1, 1));
  assert.deepEqual(first, initial());
});
