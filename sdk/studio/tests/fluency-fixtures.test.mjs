import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { unzipSync, strFromU8 } from "../../../web/node_modules/fflate/esm/index.mjs";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
const base = dirname(resolve(root, common));
const task = process.env.KAKUTOU_LATENCY_ROOT ?? join(base, ".local/kakutou/latency");
let serial = 0;

function fixtures(action) {
  const generation = "v" + Date.now() + process.pid + ++serial;
  const reportPath = join(task, "evidence/fluency-fixtures-" + generation + ".json");
  const run = () => execFileSync("node", [join(root, "sdk/studio/tests/fluency-fixtures.mjs"), generation], { cwd: root, env: { ...process.env, KAKUTOU_LATENCY_ROOT: task }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    run();
    const report = JSON.parse(readFileSync(reportPath));
    const folder = join(task, report.root);
    action({ generation, report, reportPath, folder, run, project(name) {
      const path = join(folder, name + ".zip");
      assert.ok(report.fixtures.some((item) => item.file === name + ".zip"), "missing fixture: " + name);
      return unzipSync(readFileSync(path));
    } });
  } finally {
    rmSync(join(task, "tmp/fluency-fixtures", generation), { recursive: true, force: true });
    rmSync(reportPath, { force: true });
  }
}

function trial(module, { seat = 0, otherAutomated = true, selfAutomated = false, buttons = 1 } = {}) {
  const start = module.indexOf("  const sample = () => {");
  const end = module.indexOf("  const cancel = () => {", start);
  assert.ok(start >= 0 && end > start);
  const enabled = module.match(/setEnabled\((running[^;]+)\);/);
  assert.ok(enabled);
  let clock = 0;
  const pending = [];
  const commands = [];
  const inputs = [];
  const scene = { view: {}, predicting: true, input(...values) { inputs.push(values); } };
  const seats = [{ autoPlay: false }, { autoPlay: false }];
  seats[seat].autoPlay = selfAutomated;
  seats[1 - seat].autoPlay = otherAutomated;
  const sceneRef = { current: scene };
  const trialBlockedUntil = { current: 0 };
  const realm = {
    sceneRef, trialBlockedUntil, running: true, scene, view: {},
    active: () => true, now: () => clock, buttons: () => buttons,
    latest: { current: { room: { you: seat, seats }, command: (...values) => { commands.push(values); return Promise.resolve(); } } },
    setPicture() {}, setTimeout(callback, delay) { pending.push({ callback, at: clock + delay }); },
  };
  const sample = runInNewContext(module.slice(start, end) + ";sample;", realm);
  return {
    commands, inputs, sceneRef,
    get pending() { return pending.length; },
    sample,
    enabled() { return runInNewContext(enabled[1], realm); },
    advance(now) {
      clock = now;
      for (const task of pending.splice(0)) { if (task.at <= now) task.callback(); else pending.push(task); }
    },
  };
}

test("six real raw SDK projects retain one scenario and independent observable defects", () => {
  fixtures(({ report, folder, project }) => {
    assert.deepEqual(report.fixtures.map((item) => item.file), ["normal.zip", "broken-input.zip", "idle-phase.zip", "unstable-response.zip", "trial-disabled.zip", "trial-recovery.zip"]);
    let commonScenario;
    let commonRules;
    const normal = project("normal");
    const identities = new Set();
    for (const row of report.fixtures) {
      const raw = readFileSync(join(folder, row.file));
      assert.equal(createHash("sha256").update(raw).digest("hex"), row.sha256);
      const files = unzipSync(raw);
      const spec = JSON.parse(strFromU8(files["studio.json"]));
      assert.equal(spec.prediction, true);
      assert.equal(spec.fluency.canvas, "canvas");
      assert.equal(spec.fluency.region.height, 6500);
      assert.deepEqual(spec.fluency, JSON.parse(readFileSync(join(root, "sdk/studio/starters/realtime/fluency.json"))));
      assert.equal(spec.fluency.progress, "/game/data/view/frame");
      assert.equal(Object.hasOwn(spec, "expectedPass"), false);
      assert.equal(identities.has(spec.id), false);
      identities.add(spec.id);
      commonScenario ??= JSON.stringify(spec.fluency);
      assert.equal(JSON.stringify(spec.fluency), commonScenario);
      commonRules ??= strFromU8(files["games/realtime/server/module.go"]);
      assert.equal(strFromU8(files["games/realtime/server/module.go"]), commonRules);
      assert.ok(files["games/realtime/web/scene.test.ts"]);
      assert.ok(files["games/realtime/web/paint.test.ts"]);
      for (const name of Object.keys(normal)) if (name !== "studio.json" && name !== "games/realtime/web/module.tsx") assert.deepEqual(files[name], normal[name], row.file + ": " + name);
      const module = strFromU8(files["games/realtime/web/module.tsx"]);
      if (row.file === "normal.zip") assert.match(module, /scene\?\.input\(buttons\(\), now\(\)\)/);
      if (row.file === "broken-input.zip" || row.file === "idle-phase.zip") assert.match(module, /scene\?\.input\(0, now\(\), true\)/);
      if (row.file === "idle-phase.zip") assert.match(module, /Math\.floor\(view\.frame \/ 27\)/);
      if (row.file === "unstable-response.zip") assert.match(module, /view\.frame % 2/);
      if (row.file.startsWith("trial-")) {
        assert.equal(row.afterInputMS, 170);
        assert.equal(row.affectsOnlyOtherSeatAutomated, true);
        assert.equal(row.defect, row.file === "trial-disabled.zip" ? "disabled" : "recovery");
        assert.equal(spec.id, row.file === "trial-disabled.zip" ? "fluency_trial_disabled" : "fluency_trial_recovery");
        assert.match(module, /scene\?\.input\(buttons\(\), now\(\)\)/);
        assert.match(module, /index !== latest\.current\.room\.you && entry\.autoPlay/);
      }
    }
  });
});

test("trial-disabled preserves immediate input and disables only the 170ms through 269ms window", () => {
  fixtures(({ report, project }) => {
    assert.equal(report.fixtures.find((item) => item.file === "trial-disabled.zip")?.disabledForMS, 100);
    const module = strFromU8(project("trial-disabled")["games/realtime/web/module.tsx"]);
    for (const seat of [0, 1]) {
      const state = trial(module, { seat });
      state.sample();
      assert.equal(state.inputs.length, 1);
      assert.equal(state.inputs[0][0], 1);
      assert.equal(state.pending, 1);
      state.advance(169);
      assert.equal(state.enabled(), true);
      state.advance(170);
      assert.equal(state.enabled(), false);
      state.advance(269);
      assert.equal(state.enabled(), false);
      state.advance(270);
      assert.equal(state.enabled(), true);
      assert.equal(state.commands.length, 0);
    }
  });
});

test("trial-recovery issues the actual sync command at 170ms without replacing input or adding a disabled window", () => {
  fixtures(({ project }) => {
    const module = strFromU8(project("trial-recovery")["games/realtime/web/module.tsx"]);
    assert.equal(module.includes("trialBlockedUntil"), false);
    for (const seat of [0, 1]) {
      const state = trial(module, { seat });
      state.sample();
      assert.equal(state.inputs.length, 1);
      state.advance(169);
      assert.equal(state.commands.length, 0);
      state.advance(170);
      assert.equal(state.commands.length, 1);
      assert.equal(state.commands[0][0], "sync");
      assert.equal(JSON.stringify(state.commands[0][1]), "{}");
      assert.equal(state.enabled(), true);
    }
  });
});

test("trial defects do not trigger in continuous two-human play, self-only automation or zero input", () => {
  fixtures(({ project }) => {
    for (const name of ["trial-disabled", "trial-recovery"]) {
      const module = strFromU8(project(name)["games/realtime/web/module.tsx"]);
      for (const seat of [0, 1]) for (const options of [{ otherAutomated: false }, { otherAutomated: false, selfAutomated: true }, { buttons: 0 }]) {
        const state = trial(module, { seat, ...options });
        state.sample();
        state.advance(170);
        assert.equal(state.pending, 0);
        assert.equal(state.commands.length, 0);
        assert.equal(state.enabled(), true);
      }
    }
  });
});

test("trial callbacks cannot affect a replacement scene", () => {
  fixtures(({ project }) => {
    for (const name of ["trial-disabled", "trial-recovery"]) {
      const state = trial(strFromU8(project(name)["games/realtime/web/module.tsx"]));
      state.sample();
      state.sceneRef.current = {};
      state.advance(170);
      assert.equal(state.commands.length, 0);
      assert.equal(state.enabled(), true);
    }
  });
});

test("a fixture generation is repeatable and refuses to overwrite different archived bytes", () => {
  fixtures(({ report, folder, run }) => {
    const before = report.fixtures.map((row) => readFileSync(join(folder, row.file)));
    run();
    report.fixtures.forEach((row, index) => assert.deepEqual(readFileSync(join(folder, row.file)), before[index]));
    const target = join(folder, "trial-disabled.zip");
    assert.ok(report.fixtures.some((row) => row.file === "trial-disabled.zip"));
    const altered = Buffer.from(readFileSync(target));
    altered[altered.length - 1] ^= 1;
    writeFileSync(target, altered);
    assert.throws(run, (error) => String(error.stderr).includes("同版本验证原包不可覆写"));
    assert.deepEqual(readFileSync(target), altered);
  });
});

test("invalid generation paths are rejected before source archives are written", () => {
  assert.throws(() => execFileSync("node", [join(root, "sdk/studio/tests/fluency-fixtures.mjs"), "../outside"], { cwd: root, env: { ...process.env, KAKUTOU_LATENCY_ROOT: task }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
});

test("a sealed four-fixture generation cannot receive extra archives before its manifest is rejected", () => {
  fixtures(({ report, reportPath, folder, run }) => {
    const added = ["trial-disabled.zip", "trial-recovery.zip"].map((name) => join(folder, name));
    for (const path of added) rmSync(path, { force: true });
    writeFileSync(reportPath, JSON.stringify({ ...report, fixtures: report.fixtures.slice(0, 4) }, null, 2) + "\n");
    assert.throws(run, (error) => String(error.stderr).includes("同版本验证原包不可覆写"));
    assert.ok(added.every((path) => !existsSync(path)));
  });
});
