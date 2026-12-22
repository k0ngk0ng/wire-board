import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const reference = path.join(root, ".local/runemaster/research/reference-screenshots/9.png");
const imageRoot = path.join(root, "games/runemaster/assets/public/runemaster/images");
const output = path.join(root, ".local/runemaster/verification");
await mkdir(output, { recursive: true });

function decode(file, scale) {
  const args = ["-hide_banner", "-loglevel", "error", "-i", file];
  if (scale) args.push("-vf", `scale=${scale}`);
  return execFileSync("ffmpeg", [...args, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 16000000 });
}

function fittedError(samples) {
  let cross = 0;
  let norm = 0;
  let targetNorm = 0;
  for (const [source, target] of samples) {
    for (let channel = 0; channel < 3; channel += 1) {
      cross += source[channel] * target[channel];
      norm += source[channel] * source[channel];
      targetNorm += target[channel] * target[channel];
    }
  }
  return {
    meanSquaredErrorTimes10000: Math.round((targetNorm - cross * cross / norm) * 10000 / (samples.length * 3)),
    exposureTimes10000: Math.round(cross * 10000 / norm),
  };
}

const screenshot = decode(reference);
const original = decode(path.join(imageRoot, "in_game_ui_bg.webp"), "320:480");
const added = decode(path.join(imageRoot, "easy_ui_down.webp"), "320:51");
const results = [];
for (const mode of ["original-wood", "added-gold-footer"]) {
  const samples = [];
  for (let y = 450; y < 475; y += 2) {
    for (let x = 90; x < 230; x += 2) {
      const position = (y * 320 + x) * 4;
      const source = [...original.subarray(position, position + 3)];
      if (mode === "added-gold-footer") {
        const overlay = ((y - 429) * 320 + x) * 4;
        const alpha = added[overlay + 3] / 255;
        for (let channel = 0; channel < 3; channel += 1) source[channel] = added[overlay + channel] * alpha + source[channel] * (1 - alpha);
      }
      const target = ((y + 6) * 320 + x) * 4;
      samples.push([source, screenshot.subarray(target, target + 3)]);
    }
  }
  results.push({ mode, ...fittedError(samples) });
}
assert.ok(results[0].meanSquaredErrorTimes10000 < results[1].meanSquaredErrorTimes10000);
const report = {
  passed: true,
  scope: "Classic mode reference pixels in its unobscured lower central board area",
  reference: path.relative(root, reference),
  referenceSHA256: createHash("sha256").update(await readFile(reference)).digest("hex"),
  sourceWidth: 320,
  sourceHeight: 490,
  hudTopOffsetPx: 6,
  sampling: { x: [90, 230], y: [450, 475], pixelStep: 2 },
  method: "RGBA decode, original background versus source-over gold frame, least-squares single exposure coefficient",
  results,
  conclusion: "The original background supplies the classic wood footer. The additional gold frame does not match the reference.",
};
await writeFile(path.join(output, "classic-layout-reference.json"), JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
