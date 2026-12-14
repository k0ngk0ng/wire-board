import {activeBattle}from "./opening.mjs";
import {distance,fixed}from "./navigation.mjs";
import {heroKit}from "./hero-kits/registry.mjs";
import {isPaused,isHexed}from "./status.mjs";
import {canLearnAttributes}from "./attribute-bonus.mjs";
import {canIssueAbilityOrder}from "./ability-orders.mjs";
import {battlePlan,withdrawal}from "./opponent-safety.mjs";
import { spawn, teams, worldPoint, shopInReach } from "./combat-rules.mjs";

function openingRally(match,hero,op){
 const first=match.structures.find(u=>u.team===hero.team&&u.lane==="middle"&&u.tier===1&&u.role==="tower");
 if(!first)return null;
 const waypoint=match.data.lanes.middle[teams[hero.team]].waypoints[0];
 const x=Math.round((Math.round(first.x/fixed)+3*Math.round(waypoint[0]))/4);
 const y=Math.round((Math.round(first.y/fixed)+3*Math.round(waypoint[1]))/4);
 if(distance(hero,worldPoint(x,y))<=200)return hero.order?.type==="hold"?null:op("hold");
 if(hero.order?.type==="move"&&hero.order.x===x&&hero.order.y===y)return null;
 return op("move",{x,y});
}

export function computerOrder(match, actor) {
  const hero = match.hero(actor);
  if (
    !hero ||
    hero.hp <= 0 ||
    !activeBattle(match) ||
    hero.stunUntil > match.frame||isHexed(match,hero)
  )
    return null;
  if(isPaused(match,hero)){
    const order=heroKit(hero.key)?.pausedAiOrder?.(match,hero);
    if(order?.type!=="abilityOrder"||!canIssueAbilityOrder(match,hero,order.arg))return null;
    return {type:"abilityOrder",actor,arg:order.arg};
  }
  const op = (type, fields = {}) => ({ type, actor, arg: 0, ...fields });
  if (hero.points) {
    for (const slot of [3, 0, 1, 2]) {
      const rank = hero.skills[slot];
      const ability=match.data.abilities[match.data.heroes[hero.key].abilities[slot]];
      if (
        rank < ability.levels.length &&
        hero.level >= ability.minHeroLevel+rank*ability.levelSkip
      )
        return op("learn", { arg: slot });
    }
    if (canLearnAttributes(match,hero))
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
  if(hero.skillState?.channel){
    const order=heroKit(hero.key)?.channelAiOrder?.(match,hero);
    return order?{...order,actor}:null;
  }
  const home=spawn[hero.team];
  const movingTo=([x,y])=>hero.order?.type==="move"&&hero.order.x===x&&hero.order.y===y;
  if(hero.hp*5<hero.maxHp&&!hero.windup){
    const emergency=heroKit(hero.key)?.retreatAiOrder?.(match,hero);
    if(emergency)return {...emergency,actor};
  }
  if(movingTo(home)&&hero.hp*5<hero.maxHp*4)return null;
  const waiting=Boolean(match.draft?.opening&&!match.wave);
  const plan=battlePlan(match,hero,waiting);
  if(plan.fallingBack)return null;
  if(plan.withdraw){
    const destination=withdrawal(match,hero,plan.recover);
    if(movingTo(destination))return null;
    return op("move",{x:destination[0],y:destination[1]});
  }
  if(hero.windup)return null;
  if(hero.order?.type==="cast"||hero.order?.type==="groundCast"){
    const aim=hero.order.type==="cast"?match.units.get(hero.order.target):worldPoint(hero.order.x,hero.order.y);
    if(!aim||aim===hero||plan.canEngage(aim))return null;
    return op("hold");
  }
  const enemies=plan.targets;
  const spell=heroKit(hero.key)?.aiOrder?.(match,hero,enemies[0]);
  if(spell){
    const aim=spell.type==="groundCast"?worldPoint(spell.x,spell.y):match.units.get(spell.target);
    if(!aim||aim===hero||plan.canEngage(aim))return {...spell,actor};
  }
  const target = enemies.find((unit) => match.canAttack(hero, unit, true));
  if (target) {
    if (hero.order?.type === "attack" && hero.order.target === target.id)
      return null;
    return op("attack", { target: target.id });
  }
  if(waiting)return openingRally(match,hero,op);
  const lane = match.data.lanes.middle[teams[hero.team]];
  const tower = match.structures.find(
    (u) =>
      u.hp > 0 &&
      u.team !== hero.team &&
      u.lane === "middle" &&
      u.role === "tower" &&
      !match.protected(u),
  );
  const ancient = match.structures.find(
    (u) => u.team !== hero.team && u.role === "ancient",
  );
  const goal = tower ?? ancient;
  const objective = goal
    ? [Math.round(goal.x / fixed), Math.round(goal.y / fixed)]
    : lane.waypoints.at(-1);
  if(plan.blocked(worldPoint(...objective)))return hero.order?.type==="hold"?null:op("hold");
  if (
    hero.order?.type === "attackMove" &&
    hero.order.x === objective[0] &&
    hero.order.y === objective[1]
  )
    return null;
  return op("attackMove", { x: objective[0], y: objective[1] });
}
