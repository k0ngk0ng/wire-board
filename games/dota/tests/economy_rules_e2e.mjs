import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { ItemRules } from "../shared/items.mjs";
import { NeutralCamps } from "../shared/neutral-camps.mjs";
import { fixed } from "../shared/navigation.mjs";

const output = new URL("../../../.local/dota/validation/economy/", import.meta.url);
await mkdir(output, { recursive: true });
const data = JSON.parse(
  await readFile(new URL("../../../.local/dota/assets/combat.json", import.meta.url)),
);
let rules = new ItemRules(data);
const cases = [];
const record = (name, operation) => {
  rules = new ItemRules(data);
  operation();
  cases.push({ name, passed: true });
};
const named = (name) =>
  Object.values(data.itemCatalog).find((item) => item.name === name).id;
const entry = (id, at = 0, charges = data.itemCatalog[id].initialCharges) => ({
  id,
  charges,
  acquiredAtMs: at,
});
const hero = (gold = 10000) => ({
  id: 77,
  team: 0,
  gold,
  hp: 50000,
  mana: 50000,
  inventory: Array(6).fill(null),
});
const shopFor = (id) => data.shopCatalog.find((shop) => shop.stock.includes(id));
const buy = (unit, id, nowMs = 0, extra = {}) =>
  rules.buy(unit, id, {
    shopId: shopFor(id).id,
    inRange: true,
    nowMs,
    ...extra,
  });
const unchanged = (unit, operation, reason) => {
  const before = JSON.stringify(unit);
  assert.equal(operation().reason, reason);
  assert.equal(JSON.stringify(unit), before);
};

record("gold exact boundary and rejection remain atomic", () => {
  const id = named("Boots of Speed");
  const shop = shopFor(id);
  const cost = shop.offers.find((offer) => offer.itemId === id).cost;
  const unit = hero(cost - 1);
  unchanged(unit, () => buy(unit, id), "insufficient-gold");
  unit.gold++;
  assert.equal(buy(unit, id).ok, true);
  assert.equal(unit.gold, 0);
  assert.equal(unit.inventory[0].id, id);
});

record("shop stock, authority, range and unknown input", () => {
  const unit = hero();
  const id = named("Boots of Speed");
  unchanged(unit, () => buy(unit, id, 0, { inRange: false }), "not-in-range");
  unchanged(unit, () => buy(unit, id, 0, { authorized: false }), "unauthorized");
  unchanged(unit, () => buy(unit, id, 0, { shopId: "missing" }), "unknown-shop");
  unchanged(
    unit,
    () => rules.buy(unit, "xxxx", { nowMs: 0, inRange: true, shopId: shopFor(id).id }),
    "unknown-item",
  );
  const unavailable = data.shopCatalog.find((shop) => !shop.stock.includes(id));
  unchanged(unit, () => buy(unit, id, 0, { shopId: unavailable.id }), "not-in-stock");
});

record("dynamic Observer stocks and Smoke restocks share deterministic shop state", () => {
  const unit = hero();
  assert.equal(buy(unit, "I05G", 0).ok, true);
  unchanged(unit, () => buy(unit, "I05G", 359999), "out-of-stock");
  const snapshot = rules.snapshot();
  const restored = new ItemRules(data);
  restored.restore(snapshot);
  const cloned = JSON.parse(JSON.stringify(unit));
  const context = { shopId: shopFor("I05G").id, inRange: true, nowMs: 360000 };
  assert.deepEqual(restored.buy(cloned, "I05G", context), rules.buy(unit, "I05G", context));
  assert.deepEqual(restored.snapshot(), rules.snapshot());
  assert.equal(unit.inventory.find((item) => item?.id === "I05G").charges, 4);
  const smoke = hero();
  assert.equal(buy(smoke, "I0NG", 360000).ok, true);
  assert.equal(buy(smoke, "I0NG", 360000).ok, true);
  assert.equal(buy(smoke, "I0NG", 360000).ok, true);
  unchanged(smoke, () => buy(smoke, "I0NG", 1079999), "out-of-stock");
  assert.equal(buy(smoke, "I0NG", 1080000).ok, true);
});

record("original source order, recipe scrolls and duplicate ingredients", () => {
  for (const recipe of data.recipes) {
    const unit = hero();
    recipe.effectiveComponents.forEach((id, slot) => {
      unit.inventory[slot] = entry(id);
    });
    const result = rules.combine(unit, 123);
    assert.equal(result.ok, true);
    assert.ok(result.events.some((event) => event.type === "item-combine"));
    assert.equal(unit.inventory.filter(Boolean).length, 1);
    const firstMatch = data.recipes.find((candidate) => {
      const available = [...recipe.effectiveComponents];
      return candidate.effectiveComponents.every((id) => {
        const slot = available.indexOf(id);
        if (slot < 0) return false;
        available.splice(slot, 1);
        return true;
      });
    });
    assert.equal(result.events[0].recipeIndex, firstMatch.index);
  }
  const recipe = data.recipes.find(
    (candidate) => new Set(candidate.effectiveComponents).size < candidate.effectiveComponents.length,
  );
  const unit = hero();
  const unique = [...new Set(recipe.effectiveComponents)];
  unique.forEach((id, slot) => {
    unit.inventory[slot] = entry(id);
  });
  const result = rules.combine(unit, 0);
  assert.ok(!result.events.some((event) => event.recipeIndex === recipe.index));
});

record("six slots accept a completing purchase and reject an uncombined seventh", () => {
  const boots = named("Boots of Speed");
  const gloves = named("Gloves of Haste");
  const agility = named("Boots of Elvenskin");
  const unit = hero();
  unit.inventory = [entry(boots), entry(gloves), ...Array.from({ length: 4 }, () => entry(named("Claymore")))];
  assert.equal(buy(unit, agility).ok, true);
  assert.equal(unit.inventory.length, 6);
  assert.ok(unit.inventory.some((item) => item?.id === named("Power Treads (Agility)")));
  unit.inventory = Array.from({ length: 6 }, () => entry(named("Claymore")));
  unchanged(unit, () => buy(unit, boots), "inventory-full");
});

record("charge stacking, partial pawn values and forbidden automatic activation", () => {
  const id = named("Healing Salve");
  const unit = hero();
  assert.equal(buy(unit, id, 0).ok, true);
  assert.equal(buy(unit, id, 1).ok, true);
  assert.equal(unit.inventory.filter(Boolean).length, 1);
  assert.equal(unit.inventory[0].charges, 2);
  const before = unit.gold;
  const sold = rules.sell(unit, 0, { nowMs: 2, shopId: shopFor(id).id, inRange: true });
  assert.equal(sold.ok, true);
  assert.equal(unit.gold - before, 110);
  unit.inventory[0] = entry(data.roshan.aegis.itemId, 0, 1);
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 0 }), "automatic-item");
  unchanged(unit, () => rules.sell(unit, 0, { nowMs: 0, inRange: true, shopId: shopFor(id).id }), "not-pawnable");
});

record("consumables consume once and cooldown uses the exact millisecond", () => {
  const id = named("Cheese");
  const unit = hero();
  unit.inventory[0] = entry(id, 0, 2);
  const used = rules.use(unit, 0, { nowMs: 100 });
  assert.equal(used.ok, true);
  assert.equal(unit.inventory[0].charges, 1);
  assert.equal(used.events[0].effect.hpHundredths, 250000);
  assert.equal(used.events[0].effect.manaHundredths, 100000);
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 40099 }), "cooldown");
  assert.equal(rules.use(unit, 0, { nowMs: 40100 }).ok, true);
  assert.equal(unit.inventory[0], null);
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 40100 }), "empty-slot");
});

record("targeted use validates input before mutation and bottle changes original forms", () => {
  const unit = hero();
  unit.inventory[0] = entry("I05G", 0, 2);
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 0 }), "invalid-target");
  unit.mana = 499;
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 0, point: { x: 0, y: 0 } }), "insufficient-mana");
  unit.mana = 500;
  assert.equal(rules.use(unit, 0, { nowMs: 0, point: { x: 0, y: 0 } }).ok, true);
  assert.equal(unit.inventory[0].charges, 1);
  unit.inventory[1] = entry("I0AP");
  assert.equal(rules.use(unit, 1, { nowMs: 0 }).ok, true);
  assert.equal(unit.inventory[1].id, "I0AO");
  unchanged(unit, () => rules.use(unit, 1, { nowMs: 499 }), "cooldown");
  assert.equal(rules.use(unit, 1, { nowMs: 500 }).ok, true);
  assert.equal(unit.inventory[1].id, "I0AN");
});

record("native attributes aggregate while boot movement uses the strongest bonus", () => {
  const unit = hero();
  unit.inventory = [entry(named("Boots of Speed")), entry(named("Boots of Speed")), entry(named("Ironwood Branch")), null, null, null];
  const effects = rules.effects(unit);
  assert.equal(effects.moveSpeed, 50);
  assert.equal(effects.strength, 1);
  assert.equal(effects.agility, 1);
  assert.equal(effects.intelligence, 1);
});

record("new bottles use the original full form and charged healing consumes its recorded charges", () => {
  const unit = hero();
  assert.equal(buy(unit, "I0AV").ok, true);
  assert.equal(unit.inventory[0].id, "I0AP");
  const stick = named("Magic Stick");
  unit.inventory[1] = entry(stick, 0, 3);
  const result = rules.use(unit, 1, { nowMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.events[0].effect.hpHundredths, 4500);
  assert.equal(result.events[0].effect.manaHundredths, 4500);
  assert.equal(unit.inventory[1].charges, 0);
  unchanged(unit, () => rules.use(unit, 1, { nowMs: 100000 }), "no-charges");
});

record("native active items retain source damage, target and three second blink damage lock", () => {
  const unit = hero();
  unit.inventory[0] = entry("I09M");
  unchanged(unit, () => rules.use(unit, 0, { nowMs: 0 }), "invalid-target");
  assert.equal(rules.use(unit, 0, { nowMs: 0, targetId: 88 }).events[0].effect.damageHundredths, 40000);
  unit.inventory[1] = entry("I0MI");
  assert.equal(rules.use(unit, 1, { nowMs: 0 }).events[0].effect.manaHundredths, 13500);
  unit.inventory[2] = entry("I04H");
  unit.lastPlayerDamageAtMs = 0;
  unchanged(unit, () => rules.use(unit, 2, { nowMs: 2999, point: { x: 100, y: 100 } }), "damage-lock");
  assert.equal(rules.use(unit, 2, { nowMs: 3000, point: { x: 100, y: 100 } }).ok, true);
});

record("Aegis death and held expiry preserve original timers", () => {
  const unit = hero();
  unit.inventory[2] = entry(data.roshan.aegis.itemId, 0, 1);
  const death = rules.death(unit, { nowMs: 500 });
  assert.equal(death.ok, true);
  assert.equal(death.events[0].reviveAtMs, 5500);
  assert.equal(unit.inventory[2], null);
  assert.equal(rules.death(unit, { nowMs: 500 }).events.length, 0);
  unit.inventory[1] = entry(data.roshan.aegis.itemId, 0, 1);
  const expired = rules.expireAegis(unit, { nowMs: 300000 });
  assert.equal(unit.inventory[1], null);
  assert.equal(expired.events[0].effect.ticks, 5);
  unit.inventory[1] = entry(data.roshan.aegis.itemId, 0, 1);
  unit.inventory[2] = entry(data.roshan.aegis.itemId, 0, 1);
  rules.expireAegis(unit, { nowMs: 300001 });
  assert.equal(unit.inventory[1], null);
  assert.ok(unit.inventory[2]);
});

const campEvents = (events) => events.filter((event) => event.type === "neutral-spawn" && event.kind === "camp");
const roshanEvent = (events) => events.find((event) => event.type === "neutral-spawn" && event.kind === "roshan");
const asEntities = (events) => events.flatMap((event) => event.units ?? []);

record("initial Roshan and thirty second camps have no duplicate spawns", () => {
  const camps = new NeutralCamps(data, { seed: 123 });
  const initial = camps.advance(0, []);
  assert.ok(roshanEvent(initial));
  assert.equal(campEvents(initial).length, 0);
  assert.equal(campEvents(camps.advance(29999, [])).length, 0);
  const first = campEvents(camps.advance(30000, []));
  assert.equal(first.length, 12);
  assert.equal(campEvents(camps.advance(30000, [])).length, 0);
  assert.equal(campEvents(camps.advance(60000, [])).length, 0);
});

record("dead, removed and excluded objects do not block but every rectangle edge does", () => {
  const source = data.neutralCamps.camps[0];
  const [left, bottom, right, top] = source.blockRect;
  for (const [x, y] of [[left, bottom], [left, top], [right, bottom], [right, top]]) {
    const camps = new NeutralCamps(data, { seed: 1 });
    const blocker = { id: 9999, key: "H001", x: x * fixed, y: y * fixed, hp: 1 };
    const events = campEvents(camps.advance(30000, [blocker]));
    assert.ok(!events.some((event) => event.campId === source.id));
  }
  for (const extra of [{ hp: 0 }, { removed: true }, { key: data.neutralCamps.blocking.ignoreUnitIds[0] }, { abilities: data.neutralCamps.blocking.ignoreAbilityIds }]) {
    const camps = new NeutralCamps(data, { seed: 1 });
    const blocker = { id: 9999, key: "H001", x: source.spawn[0] * fixed, y: source.spawn[1] * fixed, hp: 1, ...extra };
    assert.ok(campEvents(camps.advance(30000, [blocker])).some((event) => event.campId === source.id));
  }
});

record("camp kills reward once and refresh avoids the previous combination", () => {
  const camps = new NeutralCamps(data, { seed: 234 });
  const first = campEvents(camps.advance(30000, []));
  let matchId = 1;
  for (const unit of asEntities(first)) {
    camps.attach(unit.token, matchId);
    const killed = { ...unit, id: matchId++ };
    assert.equal(camps.kill(killed, { id: 77, team: 0 }, 30001).ok, true);
    assert.equal(camps.kill(killed, { id: 77, team: 0 }, 30001).reason, "already-dead");
  }
  const next = campEvents(camps.advance(60000, []));
  assert.equal(next.length, 12);
  for (const event of next) {
    assert.notEqual(event.groupId, first.find((before) => before.campId === event.campId).groupId);
  }
});

record("pulling a living camp outside its rectangle permits original camp stacking", () => {
  const camps = new NeutralCamps(data, { seed: 345 });
  const first = campEvents(camps.advance(30000, []));
  const moved = asEntities(first).map((unit, index) => {
    camps.attach(unit.token, index + 1);
    return { ...unit, id: index + 1, x: 100000 * fixed, y: 100000 * fixed };
  });
  const next = campEvents(camps.advance(60000, moved));
  assert.equal(next.length, 12);
  assert.ok(camps.snapshot().units.filter((unit) => unit.alive).length > moved.length);
});

record("Roshan returns on second and alternating outside checks without resetting inside", () => {
  const camps = new NeutralCamps(data, { seed: 456 });
  const unit = roshanEvent(camps.advance(0, [])).units[0];
  camps.attach(unit.token, 901);
  const outside = { ...unit, id: 901, x: 100000 * fixed, y: 100000 * fixed };
  assert.equal(camps.advance(10000, [outside]).filter((event) => event.type === "neutral-return").length, 0);
  assert.equal(camps.advance(20000, [outside]).filter((event) => event.type === "neutral-return").length, 1);
  const home = { ...unit, id: 901 };
  camps.advance(30000, [home]);
  assert.equal(camps.advance(40000, [outside]).filter((event) => event.type === "neutral-return").length, 0);
  camps.advance(50000, [home]);
  assert.equal(camps.advance(60000, [outside]).filter((event) => event.type === "neutral-return").length, 1);
});

record("Roshan rewards, held Aegis expiry and minimum respawn are exact", () => {
  const camps = new NeutralCamps(data, { random: (minimum) => minimum });
  const spawned = roshanEvent(camps.advance(0, []));
  const unit = spawned.units[0];
  camps.attach(unit.token, 800);
  const death = camps.kill({ ...unit, id: 800 }, { id: 77, team: 1 }, 1000);
  assert.equal(death.ok, true);
  assert.equal(death.events.find((event) => event.type === "neutral-reward").teamGoldEach, 200);
  assert.equal(death.events.filter((event) => event.type === "item-drop").length, 1);
  assert.equal(camps.advance(300999, []).filter((event) => event.type === "aegis-expire").length, 0);
  assert.equal(camps.advance(301000, []).filter((event) => event.type === "aegis-expire").length, 1);
  assert.equal(roshanEvent(camps.advance(480999, [])), undefined);
  const second = roshanEvent(camps.advance(481000, []));
  assert.equal(second.units[0].maxHp, (7500 + 600) * 100);
  assert.deepEqual(second.units[0].drops.map((drop) => drop.id), [data.roshan.aegis.itemId]);
  camps.attach(second.units[0].token, 801);
  camps.kill({ ...second.units[0], id: 801 }, { id: 77, team: 1 }, 481001);
  const third = roshanEvent(camps.advance(961001, []));
  assert.deepEqual(third.units[0].drops.map((drop) => drop.id), [data.roshan.cheese.itemId, data.roshan.aegis.itemId]);
});

record("maximum respawn, snapshot replay and invalid time do not drift", () => {
  const maximum = new NeutralCamps(data, { random: (_, upper) => upper });
  const unit = roshanEvent(maximum.advance(0, [])).units[0];
  maximum.attach(unit.token, 900);
  maximum.kill({ ...unit, id: 900 }, { id: 77, team: 0 }, 0);
  assert.equal(roshanEvent(maximum.advance(659999, [])), undefined);
  assert.ok(roshanEvent(maximum.advance(660000, [])));
  const camps = new NeutralCamps(data, { seed: 4321 });
  camps.advance(0, []);
  const snapshot = camps.snapshot();
  const restored = new NeutralCamps(data, { seed: 1 });
  restored.restore(snapshot);
  assert.deepEqual(restored.advance(30000, []), camps.advance(30000, []));
  assert.deepEqual(restored.snapshot(), camps.snapshot());
  const before = JSON.stringify(camps.snapshot());
  assert.throws(() => camps.advance(29999, []), /time/);
  assert.equal(JSON.stringify(camps.snapshot()), before);
  assert.throws(() => restored.restore({}), /snapshot/);
  const invalidPool = JSON.parse(before);
  invalidPool.previousGroups = "bad";
  assert.throws(() => restored.restore(invalidPool), /snapshot/);
  const invalidRoshan = JSON.parse(before);
  invalidRoshan.roshan.token = invalidRoshan.units.find((entry) => entry.neutralKind === "camp").token;
  assert.throws(() => restored.restore(invalidRoshan), /snapshot/);
});

const result = {
  passed: true,
  caseCount: cases.length,
  recipeRowsExercised: data.recipes.length,
  cases,
  sourceSha256: createHash("sha256").update(JSON.stringify(data)).digest("hex"),
};
await writeFile(new URL("rules-result.json", output), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result)}\n`);
