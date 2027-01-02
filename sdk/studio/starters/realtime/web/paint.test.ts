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

test("paint requests readback-friendly canvas context and caches static text across frames", () => {
  let contextOptions: unknown;
  const layerTexts: string[] = [];
  const mainTexts: string[] = [];
  let drawImages = 0;
  const makeContext = (texts: string[]) => ({
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    fillText(text: string) {
      texts.push(text);
    },
    fillRect() {},
    drawImage() {
      drawImages++;
    },
  });
  const layerContext = makeContext(layerTexts);
  const mainContext = makeContext(mainTexts);
  const mainCanvas = {
    width: 512,
    height: 200,
    getContext(kind: string, options?: unknown) {
      assert.equal(kind, "2d");
      contextOptions = options;
      return mainContext;
    },
  } as unknown as HTMLCanvasElement;
  const priorDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement(tag: string) {
      assert.equal(tag, "canvas");
      return { width: 0, height: 0, getContext: () => layerContext };
    },
  };
  try {
    const first = world(0);
    paintRace(mainCanvas, first, 0);
    assert.deepEqual(contextOptions, { alpha: false, willReadFrequently: true });
    assert.equal(drawImages, 1);
    assert.equal(mainTexts.length, 0);
    assert.equal(layerTexts.length, 4);
    const second = world(1);
    second.position[0] = 10100;
    paintRace(mainCanvas, second, 0);
    assert.equal(drawImages, 2);
    assert.equal(layerTexts.length, 4);
    const scored = world(10);
    scored.position[0] = 11000;
    paintRace(mainCanvas, scored, 0);
    assert.equal(drawImages, 3);
    assert.equal(layerTexts.length, 5);
    assert.equal(layerTexts.at(-1), "11 / 100");
    paintRace(mainCanvas, scored, 1);
    assert.equal(drawImages, 4);
    assert.equal(layerTexts.length, 9);
  } finally {
    if (priorDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = priorDocument;
  }
});

test("paint uses narrow dirty-rect drawImage when only actor positions change", () => {
  const calls: number[][] = [];
  const makeContext = () => ({
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    fillText() {},
    fillRect() {},
    drawImage(...args: unknown[]) {
      calls.push(args.slice(1).map(Number));
    },
  });
  const layerContext = makeContext();
  const mainContext = makeContext();
  const mainCanvas = {
    width: 512,
    height: 200,
    getContext: () => mainContext,
  } as unknown as HTMLCanvasElement;
  const priorDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => layerContext }),
  };
  try {
    const first = world(0);
    paintRace(mainCanvas, first, 0);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [0, 0]);
    const moved = world(1);
    moved.position[0] = 10100;
    paintRace(mainCanvas, moved, 0);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].length, 8);
    assert.ok(calls[1][2] <= 32 && calls[1][3] <= 32, "expected narrow single-actor dirty rect, got " + JSON.stringify(calls[1]));
    const scored = world(10);
    scored.position[0] = 11000;
    paintRace(mainCanvas, scored, 0);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], [0, 0]);
  } finally {
    if (priorDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = priorDocument;
  }
});
