import { fixed, distance } from "./navigation.mjs";
import { ticks, worldPoint } from "./combat-rules.mjs";

export function castSpell(match, source, order) {
  const slot = order.arg,
    target = match.units.get(order.target);
  const allowed = match.canCast(source, slot, target);
  match.clearOrder(source);
  if (!allowed) return;
  const rank = match.rank(source, slot);
  source.mana -= rank.mana * 100;
  source.cooldowns[slot] = match.frame + ticks(rank.cooldownMs);
  source.action = "spell";
  source.actionAt = match.frame;
  match.emit("cast", {
    source: source.id,
    target: target?.id ?? 0,
    skill: slot,
    x: order.x,
    y: order.y,
  });
  if (source.key === "sven" && slot === 2) {
    for (const ally of match.units.values()) {
      if (
        ally.team === source.team &&
        ally.hp > 0 &&
        ally.kind !== "structure" &&
        distance(source, ally) <= rank.aoe
      ) {
        ally.warcryUntil = match.frame + ticks(rank.durationMs);
        ally.warcryArmor = rank.armorBonus;
      }
    }
  } else if (source.key === "sven" && slot === 3) {
    source.strengthUntil = match.frame + ticks(rank.durationMs);
    source.strengthBonus = Math.round(rank.damageBonusBasisPoints / 100);
  } else if (source.key === "sniper" && slot === 0) {
    source.charges--;
    if (!source.chargeAt)
      source.chargeAt =
        match.frame + ticks(match.data.abilities.A2ZO.chargeRestoreMs);
    match.zones.push({
      source: source.id,
      ...worldPoint(order.x, order.y),
      first: match.frame + ticks(rank.initialDelayMs),
      next: match.frame + ticks(rank.initialDelayMs),
      remaining: rank.ticks,
      rank: source.skills[slot],
    });
  } else if (target) {
    match.effects.push({
      homing: source.key === "sven",
      travelMs: 0,
      kind: "spell",
      source: source.id,
      target: target.id,
      skill: slot,
      rank: source.skills[slot],
      amount: rank.damage * 100,
      x: source.x,
      y: source.y,
      begin: match.frame,
      at:
        match.frame +
        Math.max(
          1,
          ticks(
            (distance(source, target) * 1000) /
              (match.data.abilities[
                match.data.heroes[source.key].abilities[slot]
              ].projectileSpeed ??
                match.data.heroes[source.key].spell.projectileSpeed),
          ),
        ),
    });
  }
}

export function spellImpact(match, source, target, hit) {
  const rank = match.rank(source, hit.skill, hit.rank);
  const victims =
    source.key === "sven"
      ? [...match.units.values()].filter(
          (u) =>
            u.team !== source.team &&
            u.hp > 0 &&
            u.kind !== "structure" &&
            distance(u, target) <= rank.aoe,
        )
      : [target];
  for (const victim of victims) {
    match.damage(source, victim, hit.amount, "magic");
    if (rank.stunMs && victim.hp > 0) {
      victim.stunUntil = Math.max(
        victim.stunUntil,
        match.frame + ticks(rank.stunMs),
      );
      if (victim.windup && victim.windup.type !== "attack")
        match.clearOrder(victim);
      victim.windup = null;
    }
  }
  match.emit("impact", {
    source: source.id,
    target: target.id,
    skill: hit.skill,
    x: Math.round(target.x / fixed),
    y: Math.round(target.y / fixed),
  });
}

export function updateSpells(match) {
  for (const effect of match.effects) {
    if (!effect.homing || effect.begin === match.frame) continue;
    const target = match.units.get(effect.target);
    if (!target) {
      effect.at = match.frame;
      continue;
    }
    effect.travelMs += 50;
    effect.at = match.frame + 1;
    const step = 35 * fixed;
    while (effect.travelMs >= 35) {
      effect.travelMs -= 35;
      const dx = target.x - effect.x,
        dy = target.y - effect.y,
        d = Math.round(Math.hypot(dx, dy));
      if (d <= 2 * step) {
        effect.x = target.x;
        effect.y = target.y;
        effect.at = match.frame;
        break;
      }
      effect.x += Math.round((dx * step) / d);
      effect.y += Math.round((dy * step) / d);
    }
  }
  for (const hero of match.players) {
    if (
      hero?.key === "sniper" &&
      hero.chargeAt &&
      match.frame >= hero.chargeAt
    ) {
      hero.charges++;
      hero.chargeAt =
        hero.charges >= 3
          ? 0
          : match.frame + ticks(match.data.abilities.A2ZO.chargeRestoreMs);
    }
  }
  for (const zone of match.zones) {
    if (zone.next > match.frame) continue;
    const source = match.units.get(zone.source),
      rank = match.rank(source, 0, zone.rank);
    for (const unit of match.units.values()) {
      if (
        unit.team === source.team ||
        unit.hp <= 0 ||
        unit.kind === "structure" ||
        distance(unit, zone) > rank.aoe
      )
        continue;
      if (!unit.shrapnelAt || match.frame >= unit.shrapnelAt + 20) {
        match.damage(source, unit, rank.damagePerSecond * 100, "magic");
        unit.shrapnelAt = match.frame;
      }
      unit.slowUntil = match.frame + 20;
      unit.slowPercent = Math.round(rank.moveSlowBasisPoints / 100);
    }
    if (zone.remaining > 1)
      match.emit("shrapnelPulse", {
        source: source.id,
        skill: 0,
        x: Math.round(zone.x / fixed),
        y: Math.round(zone.y / fixed),
      });
    zone.remaining--;
    zone.next += 20;
  }
  match.zones = match.zones.filter((zone) => zone.remaining > 0);
}
