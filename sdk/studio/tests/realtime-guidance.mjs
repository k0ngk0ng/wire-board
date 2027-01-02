import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const files = JSON.parse(
  execFileSync(
    "python3",
    [
      "-c",
      "import json; from sdk.studio.catalog import starter_files; print(json.dumps({key:value.decode() for key,value in starter_files('realtime').items()}))",
    ],
    { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
  ),
);
for (const source of ["blank", "turnbased"]) {
  const shared = JSON.parse(execFileSync("python3", ["-c", "import json; from sdk.studio.catalog import starter_files; print(json.dumps({key:value.decode() for key,value in starter_files('" + source + "').items()}))"], { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }));
  assert.ok(shared["SKILL.md"], source + " 缺少通用开发 skill");
  for (const phrase of ["先写测试", "定点", "托管", "静音", "当前工程", "审核", "可重复", "最多一个子代理"])
    assert.ok(shared["SKILL.md"].includes(phrase), source + ":" + phrase);
  assert.ok(shared["AGENTS.md"].includes("SKILL.md"));
}
assert.ok(files["SKILL.md"], "即时工程必须随包携带同步与流畅度 skill");
for (const phrase of [
  "本地完整规则",
  "权威",
  "原生输入",
  "快慢",
  "审核",
  "摘要",
  "规则服务器、浏览器及验收克隆合计使用同一个 2 核上限",
  "不得给浏览器另加 CPU 预算",
])
  assert.ok(files["SKILL.md"].includes(phrase), phrase);
assert.ok(files["AGENTS.md"].includes("SKILL.md"));
assert.ok(files["rules/realtime.md"].includes("SKILL.md"));
assert.ok(files["games/realtime/server/client.go"], "即时起点须包含同源本地规则实现");
assert.ok(files["games/realtime/server/prediction_test.go"], "即时起点须保留重演验证");
assert.ok(Object.keys(files).some((name) => name.startsWith("games/realtime/web/") && name.endsWith(".test.ts")), "即时起点须随包携带客户端契约测试");
const output = await build({
  entryPoints: [resolve(root, "web/src/studio/project.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  logLevel: "silent",
});
const { promptFor } = await import(
  "data:text/javascript;base64," + Buffer.from(output.outputFiles[0].contents).toString("base64")
);
const spec = {
  source: "realtime",
  id: "realtime",
  title: "即时测试",
  version: "1.0.0",
  players: [2],
  api: 1,
  protocol: 1,
  guide: "移动",
  options: {},
};
for (const intent of ["develop", "fix", "test"]) {
  const prompt = promptFor({ spec, files, selected: "studio.json" }, "调整动作", "", intent, "");
  assert.match(prompt, /SKILL\.md/);
  assert.match(prompt, /原生输入/);
  assert.match(prompt, /流畅度/);
}
const turnbased = promptFor({ spec: { ...spec, source: "turnbased" }, files: {}, selected: "studio.json" }, "调整规则", "", "develop", "");
assert.doesNotMatch(turnbased, /即时游戏必须/);
const contract = readFileSync(resolve(root, "sdk/studio/starters/realtime/SKILL.md"), "utf8");
const general = readFileSync(resolve(root, "sdk/studio/starters/SKILL.md"), "utf8");
assert.equal(files["SKILL.md"], general.trimEnd() + "\n\n" + contract.replace(/^---\n[\s\S]*?\n---\n+/, "").trimStart());
assert.equal((files["SKILL.md"].match(/^name:/gm) ?? []).length, 1);
console.log(JSON.stringify({ passed: true, template: "realtime", prompts: 3, skill: true }));
