import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const [folder, platform] = process.argv.slice(2);
const report = JSON.parse(await readFile(join(folder, "ui.json"), "utf8"));
assert.equal(report.platform, platform);
assert.ok(
  report.created &&
    report.edited &&
    report.prompt &&
    report.external &&
    report.board,
);
assert.equal(report.version, 2);
assert.equal(report.templates, 43);
assert.equal(report.center, true);
assert.equal(report.savedSettings, true);
assert.ok(
  report.openWith.includes(platform === "macos" ? "Finder" : "文件资源管理器"),
);
assert.ok(report.toolsSafe);
for (const name of [
  "fileGroups",
  "toggleAI",
  "changedOnly",
  "normalCheck",
  "firstRun",
  "back",
  "validations",
  "blankProject",
  "localOnly",
  "templateChoice",
  "toolSelection",
])
  assert.equal(report[name], true, name);
for (const name of ["skip", "afterSkip", "afterCreate", "upgrade"]) {
  const result = JSON.parse(
    await readFile(join(folder, name + ".json"), "utf8"),
  );
  assert.equal(result.passed, true, name);
  assert.equal(result.platform, platform);
}
for (const name of [
  "welcome",
  "details",
  "tools",
  "blank",
  "home",
  "center",
  "editor",
  "compact",
  "checking",
  "game",
]) {
  const data = await readFile(join(folder, name + ".png"));
  assert.equal(data.toString("ascii", 1, 4), "PNG");
  assert.ok(data.readUInt32BE(16) >= 850 && data.readUInt32BE(20) >= 550);
  assert.ok(data.length > 16000);
}
console.log(JSON.stringify(report));
