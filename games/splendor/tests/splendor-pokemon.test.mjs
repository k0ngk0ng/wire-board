import assert from "node:assert/strict";
import test from "node:test";
import {
  pokemonBallNames,
  pokemonCanBuy,
  pokemonCanReserve,
  pokemonDefaultPayment,
  pokemonEvolveChoices,
  pokemonPaymentError,
  pokemonRulesLabel,
} from "../web/splendor-pokemon-state.ts";

test("pokemon ball names and rules label reflect pokemon expansion theme", () => {
  assert.equal(pokemonBallNames.length, 6);
  assert.equal(pokemonBallNames[5], "大师球");
  assert.equal(pokemonRulesLabel({ pokemon: true }), "宝可梦扩展包");
});

test("rare and legendary pokemon cannot be reserved and legendary requires master ball", () => {
  const rare = { id: 201, tier: 4, points: 4, color: 1, bonusCount: 2, rarity: "rare", pokemonId: "snorlax", pokemonName: "卡比兽", cost: [2, 0, 2, 2, 2] };
  const legendary = { id: 301, tier: 5, points: 5, color: 3, bonusCount: 2, rarity: "legendary", pokemonId: "mewtwo", pokemonName: "超梦", cost: [0, 3, 3, 0, 3] };
  const normal = { id: 1, tier: 1, points: 0, color: 0, pokemonId: "bulbasaur", pokemonName: "妙蛙种子", cost: [0, 1, 1, 1, 0] };

  assert.equal(pokemonCanReserve(normal), true);
  assert.equal(pokemonCanReserve(rare), false);
  assert.equal(pokemonCanReserve(legendary), false);

  const playerNoMaster = {
    tokens: [0, 3, 3, 0, 3, 0],
    bonus: [0, 3, 3, 0, 3],
    reserved: [],
    cards: [],
    nobles: [],
    score: 0,
  };
  assert.equal(pokemonCanBuy(playerNoMaster, legendary), false);
  assert.match(pokemonPaymentError(playerNoMaster, legendary, [0, 0, 0, 0, 0, 0]), /大师球/);

  const playerWithMaster = { ...playerNoMaster, tokens: [0, 0, 0, 0, 0, 1] };
  assert.equal(pokemonCanBuy(playerWithMaster, legendary), true);
  const defPay = pokemonDefaultPayment(playerWithMaster, legendary);
  assert.deepEqual(defPay, [0, 0, 0, 0, 0, 1]);
  assert.equal(pokemonPaymentError(playerWithMaster, legendary, defPay), "");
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
        evolveChoices: [{ fromId: 1, toId: 45, fromName: "妙蛙种子", toName: "妙蛙草", source: "market" }],
        players: [{ tokens: [0, 0, 0, 0, 0, 0], bonus: [3, 0, 0, 0, 0], cards: [], nobles: [], score: 1 }],
        market: [[], [], [], [], []],
        bank: [4, 4, 4, 4, 4, 5],
        nobles: [],
        remaining: [36, 26, 16, 4, 4],
        lastRound: false,
      },
    },
  };
  const choices = pokemonEvolveChoices(room);
  assert.equal(choices.length, 1);
  assert.equal(choices[0].toId, 45);
});
