import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import {
  unzipSync,
  strFromU8,
} from "../../../web/node_modules/fflate/esm/index.mjs";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const base = process.env.STUDIO_SITE;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const folder = resolve(".local/_common/studio/results/browser");
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.JOYVERSE_CHROME,
  headless: true,
});
const report = { passed: false, checks: [], shots: [] };
const check = (name, value) => {
  assert.ok(value, name);
  report.checks.push(name);
};
const suffix = randomUUID().replaceAll("-", "").slice(0, 7);
const id = "flow_" + suffix;
const user = "作者" + suffix;
const login = async (name, admin = false) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const res = await context.request.post(
    base + (admin ? "/api/login" : "/api/register"),
    {
      data: {
        name,
        password: admin
          ? process.env.STUDIO_REVIEW_PASSWORD
          : "author-testing-01",
        ...(admin ? {} : { invite: process.env.STUDIO_INVITE }),
      },
    },
  );
  assert.ok(res.ok(), await res.text());
  return context.newPage();
};
const shot = async (page, name) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(folder, name + ".png") });
  report.shots.push(name);
};
const status = async (page, state) =>
  page
    .locator('[data-studio-state="' + state + '"]')
    .waitFor({ timeout: 155000 });
const control = async (page, id) =>
  page
    .locator('[data-studio="' + id + '"]')
    .first()
    .click();
try {
  const guest = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await guest.goto(base + "/#sdk");
  await guest.locator("[data-studio-home]").waitFor();
  await guest.locator('[data-template="gomoku"]').waitFor();
  check(
    "public template list",
    (await guest.locator("[data-template]").count()) >= 2,
  );
  check(
    "realtime preview is routed to Studio desktop",
    (await guest.locator('[data-template="realtime"]').innerText()).includes(
      "桌面工作室",
    ),
  );
  await shot(guest, "library");
  const download = guest.waitForEvent("download");
  await guest.locator('[data-template="gomoku"] [data-download]').click();
  const file = await download;
  const zip = await readFile(await file.path());
  const archive = unzipSync(zip);
  check(
    "full engineering source archive",
    !!archive["internal/gameapi/module.go"] &&
      !!archive["web/src/game-api/module.ts"] &&
      !!archive["games/gomoku/server/module.go"] &&
      !!archive["games/gomoku/web/Board.tsx"] &&
      !!archive["games/gomoku/assets/public/gomoku/v1/images/stone-black.webp"],
  );
  const kitDownload = guest.waitForEvent("download");
  await control(guest, "portable");
  const pack = unzipSync(await readFile(await (await kitDownload).path()));
  check(
    "portable distribution",
    pack["LICENSE"] && pack["Studio.html"] && pack["THIRD_PARTY.md"],
  );
  const local = resolve(".local/_common/studio/tmp/便携开发 测试");
  await mkdir(local, { recursive: true });
  await writeFile(join(local, "Studio.html"), pack["Studio.html"]);
  const offline = await browser.newPage({
    viewport: { width: 1350, height: 860 },
    offline: true,
  });
  const outgoing = [];
  offline.on("request", (request) => {
    if (/^https?:/.test(request.url())) outgoing.push(request.url());
  });
  await offline.goto(pathToFileURL(join(local, "Studio.html")).href);
  await offline.locator('[data-template="gomoku"]').waitFor({ timeout: 7000 });
  check(
    "every public template available offline",
    (await offline.locator("[data-template]").count()) ===
      (await guest.locator("[data-template]").count()),
  );
  await shot(offline, "portable");
  await offline.locator('[data-template="gomoku"] .st-cover').click();
  await offline.locator('[data-spec="title"]').fill("离线工程");
  await offline.locator('[data-file="games/gomoku/server/module.go"]').click();
  await control(offline, "prompt");
  await offline.locator("[data-goal]").fill("增加落子高亮");
  check(
    "prompt available offline",
    (await offline.locator("[data-prompt]").inputValue()).includes(
      "增加落子高亮",
    ),
  );
  await control(offline, "back-editor");
  const saved = offline.waitForEvent("download");
  await control(offline, "export");
  const copy = unzipSync(await readFile(await (await saved).path()));
  check(
    "offline original preserved",
    strFromU8(copy["studio.json"]).includes("离线工程") &&
      Buffer.from(copy["games/gomoku/server/module.go"]).equals(
        archive["games/gomoku/server/module.go"],
      ),
  );
  check(
    "offline cannot forge verification",
    !(await offline.locator('[data-studio="submit"]').count()) &&
      outgoing.length === 0,
  );
  await offline.close();
  await guest.setViewportSize({ width: 390, height: 844 });
  await shot(guest, "mobile");
  check(
    "no mobile overflow",
    await guest.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const editor = await login(user);
  await editor.goto(base + "/#sdk");
  await editor.locator("[data-import-project]").setInputFiles({
    name: "五子棋 测试工程.zip",
    mimeType: "application/zip",
    buffer: zip,
  });
  await editor.locator('[data-spec="id"]').fill(id);
  await editor.locator('[data-spec="title"]').fill("青岚连珠");
  await control(editor, "new-file");
  await editor.locator("[data-file-name]").fill("../x.go");
  await control(editor, "create-file");
  check(
    "reject unsafe source name",
    await editor.locator("[data-file-name]").isVisible(),
  );
  await editor.locator("[data-file-name]").fill("counter.ts");
  await control(editor, "create-file");
  await editor
    .locator("[data-code]")
    .fill("export const revision: number = 'invalid';");
  await control(editor, "check");
  await status(editor, "failed");
  check(
    "unused source also typechecked",
    (await editor.locator('[role="alert"]').textContent()).includes(
      "counter.ts",
    ),
  );
  await editor.locator("[data-code]").fill("export const revision = 1;");
  const sample = Buffer.from(
    await editor.evaluate(() => {
      const image = document.createElement("canvas");
      image.width = 2;
      image.height = 2;
      return image.toDataURL().split(",")[1];
    }),
    "base64",
  );
  editor.once("dialog", (q) => q.accept());
  await editor
    .locator("[data-artwork]")
    .setInputFiles({ name: "mark.png", mimeType: "image/png", buffer: sample });
  await editor
    .locator('[data-file$="/studio/mark.png"]')
    .waitFor({ timeout: 6000 });
  await control(editor, "settings");
  await editor.locator('[data-spec="brief"]').fill("仅作者可见的设计目标");
  await editor
    .locator('[data-spec="cover"]')
    .selectOption({ label: "mark.png" });
  await control(editor, "save-settings");
  await editor.locator('[data-file="games/gomoku/server/module.go"]').click();
  const source = editor.locator("[data-code]");
  const go = await source.inputValue();
  await source.fill(go.replaceAll("无禁手规则", "青岚规则"));
  await editor.locator('[data-file="games/gomoku/web/Board.tsx"]').click();
  const react = await source.inputValue();
  await source.fill(
    react.replaceAll("空点", "青岚位置") +
      "\\nconst broken: number = 'oops';".replace("\\n", "\n"),
  );
  await control(editor, "check");
  await status(editor, "failed");
  const failedReport = editor.waitForEvent("download");
  await control(editor, "report");
  const diagnostic = JSON.parse(
    await readFile(await (await failedReport).path(), "utf8"),
  );
  check(
    "downloadable failed evidence",
    diagnostic.passed === false &&
      diagnostic.diagnostic.includes("TS2322") &&
      diagnostic.path.includes("Board.tsx"),
  );
  await shot(editor, "blocked");
  check(
    "blocked on type error",
    await editor.locator('[data-studio="submit"]').isDisabled(),
  );
  await control(editor, "prompt");
  await editor.locator("[data-goal]").fill("让落子更清晰，兼容手机");
  await editor
    .locator("[data-goal]")
    .fill(
      "让落子更清晰，兼容手机\nAuthorization: Bearer test-secret-123\n密码：author-testing\napi_key=hide_me",
    );
  const text = await editor.locator("[data-prompt]").inputValue();
  check(
    "credentials omitted",
    !text.includes("test-secret-123") &&
      !text.includes("hide_me") &&
      !text.includes("author-testing"),
  );
  check(
    "contextual AI prompt",
    text.includes("更清晰") &&
      text.includes("Board.tsx") &&
      text.includes("TS2322") &&
      !text.includes("author-testing"),
  );
  await control(editor, "copy");
  check(
    "copy exact AI prompt",
    (await editor.evaluate(() => navigator.clipboard.readText())) === text,
  );
  await editor.locator("[data-goal]").fill("让落子更清晰，兼容手机");
  await shot(editor, "ai");
  await control(editor, "prompt-test");
  check(
    "separate test prompt",
    (await editor.locator("[data-prompt]").inputValue()).includes("测试计划"),
  );
  await control(editor, "back-editor");
  await source.fill(react.replaceAll("空点", "青岚位置"));
  await control(editor, "check");
  await status(editor, "checked");
  await shot(editor, "verified");
  check(
    "pinned evidence",
    (await editor.locator(".st-proof").textContent()).includes("host.replay"),
  );
  await control(editor, "release");
  check(
    "checklist bound to verified version",
    (await editor.locator("[data-checklist]").innerText()).includes("验证通过"),
  );
  await shot(editor, "checklist");
  await control(editor, "close-panel");
  await control(editor, "invite");
  const code = await editor.locator("[data-invite-code]").innerText();
  const tester = await login("内测" + suffix);
  await tester.goto(base + "/#sdk");
  await control(tester, "join-test");
  await tester.locator("[data-playtest-code]").fill(code);
  await control(tester, "join-confirm");
  await editor.locator('[data-playtest-count="2"]').waitFor();
  for (const x of [112, 113]) {
    const player = await Promise.race(
      [editor, tester].map(async (page) => {
        await page.locator("[data-my-turn=true]").waitFor({ timeout: 12000 });
        return page;
      }),
    );
    const frame = player.frameLocator("iframe[data-studio-frame]");
    await frame.locator('[data-gomoku-cell="' + x + '"]').click();
    await frame.locator("[data-gomoku-confirm]").click();
    for (const page of [editor, tester])
      await page
        .frameLocator("iframe[data-studio-frame]")
        .locator('[data-gomoku-cell="' + x + '"] .gomoku-stone')
        .waitFor({ timeout: 10000 });
  }
  await shot(tester, "tester");
  await control(editor, "end-test");
  await tester.locator('[role="alert"]').filter({ hasText: "结束" }).waitFor();
  await tester.close();
  await control(editor, "prompt");
  check(
    "prompt identifies edits",
    (await editor.locator("[data-prompt]").inputValue()).includes("已修改"),
  );
  await control(editor, "back-editor");
  await control(editor, "preview");
  const board = editor.frameLocator("iframe[data-studio-frame]");
  await board.locator('[data-gomoku-cell="112"]').waitFor({ timeout: 20000 });
  check(
    "modified React runs in isolated preview",
    (
      await board.locator('[data-gomoku-cell="112"]').getAttribute("aria-label")
    ).includes("青岚位置"),
  );
  await board.locator('[data-gomoku-cell="112"]').click();
  await board.locator("[data-gomoku-confirm]").click();
  await board
    .locator('[data-gomoku-cell="112"] .gomoku-stone')
    .waitFor({ timeout: 10000 });
  await shot(editor, "preview");
  await control(editor, "back-editor");
  await source.fill(react);
  check(
    "revoke after edits",
    await editor.locator('[data-studio="submit"]').isDisabled(),
  );
  await source.fill(react.replaceAll("空点", "青岚位置"));
  await control(editor, "check");
  await status(editor, "checked");
  const exportFile = editor.waitForEvent("download");
  await control(editor, "export");
  const verified = await readFile(await (await exportFile).path());
  const edited = unzipSync(verified);
  const imagePath = "games/gomoku/assets/public/gomoku/studio/mark.png";
  const request = JSON.parse(strFromU8(edited["studio.json"]));
  check(
    "author source and declared art",
    strFromU8(edited["games/gomoku/web/counter.ts"]).includes("revision") &&
      request.artwork[imagePath].sha256 ===
        createHash("sha256").update(sample).digest("hex") &&
      Buffer.from(edited[imagePath]).equals(sample),
  );
  check(
    "both files modified",
    strFromU8(edited["games/gomoku/server/module.go"]).includes("青岚规则") &&
      strFromU8(edited["games/gomoku/web/Board.tsx"]).includes("青岚位置"),
  );
  report.digest = createHash("sha256").update(verified).digest("hex");
  await control(editor, "submit");
  await status(editor, "pending");
  const reviewer = await login("Inspector", true);
  await reviewer.goto(base + "/#sdk");
  await control(reviewer, "records");
  await reviewer.locator('[data-digest="' + report.digest + '"]').waitFor();
  await reviewer
    .locator('[data-digest="' + report.digest + '"] summary')
    .click();
  check(
    "independent rebuild visible",
    (
      await reviewer
        .locator('[data-digest="' + report.digest + '"] details')
        .textContent()
    ).includes("bundle.rebuild"),
  );
  await shot(reviewer, "review");
  const record = reviewer.locator('[data-digest="' + report.digest + '"]');
  const decision = reviewer.waitForResponse(
    (r) =>
      r.url().endsWith("/review/" + report.digest) &&
      r.request().method() === "POST",
  );
  await record.locator("[data-approve]").click();
  const approval = await decision;
  check(
    "review completed",
    approval.ok() && (await approval.json()).status === "published",
  );
  await record.waitFor({ state: "detached" });
  await editor.locator('[data-studio="records"]').first().click();
  await editor
    .locator('[data-digest="' + report.digest + '"][data-status="published"]')
    .waitFor({ timeout: 20000 });
  await editor.getByRole("button", { name: "我的游戏", exact: true }).click();
  await editor
    .locator('[data-project-history="' + id + '"]')
    .first()
    .click();
  await editor
    .locator('[data-digest="' + report.digest + '"]')
    .getByText("当前正式版", { exact: true })
    .waitFor();
  await shot(editor, "history");
  const api = editor.context().request;
  const src = await api.get(base + "/api/studio/source/" + report.digest);
  check("artifact bytes unchanged", (await src.body()).equals(verified));
  const kind = "ugc_" + id;
  const storefront = await api.get(base + "/api/store");
  check(
    "brief not disclosed",
    !(await storefront.text()).includes("仅作者可见"),
  );
  const cover = await api.get(base + "/api/studio/cover/" + report.digest);
  check("published image", cover.ok() && (await cover.body()).equals(sample));
  await guest.setViewportSize({ width: 1440, height: 900 });
  await guest.goto(base + "/#store");
  await guest.reload();
  await guest
    .locator('[data-game-card="' + kind + '"]')
    .first()
    .waitFor({ timeout: 20000 });
  check("discoverable without rebuild", true);
  const second = await login("朋友" + suffix);
  const post = async (p, path, body) => {
    const r = await p
      .context()
      .request.post(base + "/api" + path, { data: body });
    const json = await r.json();
    assert.ok(r.ok(), JSON.stringify(json));
    return json;
  };
  const room = await post(editor, "/rooms", {
    name: "新作品",
    kind,
    capacity: 2,
  });
  const state = async () =>
    (await (await api.get(base + "/api/state")).json()).room;
  const cmd = async (p, type) =>
    post(p, "/rooms/" + room.id, {
      type,
      version: (await state()).version,
      nonce: randomUUID(),
    });
  await cmd(second, "join");
  await cmd(editor, "ready");
  await cmd(second, "ready");
  await cmd(editor, "start");
  await Promise.all([editor.goto(base + "/"), second.goto(base + "/")]);
  await Promise.all([editor, second].map((p) => p.reload()));
  for (let i = 0; i < 120; i++) {
    if (!(await state()).loading) break;
    await editor.waitForTimeout(250);
  }
  const now = await state();
  check("real client loading barrier completed", !now.loading);
  const first = now.game.data.view.canPlace ? editor : second;
  const game = first.frameLocator("iframe[data-studio-frame]");
  await game.locator('[data-gomoku-cell="112"]').click();
  await game.locator("[data-gomoku-confirm]").click();
  for (let i = 0; i < 70; i++) {
    if ((await state()).game.data.view.ply === 1) break;
    await editor.waitForTimeout(150);
  }
  check(
    "approved game accepts browser input",
    (await state()).game.data.view.ply === 1,
  );
  await shot(first, "published-game");
  const frame = first
    .frames()
    .find((f) => f.url().includes("/api/studio/shell/"));
  check(
    "separate game window",
    frame && (await frame.evaluate(() => window !== window.parent)),
  );
  const transfers = [];
  first.context().on("response", (r) => {
    if (r.url().includes("/studio-games/")) transfers.push(r.status());
  });
  const manifest = await (
    await api.get(base + "/api/games/" + kind + "/content")
  ).json();
  check(
    "published versioned content",
    manifest.files.length === 1 &&
      manifest.files[0].sha256 === now.game.data.frameHash,
  );
  await first.evaluate(async () => {
    for (const name of await caches.keys()) await caches.delete(name);
  });
  await first.reload();
  await first
    .frameLocator("iframe[data-studio-frame]")
    .locator('[data-gomoku-cell="112"] .gomoku-stone')
    .waitFor({ timeout: 20000 });
  check("unmodified version transfers no body", transfers.length === 0);
  check(
    "browser verified local object",
    await first.evaluate(
      async () =>
        new Promise((resolve) => {
          const req = indexedDB.open("joyverse-game-library");
          req.onsuccess = () => {
            const store = req.result
              .transaction("objects")
              .objectStore("objects");
            const keys = store.getAllKeys();
            keys.onsuccess = () =>
              resolve(
                keys.result.some((x) => String(x).includes("application/json")),
              );
          };
        }),
    ),
  );
  report.passed = true;
} catch (e) {
  for (const [index, context] of browser.contexts().entries()) {
    const page = context.pages()[0];
    if (page && !page.isClosed())
      await shot(page, "failure-" + index).catch(() => {});
  }
  throw e;
} finally {
  await writeFile(
    join(folder, "result.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  console.log(JSON.stringify(report));
}
