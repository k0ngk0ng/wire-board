import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { classicVehicles, isModernCar } from "../web/classic-catalog.ts";
import { classicSeatColor } from "../web/classic-minimap.ts";
import { paintChoices, vehiclePaint } from "../web/vehicle-paint.ts";

test("mainstream finishes are per-seat, repeatable and independent of map colors", () => {
  const ids = ["seat", "white", "black", "silver", "red", "blue", "yellow", "orange", "green", "purple"];
  assert.deepEqual(
    paintChoices.map((c) => c.id),
    ids,
  );
  assert.equal(new Set(ids.slice(1).map((id) => vehiclePaint(id, 0))).size, 9);
  for (let i = 0; i < 8; i++) {
    for (const key of [undefined, "bad", "seat"]) assert.equal(vehiclePaint(key, i), classicSeatColor(i));
    for (const key of ids.slice(1)) assert.equal(vehiclePaint(key, i), vehiclePaint(key, 0));
  }
});

test("waiting-room paint previews use small registered WebPs without full car geometry", () => {
  const root = new URL("../assets/public/racing/v3/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", root)));
  for (const { id, paintKey } of classicVehicles) {
    if (isModernCar(id)) continue;
    const path = "previews/paint/" + id + ".webp";
    const b = readFileSync(new URL(path, root));
    const digest = createHash("sha256").update(b).digest("hex");
    assert.equal(paintKey, "bga/racing/" + digest + ".webp");
    assert.equal(manifest.assets.find((r) => r.path === path).sha256, digest);
    assert.equal(b.toString("ascii", 8, 12), "WEBP");
    assert(b.length <= 40000);
  }
});
