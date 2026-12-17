import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../../", import.meta.url));
const out = path.join(root, ".local/module-pause");
mkdirSync(out, { recursive: true });
const result = await build({
  stdin: {
    contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ClosedRoomDescription} from './src/ui/closed-room.tsx';
export function render(room){return renderToStaticMarkup(React.createElement(ClosedRoomDescription,{room}));}
`,
    resolveDir: path.join(root, "web"),
    sourcefile: "closed-room-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  write: false,
});
const compiled = path.join(out, "closed-ui-fixture.cjs");
writeFileSync(compiled, result.outputFiles[0].contents);
const { render } = createRequire(import.meta.url)(compiled);
const evidence = [];
test("all playing rooms expire after ten minutes without human input, even when paused", () => {
  for (const game of [
    undefined,
    {},
    { paused: false },
    { paused: true, pauseExpiresAt: 1793000000000 },
  ]) {
    const room = { status: "closed", closeReason: "inactive", game };
    const html = render(room);
    assert.equal(
      html,
      "<p>连续 10 分钟没有真人玩家操作，牌桌已自动关闭，未生成续玩存档。本局不计胜负与积分。</p>",
    );
    evidence.push({ case: "inactive game", room, html });
  }
});
test("expired waiting room shows its 10-minute unstarted closure policy", () => {
  const room = {
    status: "closed",
    closeReason: "waiting_timeout",
  };
  const html = render(room);
  assert.equal(
    html,
    "<p>未开始的房间连续 10 分钟无人操作，系统已自动关闭牌桌。</p>",
  );
  evidence.push({ case: "waiting timeout expired", room, html });
});
test("cooperative timeouts retain the distinction between rated losses and exclusions", () => {
  for (const [result, expected] of [
    [{ rated: true, outcome: "expired" }, "全队按失败结算。"],
    [
      { rated: false, outcome: "expired", unratedReason: "computer" },
      "本局有电脑玩家参与，不计积分。",
    ],
    [
      { rated: false, outcome: "expired", unratedReason: "practice" },
      "练习对局不计积分。",
    ],
    [
      { rated: false, outcome: "cancelled", unratedReason: "not_started" },
      "挑战尚未开始，本次取消不计积分。",
    ],
  ]) {
    const room = {
      status: "closed",
      closeReason: "inactive",
      game: { paused: true },
      result: { ratingPolicy: "coop_campaign_v1", ...result },
    };
    const html = render(room);
    assert.equal(
      html,
      `<p>连续 10 分钟没有真人玩家操作，牌桌已自动关闭，未生成续玩存档。${expected}</p>`,
    );
    evidence.push({ case: "inactive cooperative challenge", room, html });
  }
});
test("voluntarily ending a rated challenge does not imply a timeout", () => {
  const room = {
    status: "closed",
    closeReason: "abandoned",
    result: {
      ratingPolicy: "coop_campaign_v1",
      rated: true,
      outcome: "abandoned",
    },
  };
  const html = render(room);
  assert.equal(html, "<p>已放弃本次挑战，全队按失败结算。</p>");
  evidence.push({ case: "abandoned cooperative challenge", room, html });
});
test("other closure reasons take precedence over saved pause metadata", () => {
  for (const [closeReason, text] of [
    ["unpublished", "等待中的牌桌已关闭，可以返回大厅选择其他游戏。"],
    ["admin", "本局已中止，不计胜负与积分。"],
    [undefined, "休息一下，或者准备下一局。"],
  ]) {
    const room = { status: "closed", closeReason, game: { paused: true } };
    const html = render(room);
    assert.equal(html, `<p>${text}</p>`);
    evidence.push({ case: "other closure", room, html });
  }
});
test.after(() =>
  writeFileSync(
    path.join(out, "closed-ui-render.json"),
    JSON.stringify(
      {
        scope: "rendered closed-room explanation component used by main.tsx",
        checks: evidence,
      },
      null,
      2,
    ) + "\n",
  ),
);
