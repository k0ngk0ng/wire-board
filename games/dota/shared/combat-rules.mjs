import {distance}from "./navigation.mjs";
import {heroKeys,heroKit}from "./hero-kits/registry.mjs";
import {slowModifiers,slowedSpeed,skillArmor,skillAttackBonus,skillAttackPercentBonus,speedModifiers}from "./skill-modifiers.mjs";
import {attributeAbility}from "./attribute-bonus.mjs";
import {nativeAttributeAdjustments}from "./native-attributes.mjs";
import {nativeRoarDamageBonus}from "./powerups.mjs";
export {normalizedAttackType}from "./native-damage.mjs";
export {ticks,worldPoint,baseUnit}from "./simulation-units.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";

export const teams = ["sentinel", "scourge"];
export const heroes = heroKeys;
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
export function heroStats(match, unit) {
  const data = match.blueprint(unit);
  let attributes = {};
  const bonuses=match.itemRules.effects(unit);
  const permanent=nativeAttributeAdjustments(unit);
  for (const attr of ["STR", "AGI", "INT"]) {
    attributes[attr] =
      (unit.attributeRank ?? 0) * (attributeAbility(match,unit)?.bonus??0) +
      data.attributesLevel1[attr] +
      Math.floor(((data.attributeGainHundredths?.[attr]??data.attributeGainTenths[attr]*10) * (unit.level - 1)) / 100) +
      permanent[attr] +
      (bonuses[
        { STR: "strength", AGI: "agility", INT: "intelligence" }[attr]
      ] ?? 0) +
      (bonuses.all ?? 0);
  }
  attributes=heroKit(unit.key)?.modifyAttributes?.(match,unit,attributes)??attributes;
  const primary = attributes[data.primary];
  const dice = data.attackDice;
  const base = dice.base + primary;
  const skillDamage=skillAttackBonus(unit,match.frame);
  const damage = (bonuses.damage ?? 0)+Math.floor(skillDamage/100)+nativeRoarDamageBonus(match,unit);
  const warcry = unit.warcryUntil > match.frame ? unit.warcryArmor : 0;
  const strength = unit.strengthUntil > match.frame ? unit.strengthBonus : 0;
  const attackPercent=Math.max(0,10000+strength*100+skillAttackPercentBonus(unit,match.frame));
  const armor =
    data.armorBaseHundredths + attributes.AGI * data.armorPerAgilityHundredths;
  const modifiers=slowModifiers(unit,match.frame),positive=speedModifiers(unit,match.frame);
  const percent = Math.max(
    2000,
    10000 + attributes.AGI*100 + (bonuses.attackSpeedBasisPoints ?? 0)+positive.attack - modifiers.attack,
  );
  const speed = slowedSpeed(Math.round((data.moveSpeed+(bonuses.moveSpeed??0))*(10000+(warcry?1200:0)+positive.move)/10000),modifiers);
  const manaUnclamped=((data.baseMana??0)+attributes.INT*data.manaPerIntelligence+(bonuses.mana??0))*100;
  const stats = {
    ...attributes,
    speed,
    hp:
      (data.baseHp + data.hpPerStrength * attributes.STR + (bonuses.hp ?? 0)) *
      100,
    mana:Math.max(0,manaUnclamped),
    manaUnclamped,
    min: Math.floor(((base + dice.count) * attackPercent) / 10000) + damage,
    max:
      Math.floor(((base + dice.count * dice.sides) * attackPercent) / 10000) +
      damage,
    damageRemainderHundredths:skillDamage-Math.floor(skillDamage/100)*100,
    armor100: armor + ((bonuses.armor ?? 0) + warcry) * 100+skillArmor(unit,match.frame),
    range: data.range,
    interval: Math.max(
      2,
      ticks(Math.round((data.baseAttackTimeMs * 10000) / percent)),
    ),
    windup: Math.max(
      1,
      ticks(Math.round((data.baseAttackPointMs * 10000) / percent)),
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
  return heroKit(unit.key)?.modifyStats?.(match,unit,stats)??stats;
}

export function armorDamage(raw, armor100) {
  if (armor100 >= 0) return Math.round((raw * 10000) / (10000 + armor100 * 6));
  return Math.round(raw * (2 - Math.pow(0.94, -armor100 / 100)));
}

export function shopInReach(match, hero, index) {
  const raw = match.itemIds[index];
  return match.shops.some(
    (shop) => shop.stock.includes(raw) && distance(shop, hero) <= 1200,
  );
}
