import test from "node:test";
import assert from "node:assert/strict";
import { paintRace } from "./paint";
import type { RaceView } from "./scene";

function surface() {
  const rectangles: { color: string; x: number; y: number; width: number; height: number }[] = [];
  const context = {
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    fillText() {},
    fillRect(x: number, y: number, width: number, height: number) {
      rectangles.push({ color: this.fillStyle, x, y, width, height });
    },
  };
  const canvas = { width: 512, height: 200, getContext: () => context } as unknown as HTMLCanvasElement;
  return { canvas, rectangles };
}

function world(frame = 0): RaceView {
  return { epoch: "race", frame, position: [10000, 10000], buttons: [0, 0], applied: [0, 0], canInput: true, finished: false, winners: [] };
}

test("the real canvas actor position comes directly from fixed point rule output", () => {
  const { canvas, rectangles } = surface();
  paintRace(canvas, world(), 0);
  assert.ok(rectangles.some((row) => row.color === "#f5bf4f" && Math.round(row.x * 1000) === 62400 && row.y === 44));
  const moved = world(1);
  moved.position[0] = 10100;
  rectangles.length = 0;
  paintRace(canvas, moved, 0);
  const body = rectangles.find((row) => row.color === "#f5bf4f" && row.y === 44)!;
  assert.equal(Math.round(body.x * 1000), 62864);
});

test("the local response region stays unchanged while a remote actor and world clock advance", () => {
  const { canvas, rectangles } = surface();
  const local = () => rectangles.filter((row) => row.y >= 38 && row.y < 72 && row.x >= 50 && row.x < 94);
  paintRace(canvas, world(), 0);
  const before = structuredClone(local());
  rectangles.length = 0;
  const next = world(30);
  next.position[1] = 13000;
  paintRace(canvas, next, 0);
  assert.deepEqual(local(), before);
});

test("each participant is drawn in the same isolated local response lane", () => {
  const { canvas, rectangles } = surface();
  const state = world();
  state.position = [30000, 10000];
  paintRace(canvas, state, 1);
  const localBody = rectangles.find((row) => row.color === "#f5bf4f" && row.y === 44)!;
  assert.equal(Math.round(localBody.x * 1000), 62400);
});

test("display palette changes preserve the exact rule-driven actor geometry", () => {
  const { canvas, rectangles } = surface();
  paintRace(canvas, world(), 0, "#e879a8");
  const actor = rectangles.find((row) => row.color === "#e879a8")!;
  assert.equal(Math.round(actor.x * 1000), 62400);
  assert.deepEqual([actor.y, actor.width, actor.height], [44, 16, 20]);
});
