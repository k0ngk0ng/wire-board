import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { strToU8, zipSync } from "../../../web/node_modules/fflate/esm/index.mjs";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
const workspace = dirname(resolve(root, common));
const task = resolve(process.env.KAKUTOU_LATENCY_ROOT ?? join(workspace, ".local/kakutou/latency"));
assert.equal(task, join(workspace, ".local/kakutou/latency"));
const generation = process.argv[2] ?? "v2";
assert.match(generation, /^v[1-9][0-9]*$/);
const output = join(task, "tmp/fluency-fixtures", generation);
mkdirSync(output, { recursive: true });
mkdirSync(join(task, "evidence"), { recursive: true });
const command = [
  "import base64,json",
  "from pathlib import Path",
  "from sdk.studio.catalog import starter_files,ROOT",
  "files=starter_files('realtime')",
  "files['LICENSE']=(ROOT/'LICENSE').read_bytes()",
  "files['docs/THIRD_PARTY.md']=(ROOT/'docs/THIRD_PARTY.md').read_bytes()",
  "files['web/src/game-api/module.ts']=(ROOT/'web/src/game-api/module.ts').read_bytes()",
  "files.update({path.relative_to(ROOT).as_posix():path.read_bytes() for path in (ROOT/'internal/gameapi').glob('*.go') if not path.name.endswith('_test.go')})",
  "print(json.dumps({name:base64.b64encode(body).decode() for name,body in files.items()}))",
].join("\n");
const source = JSON.parse(execFileSync("python3", ["-c", command], { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, encoding: "utf8", maxBuffer: 4194304 }));
const files = Object.fromEntries(Object.entries(source).map(([name, body]) => [name, new Uint8Array(Buffer.from(body, "base64"))]));
const modulePath = "games/realtime/web/module.tsx";
const original = new TextDecoder().decode(files[modulePath]);
const input = "scene?.input(buttons(), now());";
const paint = "paintRace(canvas.current, view, seat);";
const sampleEnd = "    if (scene?.view) setPicture(scene.view);";
const enabled = "setEnabled(running && active() && scene.predicting && !view?.finished);";
assert.equal(original.split(input).length, 2);
assert.equal(original.split(paint).length, 2);
assert.equal(original.split(sampleEnd).length, 2);
assert.equal(original.split(enabled).length, 2);
assert.match(new TextDecoder().decode(files["games/realtime/server/module.go"]), /Position:\s*\[2\]int\{10000, 10000\}/);
const scenario = JSON.parse(readFileSync(join(root, "sdk/studio/starters/realtime/fluency.json"), "utf8"));

function verify(path, bytes) {
  if (existsSync(path)) {
    assert.equal(createHash("sha256").update(readFileSync(path)).digest("hex"), createHash("sha256").update(bytes).digest("hex"), "同版本验证原包不可覆写，请使用新的generation目录");
    return true;
  }
  return false;
}

function save(path, bytes) {
  if (verify(path, bytes)) return;
  const temporary = path + ".pending";
  writeFileSync(temporary, bytes);
  renameSync(temporary, path);
}

function trialModule(defect) {
  const body = defect === "disabled" ? "trialBlockedUntil.current = now() + 100;" : 'void latest.current.command("sync", {});';
  let altered = original.replace(sampleEnd, sampleEnd + '\n    if (buttons() && latest.current.room.seats.some((entry, index) => index !== latest.current.room.you && entry.autoPlay)) {\n      setTimeout(() => {\n        if (sceneRef.current !== scene) return;\n        ' + body + '\n      }, 170);\n    }');
  if (defect === "disabled") {
    altered = altered.replace("  const canvas = useRef", "  const trialBlockedUntil = useRef(0);\n  const canvas = useRef");
    altered = altered.replace(enabled, "setEnabled(running && active() && scene.predicting && !view?.finished && now() >= trialBlockedUntil.current);");
  }
  return altered;
}

const variants = [
  { file: "normal.zip", id: "fluency_normal", title: "连续输入验证", module: original, mutation: "原始连续方向模板，同源完整规则和真实本席像素移动" },
  { file: "broken-input.zip", id: "fluency_broken_input", title: "输入失效验证", module: original.replace(input, "scene?.input(0, now(), true);"), mutation: "原生方向事件统一变为中立输入；ACK、AI和世界照常推进" },
  { file: "idle-phase.zip", id: "fluency_idle_phase", title: "空闲相位验证", module: original.replace(input, "scene?.input(0, now(), true);").replace(paint, 'paintRace(canvas.current, view, seat, Math.floor(view.frame / 27) % 2 === 0 ? "#f5bf4f" : "#e879a8");'), mutation: "方向被变为中立输入；初图相同，空闲年龄按27逻辑帧改变本席颜色，控制世界有同样变化" },
  { file: "unstable-response.zip", id: "fluency_unstable_response", title: "响应区域稳定性验证", module: original.replace(paint, 'paintRace(canvas.current, view, seat, view.frame % 2 === 0 ? "#f5bf4f" : "#e879a8");'), mutation: "保留真实方向输入，空闲时本席颜色每逻辑帧变化，使因果响应区域持续不稳定" },
  { file: "trial-disabled.zip", id: "fluency_trial_disabled", title: "响应后失能验证", module: trialModule("disabled"), mutation: "保留真实方向输入；仅另一席位已托管时，输入170ms后使控件失能100ms，双真人连续窗口不触发", trial: { defect: "disabled", afterInputMS: 170, disabledForMS: 100, affectsOnlyOtherSeatAutomated: true } },
  { file: "trial-recovery.zip", id: "fluency_trial_recovery", title: "响应后恢复验证", module: trialModule("recovery"), mutation: "保留真实方向输入；仅另一席位已托管时，输入170ms后调用实际同步恢复命令，双真人连续窗口不触发", trial: { defect: "recovery", afterInputMS: 170, affectsOnlyOtherSeatAutomated: true } },
];
const fixtures = [];
const targets = [];
for (const variant of variants) {
  const spec = {
    id: variant.id,
    source: "realtime",
    title: variant.title,
    version: "1.0.0",
    api: 1,
    protocol: 1,
    license: "MITNC-1.0",
    players: [2],
    prediction: true,
    description: "两名玩家按住方向移动，先到100者获胜。",
    guide: "从10出发，按住左右方向键或触屏方向按钮移动；先到100者获胜。",
    options: {},
    fluency: scenario,
  };
  const project = { ...files, [modulePath]: strToU8(variant.module), "studio.json": strToU8(JSON.stringify(spec, null, 2) + "\n") };
  const archive = zipSync(Object.fromEntries(Object.keys(project).sort().map((name) => [name, [project[name], { mtime: new Date("1980-01-01T00:00:00.000Z") }]])), { level: 9 });
  targets.push({ path: join(output, variant.file), bytes: archive });
  fixtures.push({ file: variant.file, bytes: archive.length, sha256: createHash("sha256").update(archive).digest("hex"), files: Object.keys(project).length, mutation: variant.mutation, module: createHash("sha256").update(variant.module).digest("hex"), ...variant.trial });
}
const manifest = { revision: 1, root: "tmp/fluency-fixtures/" + generation, scenario, fixtures };
targets.push({ path: join(task, "evidence/fluency-fixtures-" + generation + ".json"), bytes: JSON.stringify(manifest, null, 2) + "\n" });
for (const target of targets) verify(target.path, target.bytes);
for (const target of targets) save(target.path, target.bytes);
process.stdout.write(JSON.stringify({ output, fixtures }) + "\n");
