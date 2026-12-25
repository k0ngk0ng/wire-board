import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { build } = require("esbuild");
const out = path.join(root, ".local/runemaster/original-comparison");
mkdirSync(out, { recursive: true });
const fixture = JSON.parse(readFileSync(path.join(out, "fixture.json")));
const baseline = process.env.RUNEMASTER_MATCH_BASELINE === "1";
const baselineRef = process.env.RUNEMASTER_MATCH_BASELINE_REF ?? "769ecf000a3591e37712485be03269707d4bd828";
assert.match(baselineRef, /^[a-f0-9]{40}$/);
const bundle = await build({ stdin: { contents: 'import React from "react";import {createRoot} from "react-dom/client";import {Board} from "./Board";window.boardRoot=createRoot(document.getElementById("root"));window.showBoard=(data)=>window.boardRoot.render(React.createElement(Board,{data,room:{id:"original-compare",matchId:"native-match",you:0,seats:[{id:""}],game:{data,finished:false}},clock:{epoch:"compare"},sound:false,audio:{prepare:async()=>true,transient:async()=>{},effect:async()=>{},music:async()=>{},stop:()=>{},volumeGroup:()=>{}},act:async()=>{window.orders++},command:async()=>{},busy:false,assets:""}));', resolveDir: path.join(root, "games/runemaster/web"), loader: "tsx" }, nodePaths: [path.join(root, "web/node_modules")], loader: { ".css": "empty" }, plugins: baseline ? [{ name: "recorded-baseline", setup(context) { context.onLoad({ filter: /runemaster\/web\/presentation\.ts$/ }, () => ({ contents: execFileSync("git", ["show", `${baselineRef}:games/runemaster/web/presentation.ts`], { cwd: root, encoding: "utf8" }), loader: "ts" })); } }] : [], jsx: "automatic", define: { "import.meta.env": JSON.stringify({ PROD: false, RUNEMASTER_LOCAL_VERIFICATION: true, VITE_CDN_ORIGIN: "" }), "process.env.NODE_ENV": '"production"' }, bundle: true, write: false, format: "iife" });
if (!process.env.PLAYWRIGHT_CORE || !process.env.CHROME) throw Error("Set PLAYWRIGHT_CORE and CHROME to existing local tools");
const temporary = path.join(out, "temporary");
mkdirSync(temporary, { recursive: true });
process.env.TMPDIR = temporary;
const { chromium } = await import(process.env.PLAYWRIGHT_CORE);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const results = [];
try {
  for (const width of [640, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch: width === 320 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("http://rune.test/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      await route.fulfill(pathname.startsWith("/runemaster/") ? { body: readFileSync(path.join(root, "games/runemaster/assets/public", pathname)), contentType: pathname.endsWith(".webp") ? "image/webp" : "application/octet-stream" } : { body: '<div id="root"></div>', contentType: "text/html" });
    });
    await page.goto("http://rune.test/");
    await page.addStyleTag({ content: readFileSync(path.join(root, "games/runemaster/web/style.css"), "utf8") });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate((before) => { window.orders = 0; window.showBoard(before); }, fixture.before);
    await page.locator('[data-runemaster-ready="true"]').waitFor();
    const beforeImages = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".rm-stone")].map(node => [node.dataset.runeId, node.querySelector(".rm-stone-art").src])));
    await page.evaluate((after) => {
      window.stages = [];
      const field = document.querySelector(".rm-field");
      new MutationObserver(() => window.stages.push({ at: Math.round(performance.now()), className: field.className })).observe(field, { attributes: true, attributeFilter: ["class"] });
      window.showBoard(after);
    }, fixture.after);
    await page.locator(".rm-field-matching").waitFor({ timeout: 2500 });
    const matching = await page.evaluate(() => ({ images: Object.fromEntries([...document.querySelectorAll(".rm-stone")].map(node => [node.dataset.runeId, node.querySelector(".rm-stone-art").src])), shards: document.querySelectorAll(".rm-shard").length, disabled: [...document.querySelectorAll(".rm-cell")].every((cell) => cell.disabled || cell.getAttribute("aria-disabled") === "true"), animations: document.getAnimations().filter((a) => a.effect?.target?.classList?.contains("rm-stone-art")).map((a) => ({ duration: a.effect.getTiming().duration, iterations: a.effect.getTiming().iterations, transforms: a.effect.getKeyframes().map((frame) => frame.transform) })) }));
    assert.deepEqual(matching.images, beforeImages, "匹配反馈提前使用了爆碎图片");
    assert.equal(matching.shards, 0);
    assert(matching.disabled);
    assert(matching.animations.some((a) => a.duration === 68 && a.iterations === 10));
    const cell = await page.locator(".rm-cell").first().boundingBox();
    await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);
    assert.equal(await page.evaluate(() => window.orders), 0);
    await page.screenshot({ path: path.join(out, "matching-" + width + ".png") });
    await page.locator(".rm-field-clearing").waitFor();
    const clearMotion = await page.evaluate(() => document.getAnimations().some((a) => a.effect?.target?.classList?.contains("rm-stone-art") && a.effect.getTiming().duration === 68));
    assert(clearMotion, "native vibration stopped before the crash-end message");
    const stages = await page.evaluate(() => window.stages);
    const first = stages.find((s) => s.className.includes("rm-field-matching"));
    const clear = stages.find((s) => s.className.includes("rm-field-clearing"));
    assert(clear.at - first.at >= 140 && clear.at - first.at <= 260, JSON.stringify(stages));
    await page.locator('[data-runemaster-animating="false"]').waitFor();
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.orders), 0);
    results.push({ width, matching, preclearMs: clear.at - first.at, stages });
    await page.close();
  }
  writeFileSync(path.join(out, "match-result.json"), JSON.stringify({ passed: true, source: "original 3.5.5 messages 10016/10017, 0x263ebc..0x263ee0 and 0x26ec98..0x26eca4", results }, null, 2));
  console.log("PASS native match feedback", JSON.stringify(results));
} finally {
  await browser.close();
  rmSync(temporary, { recursive: true, force: true });
}
