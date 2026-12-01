import assert from "node:assert/strict";
import test from "node:test";
import {
  pokemonBackArtwork,
  pokemonBallArtwork,
  pokemonBallNames,
  pokemonCanBuy,
  pokemonCanReserve,
  pokemonCardArtwork,
  pokemonDefaultPayment,
  pokemonEvolveChoices,
  pokemonNeedsMaster,
  pokemonPaymentError,
  pokemonRulesLabel,
} from "../web/splendor-pokemon-state.ts";

test("official pokemon ball names and rules label match Splendor Pokemon", () => {
  assert.deepEqual(pokemonBallNames, [
    "先机球",
    "治愈球",
    "超级球",
    "高级球",
    "精灵球",
    "大师球",
  ]);
  assert.equal(pokemonRulesLabel({ pokemon: true }), "宝可梦扩展包");
});

test("both rare and legendary pokemon cannot be reserved and require master ball", () => {
  const rare = {
    id: 201,
    tier: 4,
    points: 0,
    color: 1,
    bonusCount: 2,
    rarity: "rare",
    pokemonId: "rr_08",
    pokemonName: "卡比兽",
    cost: [0, 0, 0, 2, 3],
  };
  const legendary = {
    id: 301,
    tier: 5,
    points: 2,
    color: 3,
    bonusCount: 2,
    rarity: "legendary",
    pokemonId: "lg_07",
    pokemonName: "超梦",
    cost: [0, 3, 3, 0, 3],
  };
  const normal = {
    id: 1,
    tier: 1,
    points: 1,
    color: 2,
    pokemonId: "s1_01",
    pokemonName: "小火龙",
    cost: [0, 2, 0, 3, 0],
  };

  assert.equal(pokemonCanReserve(normal), true);
  assert.equal(pokemonCanReserve(rare), false);
  assert.equal(pokemonCanReserve(legendary), false);
  assert.equal(pokemonNeedsMaster(normal), false);
  assert.equal(pokemonNeedsMaster(rare), true);
  assert.equal(pokemonNeedsMaster(legendary), true);

  const playerNoMaster = {
    tokens: [0, 3, 3, 2, 3, 0],
    bonus: [0, 3, 3, 2, 3],
    reserved: [],
    cards: [],
    nobles: [],
    score: 0,
  };
  assert.equal(pokemonCanBuy(playerNoMaster, rare), false);
  assert.match(pokemonPaymentError(playerNoMaster, rare, [0, 0, 0, 0, 0, 0]), /大师球/);
  assert.equal(pokemonCanBuy(playerNoMaster, legendary), false);
  assert.match(pokemonPaymentError(playerNoMaster, legendary, [0, 0, 0, 0, 0, 0]), /大师球/);

  const playerWithMaster = { ...playerNoMaster, tokens: [0, 0, 0, 0, 0, 1] };
  assert.equal(pokemonCanBuy(playerWithMaster, rare), true);
  assert.deepEqual(pokemonDefaultPayment(playerWithMaster, rare), [0, 0, 0, 0, 0, 1]);
  assert.equal(pokemonPaymentError(playerWithMaster, rare, [0, 0, 0, 0, 0, 1]), "");

  assert.equal(pokemonCanBuy(playerWithMaster, legendary), true);
  const defPay = pokemonDefaultPayment(playerWithMaster, legendary);
  assert.deepEqual(defPay, [0, 0, 0, 0, 0, 1]);
  assert.equal(pokemonPaymentError(playerWithMaster, legendary, defPay), "");
});

test("official pokemon artwork atlases resolve exact sprite coordinates for all pools", () => {
  const base = "https://cdn.example.test";
  assert.equal(pokemonCardArtwork("", "s1_01"), undefined);
  assert.equal(pokemonCardArtwork(base, "unknown"), undefined);

  const s1First = pokemonCardArtwork(base, "s1_01");
  assert.equal(s1First?.backgroundImage, `url("${base}/splendor/pokemon/stage1-v1.webp")`);
  assert.equal(s1First?.backgroundSize, "700% 500%");
  assert.equal(s1First?.backgroundPosition, "0% 0%");

  const s1Last = pokemonCardArtwork(base, "s1_35");
  assert.equal(s1Last?.backgroundPosition, "100% 100%");

  const s2Last = pokemonCardArtwork(base, "s2_30");
  assert.equal(s2Last?.backgroundImage, `url("${base}/splendor/pokemon/stage2-v1.webp")`);
  assert.equal(s2Last?.backgroundSize, "600% 500%");
  assert.equal(s2Last?.backgroundPosition, "100% 100%");

  const s3Last = pokemonCardArtwork(base, "s3_15");
  assert.equal(s3Last?.backgroundImage, `url("${base}/splendor/pokemon/stage3-v1.webp")`);
  assert.equal(s3Last?.backgroundSize, "500% 300%");
  assert.equal(s3Last?.backgroundPosition, "100% 100%");

  const rrFirst = pokemonCardArtwork(base, "rr_01");
  assert.equal(rrFirst?.backgroundImage, `url("${base}/splendor/pokemon/special-v1.webp")`);
  assert.equal(rrFirst?.backgroundSize, "500% 400%");
  assert.equal(rrFirst?.backgroundPosition, "0% 0%");

  const lgLast = pokemonCardArtwork(base, "lg_10");
  assert.equal(lgLast?.backgroundImage, `url("${base}/splendor/pokemon/special-v1.webp")`);
  assert.equal(lgLast?.backgroundPosition, "100% 100%");

  const back3 = pokemonBackArtwork(base, 2);
  assert.equal(back3?.backgroundImage, `url("${base}/splendor/pokemon/backs-v1.webp")`);
  assert.equal(back3?.backgroundSize, "500% 100%");
  assert.equal(back3?.backgroundPosition, "50% 0%");

  const masterBall = pokemonBallArtwork(base, 5);
  assert.equal(masterBall?.backgroundImage, `url("${base}/splendor/pokemon/balls-v1.webp")`);
  assert.equal(masterBall?.backgroundSize, "600% 100%");
  assert.equal(masterBall?.backgroundPosition, "100% 0%");
});

test("pokemon evolve choices extracts active turn evolution pairs cleanly", () => {
  const room = {
    id: "r1",
    status: "playing",
    spectating: false,
    you: 0,
    seats: [{ id: "u0", name: "训练家", autoPlay: false }],
    game: {
      turn: 0,
      phase: "gem_evolve",
      finished: false,
      splendor: {
        options: { pokemon: true },
        evolveChoices: [{ fromId: 1, toId: 45, fromName: "小火龙", toName: "火恐龙", source: "market" }],
        players: [{ tokens: [0, 0, 0, 0, 0, 0], bonus: [3, 0, 0, 0, 0], cards: [], nobles: [], score: 1 }],
        market: [[], [], [], [], []],
        bank: [4, 4, 4, 4, 4, 5],
        nobles: [],
        remaining: [31, 26, 11, 4, 4],
        lastRound: false,
      },
    },
  };
  const choices = pokemonEvolveChoices(room);
  assert.equal(choices.length, 1);
  assert.equal(choices[0].toId, 45);
});
