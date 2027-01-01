import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  rm,
  symlink,
} from "node:fs/promises";

const bin = resolve(process.argv[2]),
  out = resolve(process.argv[3]);
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, "乐境 创作 "));
const child = spawn(bin, [], {
  cwd: temp,
  windowsHide: true,
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: child.stdout });
const report = {
  os: process.platform,
  coreSha256: createHash("sha256")
    .update(await readFile(bin))
    .digest("hex"),
  checks: [],
  passed: false,
};
const expect = (name, ok) => {
  assert.ok(ok, name);
  report.checks.push(name);
};
const call = async (data, fail = false) => {
  const line = once(lines, "line");
  child.stdin.write(JSON.stringify(data) + "\n");
  const [value] = await line;
  const res = JSON.parse(value);
  assert.equal(
    res.ok,
    !fail,
    data.op + " " + (res.error || "unexpected success"),
  );
  return res;
};
try {
  const list = await call({ op: "list" });
  expect("40 games and three original starters", list.templates.length === 43);
  const title = "星河对弈",
    brief =
      "两人轮流占领星点，先连成一线者获胜。\n先补齐越界和重复落子的测试。";
  const guided = (fields = {}, fail = false) =>
    call(
      {
        op: "create",
        source: "blank",
        dir: temp,
        welcome: { title, brief },
        ...fields,
      },
      fail,
    );
  for (const welcome of [
    { title: "  " },
    { title: "乐".repeat(33) },
    { title, brief: "境".repeat(4001) },
  ]) {
    await guided({ welcome }, true);
  }
  await guided({ source: "missing" }, true);
  await guided({ dir: join(temp, "不存在的位置") }, true);
  expect(
    "invalid onboarding never writes partial projects",
    (await readdir(temp)).length === 0,
  );
  for (const source of ["blank", "turnbased", "realtime", "gomoku"]) {
    const row = await guided({
      source,
      welcome: { title: "  " + title + " ", brief },
    });
    const meta = JSON.parse(
      await readFile(join(row.root, "studio.json"), "utf8"),
    );
    expect(
      "guided " + source + " keeps source, title and brief",
      row.name === title &&
        meta.title === title &&
        meta.brief === brief &&
        meta.source === source &&
        meta.id.startsWith("my_" + source + "_"),
    );
    const reopened = await call({ op: "open", dir: row.root });
    const task = await call({
      op: "prompt",
      dir: row.root,
      goal: "先读任务书",
    });
    expect(
      "guided " + source + " can reopen with AI instructions",
      reopened.name === title &&
        task.text.includes(brief) &&
        (await readFile(join(row.root, "AGENTS.md"), "utf8")).includes(
          "studio.json",
        ),
    );
  }
  for (const source of ["blank", "turnbased", "realtime"]) {
    const entry = await call({ op: "create", dir: temp, source });
    const send = (op, extra = {}, fail = false) =>
      call({ op, dir: entry.root, ...extra }, fail);
    const { spec, key } = await send("overview");
    expect(
      source + " independent source",
      spec.source === source &&
        entry.files.includes("games/" + source + "/server/module.go") &&
        !entry.files.some((f) => f.startsWith("games/gomoku/")),
    );
    if (source === "realtime") {
      const checked = await send("check");
      const play = await send("play");
      assert.ok(checked.moves > 0 && play.realtime);
      assert.equal(play.prediction, true);
      assert.equal(play.room.status, "playing");
      assert.equal(play.room.you, 0);
      assert.equal(play.room.seats[1].bot, true);
      assert.equal(Object.hasOwn(play.room.game.data, "position"), false);
      const initial = await send("sync", { version: play.room.version });
      assert.equal(initial.version, play.room.version);
      assert.equal(initial.data.view.epoch, play.room.game.data.epoch);
      assert.deepEqual(initial.data.checkpoint.position, [10000, 10000]);
      assert.equal(initial.data.checkpoint.frame, 0);
      await send("timer", { version: 0 }, true);
      await send("sync", { version: 0 }, true);
      await send(
        "action",
        {
          version: play.room.version,
          action: { type: "move", count: 1, step: 0 },
        },
        true,
      );
      const advanced = await send("action", {
        version: play.room.version,
        action: {
          type: "input",
          epoch: play.room.game.data.epoch,
          sequence: 1,
          buttons: 1,
          frame: initial.data.checkpoint.frame + 1,
        },
      });
      await send("action", { version: play.room.version, action: {} }, true);
      await send(
        "action",
        { version: advanced.room.version, action: {} },
        true,
      );
      assert.equal(advanced.room.game.data.sequence, 1);
      assert.equal(advanced.room.game.data.applied, 0);
      assert.equal(Object.hasOwn(advanced.room.game.data, "position"), false);
      const accepted = await send("sync", { version: advanced.room.version });
      assert.equal(accepted.version, advanced.room.version);
      assert.deepEqual(
        accepted.data.checkpoint.position,
        initial.data.checkpoint.position,
      );
      await new Promise((resolve) => setTimeout(resolve, 260));
      const timer = await send("timer", { version: advanced.room.version });
      const moved = await send("sync", { version: timer.room.version });
      assert.ok(moved.data.checkpoint.frame > initial.data.checkpoint.frame);
      assert.ok(
        moved.data.checkpoint.position[0] > initial.data.checkpoint.position[0],
      );
      assert.ok(
        moved.data.checkpoint.position[1] > initial.data.checkpoint.position[1],
      );
      assert.equal(moved.data.checkpoint.applied[0], 1);
      assert.deepEqual(moved.data.checkpoint.automated, [false, true]);
      assert.ok(
        timer.room.game.data.sync.events.length > 0 &&
          timer.room.game.data.sync.events.length <= 120,
      );
      const release = await send("action", {
        version: timer.room.version,
        action: {
          type: "input",
          epoch: play.room.game.data.epoch,
          sequence: 2,
          buttons: 0,
          frame: moved.data.checkpoint.frame + 1,
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 60));
      const released = await send("timer", { version: release.room.version });
      const stopped = await send("sync", { version: released.room.version });
      assert.equal(stopped.data.checkpoint.applied[0], 2);
      assert.equal(stopped.data.checkpoint.buttons[0], 0);
      assert.equal(
        stopped.data.checkpoint.position[0],
        moved.data.checkpoint.position[0],
      );
      assert.equal(timer.room.you, 0);
      await send(
        "prepare",
        { version: released.room.version, action: {} },
        true,
      );
      await send("stop");
      await send("timer", { version: released.room.version }, true);
      report.realtime = {
        protocol: "continuous-60hz",
        initial: initial.data.checkpoint.position,
        moved: moved.data.checkpoint.position,
        released: stopped.data.checkpoint.position,
        frames: stopped.data.checkpoint.frame,
        acceptedSequence: 2,
        releasedSequence: stopped.data.checkpoint.applied[0],
        publicInputOnly: true,
      };
      expect(
        "realtime checks, actions, timer, controlled seats and stop",
        true,
      );
    }
    const settings = {
      title: "新作品",
      id: "project_" + source,
      players: [2],
      version: "1.2.0",
      description: "创作测试",
      guide: "选择动作，完成对战。",
      cover: "",
      brief: "只实现本轮目标，保留电脑接管",
    };
    const configure = (changes, fail = false) =>
      send(
        "configure",
        { base: key, body: JSON.stringify({ ...settings, ...changes }) },
        fail,
      );
    for (const invalid of [
      { players: [2, 2] },
      { id: "_" },
      { cover: "../bad.png" },
      { version: "01.2" },
      { guide: "" },
    ])
      await configure(invalid, true);
    await configure({});
    expect(
      "project brief in AI task",
      (await send("prompt", { goal: "补齐测试" })).text.includes(
        settings.brief,
      ),
    );
    const harness = join(
      entry.root,
      "games",
      source,
      "server",
      "module_test.go",
    );
    const text = await readFile(harness, "utf8");
    await writeFile(harness, text + "\n");
    await send("check", {}, true);
    await writeFile(harness, text);
    await configure({ title: "旧编辑器" }, true);
    const edited = await send("overview");
    expect(
      "settings and stale write",
      edited.spec.title === settings.title &&
        edited.spec.version === settings.version &&
        !edited.checked,
    );
    const customTest = await send("add", { path: "server/rules_test.go" });
    const testFile = await send("read", { path: customTest.path });
    expect(
      "author tests remain editable",
      testFile.editable &&
        !(
          await send("read", {
            path: "games/" + source + "/server/module_test.go",
          })
        ).editable,
    );
    await send("snapshot", {}, true);
    const check = await send("check");
    await send("snapshot");
    const saved = await send("overview");
    expect(
      source + " pinned version",
      saved.checked &&
        saved.history.length === 1 &&
        saved.history[0].digest === check.digest &&
        check.moves > 0,
    );
    await send("configure", {
      base: saved.key,
      body: JSON.stringify({ ...settings, title: "继续编辑" }),
    });
    await send("snapshot", {}, true);
    await send("check");
    await send("snapshot", {}, true);
    await send("restore", { path: "../studio.json", archive: temp }, true);
    const recovered = await send("restore", {
      path: check.digest,
      archive: temp,
    });
    const restored = await call({ op: "overview", dir: recovered.root });
    expect(
      "harness and instructions restored",
      restored.spec.brief === settings.brief &&
        recovered.files.includes("AGENTS.md") &&
        recovered.files.includes("CLAUDE.md") &&
        recovered.files.includes("games/" + source + "/server/module_test.go"),
    );
    expect(
      "recovery preserves working files",
      recovered.root !== entry.root &&
        recovered.name === settings.title &&
        (await send("overview")).spec.title === "继续编辑",
    );
  }
  const source = "gomoku";
  const open = await call({ op: "create", source, dir: temp });
  const dir = open.root;
  const invoke = (op, extra = {}, fail = false) =>
    call({ op, dir, ...extra }, fail);
  const board = "games/gomoku/web/Board.tsx",
    server = "games/gomoku/server/module.go";
  expect(
    "full folder project",
    open.files.includes(board) &&
      open.files.includes(server) &&
      open.files.includes("internal/gameapi/module.go"),
  );
  expect(
    "AI instructions",
    (await readFile(join(dir, "AGENTS.md"), "utf8")).includes("studio.json"),
  );
  const original = await invoke("read", { path: board });
  await invoke("read", { path: "../studio.json" }, true);
  await invoke(
    "save",
    { path: "internal/gameapi/module.go", body: "bad", base: original.key },
    true,
  );
  const goal = "让棋盘显示坐标";
  const prompt = await invoke("prompt", {
    path: board,
    goal: goal + " sk-1234567890abcdef1234567890",
  });
  expect(
    "AI goal and no credential",
    prompt.text.includes(goal) &&
      prompt.text.includes(server) &&
      !prompt.text.includes("1234567890abcdef"),
  );
  expect(
    "AI can run local validation",
    prompt.text.includes("--check") && prompt.text.includes(dir),
  );
  await invoke("add", { path: "../outside.go" }, true);
  await invoke("add", { path: "web/Board.tsx" }, true);
  const added = await invoke("add", { path: "web/Badge.tsx" });
  expect(
    "new source is available on disk",
    added.path === "games/gomoku/web/Badge.tsx",
  );
  const png = join(dir, "games/gomoku/assets/public/game-covers/gomoku.png");
  await invoke("image", { archive: png }, true);
  const supplied = {
    archive: join(bin, "..", "templates", "junqi.png"),
    license: "LicenseRef-User-Provided",
    artworkSource: "fixture:junqi template",
    artworkNotice: "原图保留原权利声明",
  };
  for (const invalid of [
    { artworkSource: "" },
    { artworkNotice: " " },
    { artworkNotice: "声".repeat(1501) },
    { artworkSource: "x".repeat(513) },
  ])
    await invoke("image", { ...supplied, ...invalid }, true);
  const originalImage = await invoke("image", supplied);
  const record = (await invoke("overview")).spec.artwork[originalImage.path];
  assert.equal(record.source, supplied.artworkSource);
  assert.equal(record.notice, supplied.artworkNotice);
  assert.equal(record.license, supplied.license);
  const review = await invoke("review");
  assert.ok(
    review.artworkNotices.includes(record.source) &&
      review.artworkNotices.includes(record.notice),
  );
  await invoke(
    "image",
    { archive: supplied.archive, license: "MITNC-1.0", intent: "cover" },
    true,
  );
  expect("original artwork attribution preserved", true);
  const asset = await invoke("image", { archive: png, license: "MITNC-1.0" });
  const manifest = JSON.parse(
    (await invoke("read", { path: "studio.json" })).text,
  );
  const info = await invoke("overview");
  await invoke("configure", {
    base: info.key,
    body: JSON.stringify({ ...manifest, cover: asset.path }),
  });
  expect(
    "licensed custom cover",
    (await invoke("overview")).spec.cover === asset.path,
  );
  expect(
    "image has a verified license record",
    manifest.artwork[asset.path].sha256 ===
      createHash("sha256")
        .update(await readFile(png))
        .digest("hex"),
  );
  const src = (await invoke("read", { path: server })).text;
  const external = original.text.replaceAll("空点", "外部落点");
  await writeFile(join(dir, board), external);
  const conflict = await invoke(
    "save",
    { path: board, body: "discard", base: original.key },
    true,
  );
  expect(
    "external changes survive stale save",
    conflict.error.includes("冲突") &&
      (await invoke("read", { path: board })).text === external,
  );
  const changed = await invoke("open");
  expect("external change detected", changed.changed.includes(board));
  await writeFile(join(dir, board), external + "\nconst broken = ;");
  await invoke("check", {}, true);
  await writeFile(join(dir, board), external);
  await writeFile(join(dir, server), src + "\nvar invalid int = true");
  await invoke("check", {}, true);
  await writeFile(join(dir, server), src.replaceAll("无禁手规则", "本机规则"));
  if (process.platform !== "win32") {
    await symlink(join(dir, server), join(dir, "games/gomoku/web/temp.ts"));
    await invoke("check", {}, true);
    await rm(join(dir, "games/gomoku/web/temp.ts"));
  }
  const spec = JSON.parse((await invoke("read", { path: "studio.json" })).text);
  spec.id = "test_local";
  spec.title = "原生开发测试";
  await writeFile(
    join(dir, "studio.json"),
    JSON.stringify(spec, null, 2) + "\n",
  );
  await invoke("export", { archive: join(temp, "bad.zip") }, true);
  const play = await invoke("play");
  expect(
    "play current Go and React sources",
    play.room.version === 1 && play.frame.length > 5000,
  );
  const step = await invoke("bot", { version: 1 });
  expect("WASI rule action changes the turn", step.room.version === 2);
  await invoke("bot", { version: 1 }, true);
  const checked = await invoke("check");
  expect(
    "rules finish a complete match",
    checked.moves > 0 && checked.digest.length === 64,
  );
  const archive = join(temp, "创作 工程.zip");
  await invoke("play");
  await invoke("stop");
  await invoke("export", { archive });
  const body = await readFile(archive);
  report.digest = createHash("sha256").update(body).digest("hex");
  expect("verified original bytes", checked.digest === report.digest);
  await invoke("export", { archive }, true);
  const second = await call({ op: "import", dir: temp, archive });
  expect(
    "reimport in a separate folder",
    second.root !== dir && second.files.includes(board),
  );
  await writeFile(join(dir, board), original.text);
  await invoke("export", { archive: join(temp, "stale.zip") }, true);
  await writeFile(join(dir, ".env"), "PRIVATE");
  await invoke("check", {}, true);
  report.passed = true;
} finally {
  const closed =
    child.exitCode === null ? once(child, "exit") : Promise.resolve();
  child.stdin.end();
  lines.close();
  await closed;
  await rm(temp, { recursive: true, force: true, maxRetries: 6 });
  await writeFile(
    join(out, "desktop.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
}
