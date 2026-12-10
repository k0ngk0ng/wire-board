import { fixed, distance } from "./navigation.mjs";

export const teams = ["sentinel", "scourge"];
export const heroes = ["sven", "sniper"];
export const lanes = ["top", "middle", "bottom"];
export const spawn = [
  [-6864, -6784],
  [6400, 6096],
];
export const rangedSpawns = [
  { top: [-6192, -4304], middle: [-4832, -5648], bottom: [-4096, -6720] },
  { top: [2896, 5520], middle: [4240, 3904], bottom: [6176, 3600] },
];
export const damageFactors = {
  hero: { none: 100, hero: 100, fort: 50 },
  normal: { none: 100, hero: 75, fort: 70 },
  pierce: { none: 150, hero: 50, fort: 35 },
  siege: { none: 100, hero: 75, fort: 150 },
  chaos: { none: 100, hero: 100, fort: 40 },
  magic: { none: 100, hero: 75, fort: 35 },
};
export const ticks = (ms) => Math.ceil(ms / 50);
export const worldPoint = (x, y) => ({
  x: Math.round(x * fixed),
  y: Math.round(y * fixed),
});

export function heroStats(match, unit) {
  const data = match.data.heroes[unit.key];
  const attributes = {};
  const bonuses = {};
  for (const index of unit.bag) {
    const effects = match.data.items[match.itemIds[index]].effects;
    for (const [key, value] of Object.entries(effects)) {
      if (typeof value !== "number") continue;
      bonuses[key] =
        key === "moveSpeed"
          ? Math.max(bonuses[key] ?? 0, value)
          : (bonuses[key] ?? 0) + value;
    }
  }
  for (const attr of ["STR", "AGI", "INT"]) {
    attributes[attr] =
      (unit.attributeRank ?? 0) * match.data.attributeBonus.bonus +
      data.attributesLevel1[attr] +
      Math.floor((data.attributeGainTenths[attr] * (unit.level - 1)) / 10) +
      (bonuses[
        { STR: "strength", AGI: "agility", INT: "intelligence" }[attr]
      ] ?? 0) +
      (bonuses.all ?? 0);
  }
  const primary = attributes[data.primary];
  const dice = data.attackDice;
  const base = dice.base + primary;
  const damage = bonuses.damage ?? 0;
  const warcry = unit.warcryUntil > match.frame ? unit.warcryArmor : 0;
  const strength = unit.strengthUntil > match.frame ? unit.strengthBonus : 0;
  const armor =
    data.armorBaseHundredths + attributes.AGI * data.armorPerAgilityHundredths;
  const percent = Math.max(
    20,
    100 +
      attributes.AGI +
      Math.round((bonuses.attackSpeedBasisPoints ?? 0) / 100) -
      (unit.attackSlowUntil > match.frame ? 100 : 0),
  );
  const slow = unit.slowUntil > match.frame ? unit.slowPercent : 0;
  const speed = Math.min(
    522,
    Math.max(
      100,
      Math.round(
        ((data.moveSpeed + (bonuses.moveSpeed ?? 0)) *
          (warcry ? 112 : 100) *
          (100 - slow)) /
          10000,
      ),
    ),
  );
  const aim =
    unit.key === "sniper" && unit.skills[2]
      ? match.rank(unit, 2).rangeBonus
      : 0;
  return {
    ...attributes,
    speed,
    hp:
      (data.baseHp + data.hpPerStrength * attributes.STR + (bonuses.hp ?? 0)) *
      100,
    mana:
      (attributes.INT * data.manaPerIntelligence + (bonuses.mana ?? 0)) * 100,
    min: Math.floor(((base + dice.count) * (100 + strength)) / 100) + damage,
    max:
      Math.floor(((base + dice.count * dice.sides) * (100 + strength)) / 100) +
      damage,
    armor100: armor + ((bonuses.armor ?? 0) + warcry) * 100,
    range: data.range + (aim ?? 0),
    interval: Math.max(
      2,
      ticks(Math.round((data.baseAttackTimeMs * 100) / percent)),
    ),
    windup: Math.max(
      1,
      ticks(Math.round((data.baseAttackPointMs * 100) / percent)),
    ),
    projectile: data.attackProjectileSpeed,
    hpRegen:
      data.hpRegenHundredths +
      attributes.STR * 3 +
      (bonuses.hpRegenHundredths ?? 0),
    manaRegen: Math.round(
      ((data.manaRegenHundredths + attributes.INT * 4) *
        (10000 + (bonuses.manaRegenBasisPoints ?? 0))) /
        10000,
    ),
  };
}

export function armorDamage(raw, armor100) {
  if (armor100 >= 0) return Math.round((raw * 10000) / (10000 + armor100 * 6));
  return Math.round(raw * (2 - Math.pow(0.94, -armor100 / 100)));
}

export function baseUnit(id, kind, team, key, xy, hp) {
  return {
    id,
    kind,
    team,
    key,
    ...worldPoint(...xy),
    hp: Math.round(hp * 100),
    maxHp: Math.round(hp * 100),
    mana: 0,
    maxMana: 0,
    radius: kind === "structure" ? 96 : 24,
    route: [],
    cursor: 0,
    order: null,
    target: 0,
    nextAttack: 0,
    windup: null,
    stunUntil: 0,
    slowUntil: 0,
    slowPercent: 0,
    warcryUntil: 0,
    warcryArmor: 0,
    strengthUntil: 0,
    strengthBonus: 0,
    nextPath: 0,
    waypoint: 0,
    action: "stand",
    actionAt: 0,
    facing: 0,
  };
}

export function shopInReach(match, hero, index) {
  const raw = match.itemIds[index];
  return match.shops.some(
    (shop) => shop.stock.includes(raw) && distance(shop, hero) <= 1200,
  );
}
