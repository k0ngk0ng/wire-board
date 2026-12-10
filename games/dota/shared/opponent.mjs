import { distance, fixed } from "./navigation.mjs";
import { spawn, teams, worldPoint, shopInReach } from "./combat-rules.mjs";

export function computerOrder(match, actor) {
  const hero = match.hero(actor);
  if (
    !hero ||
    hero.hp <= 0 ||
    match.phase !== "playing" ||
    hero.stunUntil > match.frame
  )
    return null;
  const op = (type, fields = {}) => ({ type, actor, arg: 0, ...fields });
  if (hero.points) {
    for (const slot of [3, 0, 1, 2]) {
      const rank = hero.skills[slot];
      if (
        rank < (slot === 3 ? 3 : 4) &&
        hero.level >= (slot === 3 ? [6, 11, 16][rank] : 1 + rank * 2)
      )
        return op("learn", { arg: slot });
    }
    if (
      hero.attributeRank < match.data.attributeBonus.levels &&
      hero.level >= 1 + 2 * hero.attributeRank
    )
      return op("learn", { arg: 4 });
  }
  if (hero.bag.length < 6 && match.frame % 20 === 0) {
    const candidates = match.itemIds
      .map((id, index) => ({ ...match.data.items[id], index }))
      .filter(
        (item) =>
          item.cost <= hero.gold &&
          !hero.bag.includes(item.index) &&
          shopInReach(match, hero, item.index),
      );
    const score = (item) =>
      (item.effects.moveSpeed ?? 0) * 10 +
      (item.effects.damage ?? 0) * 4 +
      (item.effects[
        { STR: "strength", AGI: "agility", INT: "intelligence" }[
          match.data.heroes[hero.key].primary
        ]
      ] ?? 0) *
        5 +
      (item.effects.hp ?? 0) / 10 +
      (item.effects.armor ?? 0) * 5;
    candidates.sort((a, b) => score(b) - score(a) || a.index - b.index);
    if (candidates[0] && Math.round(score(candidates[0]) * 10) > 0)
      return op("buy", { arg: candidates[0].index });
  }
  if (
    hero.windup ||
    hero.order?.type === "cast" ||
    hero.order?.type === "groundCast"
  )
    return null;
  const home = spawn[actor];
  if (hero.hp * 5 < hero.maxHp) {
    if (hero.order?.type === "move" && hero.order.x === home[0]) return null;
    return op("move", { x: home[0], y: home[1] });
  }
  if (
    hero.order?.type === "move" &&
    hero.order.x === home[0] &&
    hero.hp * 5 < hero.maxHp * 4
  )
    return null;
  const enemies = match
    .enemies(hero, 1250)
    .filter((u) => !match.protected(u) && match.visibleTo(actor, u));
  enemies.sort((a, b) => distance(hero, a) - distance(hero, b) || a.id - b.id);
  const target =
    enemies.find((u) => u.kind === "hero") ??
    enemies.find((u) => u.kind === "creep") ??
    enemies[0];
  if (target) {
    if (hero.key === "sven") {
      if (
        target.kind !== "structure" &&
        match.canCast(hero, 0, target) &&
        distance(hero, target) <= match.rank(hero, 0).castRange
      )
        return op("cast", { target: target.id });
      if (distance(hero, target) < 550 && match.canCast(hero, 3))
        return op("cast", { arg: 3 });
      if (match.canCast(hero, 2) && distance(hero, target) < 700)
        return op("cast", { arg: 2 });
    } else {
      if (
        target.kind === "hero" &&
        match.canCast(hero, 3, target) &&
        (target.hp < 50000 || distance(hero, target) > 750)
      )
        return op("cast", { arg: 3, target: target.id });
      if (
        target.kind !== "structure" &&
        match.canCast(hero, 0) &&
        !match.zones.some(
          (z) => z.source === hero.id && distance(z, target) < 450,
        )
      )
        return op("groundCast", {
          x: Math.round(target.x / fixed),
          y: Math.round(target.y / fixed),
        });
    }
    if (hero.order?.type === "attack" && hero.order.target === target.id)
      return null;
    return op("attack", { target: target.id });
  }
  const lane = match.data.lanes.middle[teams[actor]];
  const tower = match.structures.find(
    (u) =>
      u.hp > 0 &&
      u.team !== actor &&
      u.lane === "middle" &&
      u.role === "tower" &&
      !match.protected(u),
  );
  const ancient = match.structures.find(
    (u) => u.team !== actor && u.role === "ancient",
  );
  const goal = tower ?? ancient;
  const objective = goal
    ? [Math.round(goal.x / fixed), Math.round(goal.y / fixed)]
    : lane.waypoints.at(-1);
  if (
    hero.order?.type === "attackMove" &&
    hero.order.x === objective[0] &&
    hero.order.y === objective[1]
  )
    return null;
  return op("attackMove", { x: objective[0], y: objective[1] });
}
