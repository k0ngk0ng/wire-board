import test from "node:test";
import assert from "node:assert/strict";
import { formatPlayerCounts, gameDefaultPlayers, playerModeLabel } from "../src/game-api/default-players.ts";

test("十席团队游戏默认创建5对5", () => {
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts: [2, 4, 6, 8, 10], defaultPlayers: 10 }), 10);
});

test("新建房间使用最大合法人数，不沿用较小默认值", () => {
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10 }), 10);
  for (const defaultPlayers of [0, 1, 3, 11, 4.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts: [2, 4, 6, 8, 10], defaultPlayers }), 10);
  }
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, defaultPlayers: 6 }), 10);
});

test("人数边界和枚举先校验整数，不将浮点元数据带入比较", () => {
  for (const minPlayers of [1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(gameDefaultPlayers({ minPlayers, maxPlayers: 10, defaultPlayers: 6 }), 1);
  }
  for (const maxPlayers of [10.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers, defaultPlayers: 6 }), 2);
  }
  for (const playerCounts of [[2, 4.5, 6], [2, Number.NaN, 6], [2, Number.MAX_SAFE_INTEGER + 1, 6]]) {
    assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts, defaultPlayers: 6 }), 2);
  }
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts: [2, 4, 6], defaultPlayers: 6 }), 6);
});

test("人数枚举使用实际最大值，固定或单人游戏保持合法人数", () => {
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts: [6, 2, 4], defaultPlayers: 2 }), 6);
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 10, playerCounts: [2, 4, 6] }), 6);
  assert.equal(gameDefaultPlayers({ minPlayers: 2, maxPlayers: 2 }), 2);
  assert.equal(gameDefaultPlayers({ minPlayers: 1, maxPlayers: 1 }), 1);
});

test("人数文案将连续范围折叠为区间并保留离散枚举", () => {
  assert.equal(formatPlayerCounts({ minPlayers: 2, maxPlayers: 8, playerCounts: [2, 3, 4, 5, 6, 7, 8] }), "2～8");
  assert.equal(formatPlayerCounts({ minPlayers: 2, maxPlayers: 6, playerCounts: [2, 3, 4, 5, 6] }), "2～6");
  assert.equal(formatPlayerCounts({ minPlayers: 2, maxPlayers: 10, playerCounts: [2, 4, 6, 8, 10] }), "2 / 4 / 6 / 8 / 10");
  assert.equal(formatPlayerCounts({ minPlayers: 1, maxPlayers: 1, playerCounts: [1] }), "1");
  assert.equal(formatPlayerCounts({ minPlayers: 2, maxPlayers: 2 }), "2");
  assert.equal(formatPlayerCounts({ minPlayers: 2, maxPlayers: 4 }), "2～4");
});

test("区分单机、联机及真实离散席位", () => {
  assert.equal(playerModeLabel({minPlayers:1,maxPlayers:1}),"单机游戏");
  assert.equal(playerModeLabel({minPlayers:1,maxPlayers:4,playerCounts:[1]}),"单机游戏");
  assert.equal(playerModeLabel({minPlayers:1,maxPlayers:4}),"支持单人 · 最多 4 人");
  assert.equal(playerModeLabel({minPlayers:1,maxPlayers:6,playerCounts:[1,3,6]}),"支持单人 · 3 / 6 人");
  assert.equal(playerModeLabel({minPlayers:2,maxPlayers:4}),"2～4 人");
  assert.equal(playerModeLabel({minPlayers:2,maxPlayers:2}),"2 人");
});
