import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const input = path.resolve(root, process.argv[2] ?? ".local/runemaster/verification/browser-cdn-fullscreen/phone-portrait-fullscreen.png");
const output = path.join(root, ".local/runemaster/verification/letterbox");
await mkdir(output, { recursive: true });
const dimensions = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", input], { encoding: "utf8" }).trim().split(",").map(Number);
const [width, height] = dimensions;
assert.ok(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0);
const pixels = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", input, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: width * height * 4 });
const stageWidth = Math.min(width, Math.floor(height * 2 / 3));
const stageHeight = Math.round(stageWidth * 3 / 2);
const horizontal = Math.floor((width - stageWidth) / 2);
const vertical = Math.floor((height - stageHeight) / 2);
const coordinates = [];
if (vertical >= 6) {
  for (const x of [Math.round(width / 4), Math.round(width / 2), Math.round(width * 3 / 4)]) {
    coordinates.push({ x, y: Math.floor(vertical / 3) }, { x, y: height - 1 - Math.floor(vertical / 3) });
  }
}
if (horizontal >= 6) {
  for (const y of [Math.round(height / 4), Math.round(height / 2), Math.round(height * 3 / 4)]) {
    coordinates.push({ x: Math.floor(horizontal / 3), y }, { x: width - 1 - Math.floor(horizontal / 3), y });
  }
}
const samples = coordinates.map(point => {
  const offset = (point.y * width + point.x) * 3;
  const rgb = [...pixels.subarray(offset, offset + 3)];
  return { ...point, rgb, dark: rgb.every(channel => channel <= 32) };
});
const report = {
  passed: samples.every(sample => sample.dark),
  scope: "Rendered fullscreen pixels outside the centered original 2:3 stage",
  screenshot: path.relative(root, input),
  dimensions: { width, height },
  expectedStage: { x: horizontal, y: vertical, width: stageWidth, height: stageHeight },
  channelUpperBound: 32,
  samples,
};
await writeFile(path.join(output, path.basename(input, path.extname(input)) + ".json"), JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
assert.equal(report.passed, true, "Fullscreen outside the original stage must use the game's dark background");
