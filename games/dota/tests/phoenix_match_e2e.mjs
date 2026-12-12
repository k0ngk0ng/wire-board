import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {worldPoint, ticks} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";
import {isPaused} from "../shared/status.mjs";
import {isDisarmed} from "../shared/disarm.mjs";
import {slowModifiers} from "../shared/skill-modifiers.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/phoenix/",base);
const isolated = process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report = {passed:false, isolated, nativeRuntimeObserved:false, cases:[], replayedFrames:0, maxOperationBytes:0, ranks:[]};
try {
  if (isolated) {
    const registry = new URL("../shared/hero-kits/registry.mjs", import.meta.url);
    registerHooks({load(url,context,next) {
      const result = next(url,context);
      if (url !== registry.href) return result;
      const source = Buffer.from(result.source).toString();
      if (/\bphoenix:\s*phoenixKit\b/.test(source)) return result;
      return {...result,source:'import {phoenixKit} from "./phoenix.mjs";\n'+source.replace('export const heroKeys=', 'kits.phoenix=phoenixKit;\nexport const heroKeys=')};
    }});
  }
  const {DotaMatch,ruleVersion} = await import("../shared/match.mjs");
  const {heroes} = await import("../shared/combat-rules.mjs");
  const {heroKit} = await import("../shared/hero-kits/registry.mjs");
  const {computerOrder} = await import("../shared/opponent.mjs");
  const kit = heroKit("phoenix");
  assert(kit && heroes.includes("phoenix"), "Phoenix must be registered");
  const path = process.argv.slice(2).find(value => !value.startsWith("--"));
  const data = JSON.parse(await readFile(path ? pathToFileURL(path) : new URL("assets/combat.json",base)));
  if (isolated) {
    const built = JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.phoenix = built.hero;
    Object.assign(data.abilities,built.abilities);
    Object.assign(data.summonedUnits,built.summonedUnits);
    Object.assign(data.explicitSounds,built.explicitSounds);
    data.heroKits.phoenix = {resources:built.resources};
  }
  assert.equal(data.heroes.phoenix.id, "E02F");
  const manifest = JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid = new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.ruleVersion = ruleVersion;
  const send = (match,actor,type,fields) => {
    const bytes = encodeOperation({type,actor,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes = Math.max(report.maxOperationBytes, bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
  };
  function fixture(slot, rank = 1) {
    const match = new DotaMatch(grid,data,"duel",{playerTeams:[0,1,1,0]});
    for (const [actor, key] of [[0,"phoenix"],[1,"sniper"],[2,"sven"],[3,"lina"]]) {
      send(match,actor,"pick",{arg:heroes.indexOf(key)});
      match.advance();
    }
    for (const unit of match.units.values()) if (unit.kind!=="hero") unit.hp=0;
    const [hero,target,other,ally]=match.players;
    for (const unit of match.players) {
      Object.assign(unit,worldPoint([-960,-660,-380,-1160][unit.actor],832),{idleAggro:false,order:{type:"hold"},level:16,points:0,gold:0,skills:[0,0,0,0]});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=100000;
    }
    if (slot !== null) hero.skills[slot] = rank;
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,target,other,ally};
  }
  function replay(match, frames) {
    const peer = new DotaMatch(grid,data,"duel");
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    for (let index = 0; index<frames; index++) {
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum(),"Divergence at "+match.frame);
      report.replayedFrames++;
    }
  }
  function cast(f, slot, target = f.target) {
    const {match,hero}=f;
    let mana = hero.mana;
    const rank = match.rank(hero,slot);
    if([0,2,6].includes(slot))send(match,0,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
    else send(match,0,"cast",{arg:slot,target:slot===9?target.id:0});
    const before = match.eventId;
    for (let index=0; index<10; index++) {
      if((match.frame+1-match.started)%20===0) mana=Math.min(hero.maxMana,mana+match.stats(hero).manaRegen);
      match.advance();
      const event = match.events.find(value => value.n>before && value.kind==="cast" && value.skill===slot);
      if (!event) continue;
      assert.equal(mana-hero.mana,rank.mana*100);
      assert.equal(hero.cooldowns[slot===9?3:slot],event.frame+ticks(rank.cooldownMs));
      match.clearOrder(hero);
      hero.idleAggro=false;
      hero.order={type:"hold"};
      return event.frame;
    }
    assert.fail("No cast for slot "+slot);
  }
  function extra(f, delta, id) {
    const unit = structuredClone(f.target);
    Object.assign(unit,{id, x:f.target.x+delta});
    f.match.units.set(id,unit);
    f.match.unitBodies.invalidate();
    return unit;
  }
  for(const slot of [0,1,2,3]){
    const {match,hero}=fixture(null);
    hero.points=5;
    for (const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
      hero.level=level-1;
      assert.equal(match.command({actor:0,type:"learn",arg:slot}),false);
      hero.level=level;
      send(match,0,"learn",{arg:slot});
      replay(match,1);
      assert.equal(hero.skills[slot],index+1);
      report.ranks.push({slot,level});
    }
  }
  report.cases.push("legal compact learning of all fifteen ranks, including 6/11/16");
  const state=hero=>hero.skillState.phoenix;
  const events=(match,name)=>match.events.filter(event=>event.kind===name);
  const marker=(unit,id)=>unit.skillState?.nativeIntegers?.[id]??0;
  const slow=(match,unit)=>slowModifiers(unit,match.frame);
  const weapon={origin:"weapon",attack:true,attackType:"hero",damageType:"DAMAGE_TYPE_NORMAL",ranged:true};
  function scepter(match,hero) {
    hero.inventory[0]=match.itemRules.newEntry(data.abilities.A1RK.scepter.itemIds[0],0);
    match.syncInventory(hero);
  }
  for(const rank of [1,2,3,4]) {
    const f=fixture(0,rank), {match,hero,target}=f;
    const start={x:hero.x,y:hero.y},point=worldPoint(500,832);
    target.x=hero.x-225*256;
    const outside=extra(f,-1,700),immune=extra(f,0,701);
    immune.magicImmune=true;
    assert(!match.canCast(hero,5));
    const at=cast(f,0,point);
    assert.equal(hero.hp,1700000);
    assert(hero.pathingDisabled);
    assert.equal(hero.skillState.nativeOpacityByte,50);
    assert(match.canCast(hero,5)&&!match.canCast(hero,0));
    replay(match,1);
    assert.deepEqual(slow(match,target).movement,[2500]);
    assert(!slow(match,outside).movement.length&&!slow(match,immune).movement.length);
    hero.skills[0]=1;
    replay(match,20);
    assert(Math.abs(hero.x-start.x-1400*256)<3*256);
    assert(marker(hero,4301)===1&&marker(hero,4415)===1);
    replay(match,20);
    assert(!hero.pathingDisabled&&!state(hero).dive);
    assert.equal(hero.skillState.nativeOpacityByte,255);
    assert.equal(marker(hero,4301),2);
    assert.equal(hero.x,start.x);
    assert.equal(hero.y,start.y);
    replay(match,40);
    const pulses=events(match,"icarusBurn").filter(e=>e.target===target.id);
    assert.deepEqual(pulses.map(e=>e.sourceAtUs-at*50000),[1020000,2020000,3020000,4020000]);
    assert(pulses.every(e=>e.raw===(20*rank-10)*100&&e.damage===(20*rank-10)*75));
    assert(!hasUnitAbility(match,target,"B0GC"));
  }
  {
    const f=fixture(0), {match,hero}=f;
    cast(f,0);
    replay(match,8);
    const deadline=hero.cooldowns[0];
    cast(f,5);
    assert.equal(hero.cooldowns[0],deadline);
    assert(!hero.pathingDisabled&&!state(hero).dive);
    assert.equal(marker(hero,4301),1);
    const x=hero.x;
    replay(match,30);
    assert.equal(hero.x,x);
    assert.equal(marker(hero,4301),2);
  }
  report.cases.push("Dive ellipse and cancellation, source slow, 225 edge, immunity, fixed-life cost and captured burns");
  for(const rank of [1,2,3,4]) {
    const f=fixture(1,rank), {match,hero,target}=f;
    const at=cast(f,1);
    assert.equal(hero.hp,1600000);
    assert.equal(state(hero).spirits.orbit.length,4);
    assert.equal(kit.visuals(match,hero).filter(item=>item.model.endsWith("firespirit_2.mdx")).length,4);
    assert(match.canCast(hero,6)&&!match.canCast(hero,1));
    const before=hero.cooldowns[1];
    replay(match,5);
    const positions=new Set(state(hero).spirits.orbit.map(value=>value.x+":"+value.y));
    assert.equal(positions.size,4);
    cast(f,6);
    assert.equal(state(hero).spirits.orbit.length,3);
    replay(match,9);
    assert.equal(target.hp,target.maxHp);
    assert.equal(slow(match,target).attack,6000+2000*rank);
    assert.equal(state(hero).flights.length,0);
    const first=events(match,"fireSpiritImpact")[0];
    assert(first.targets.includes(target.id));
    replay(match,20);
    const pulse=events(match,"fireSpiritBurn").find(e=>e.target===target.id);
    assert.equal(pulse.raw,(20*rank-10)*100);
    assert.equal(pulse.sourceAtUs-first.sourceAtUs,1000000);
    for(let i=0;i<3;i++)cast(f,6);
    assert(!match.canCast(hero,6));
    assert.equal(hero.cooldowns[1],before);
    replay(match,25);
    assert.equal(events(match,"fireSpiritImpact").length,4);
    assert.equal(state(hero).spiritBurns.filter(entry=>entry.target===target.id).length,1);
    assert(slow(match,target).attack>0);
    replay(match,85);
    assert.equal(slow(match,target).attack,0);
    assert(!state(hero).flights.length&&!state(hero).spiritBurns.length);
    assert(!match.reveals.some(item=>item.ability==="A1YX"));
    assert(before>at);
  }
  {
    const f=fixture(1), {match,hero}=f;
    cast(f,1);
    replay(match,241);
    assert(kit.visuals(match,hero).some(item=>item.vertexColor?.[1]===0));
    replay(match,9);
    assert(events(match,"skillSound").some(item=>item.key==="phoenixWarning"));
    replay(match,70);
    assert(match.canCast(hero,6));
    replay(match,1);
    assert(!match.canCast(hero,6)&&!state(hero).spirits);
  }
  report.cases.push("Fire Spirits orbit, compact repeat launches, source attack speed penalty, refreshed burn phase and strict expiry");
  for(const rank of [1,2,3,4]) {
    const f=fixture(2,rank), {match,hero,target,other,ally}=f;
    Object.assign(ally,worldPoint(-620,932),{hp:1000000});
    Object.assign(other,worldPoint(-660,988));
    const at=cast(f,2);
    assert.equal(state(hero).ray.count,1);
    assert.equal(hero.hp,1997600);
    assert(hero.pathingDisabled&&isDisarmed(match,hero));
    assert.equal(kit.audioLoops(match,hero).length,1);
    assert.equal(kit.visuals(match,hero).filter(item=>item.kind==="lightning"&&item.type==="SRAY").length,5);
    assert(match.canCast(hero,7)&&!match.canCast(hero,2));
    replay(match,3);
    assert.equal(target.hp,target.maxHp);
    replay(match,1);
    const raw=Math.floor(((10+5*rank)*100+target.maxHp*rank/100)*310/1500);
    assert.equal(target.maxHp-target.hp,Math.floor(raw*75/100));
    assert.equal(ally.hp-1000000,Math.floor(raw/2));
    assert.equal(other.hp,other.maxHp);
    assert.equal(events(match,"sunRayPulse")[0].sourceAtUs-at*50000,180000);
    assert.equal(kit.visuals(match,hero).filter(item=>item.kind==="ubersplat").length,1);
    assert(match.reveals.some(item=>item.source===hero.id&&item.radius===225));
    assert(match.reveals.some(item=>item.source===target.id&&item.radius===500));
    assert(hasUnitAbility(match,target,"B0DV"));
    replay(match,116);
    assert.equal(events(match,"sunRayPulse").length,30);
    assert(!state(hero).ray&&!hero.pathingDisabled&&!isDisarmed(match,hero));
    assert.equal(kit.audioLoops(match,hero).length,0);
    replay(match,10);
    assert(!hasUnitAbility(match,target,"B0DV"));
    assert(kit.visuals(match,hero).some(item=>item.kind==="ubersplat"));
    replay(match,190);
    assert.equal(kit.visuals(match,hero).length,0);
  }
  {
    const f=fixture(2), {match,hero}=f;
    cast(f,2);
    const start=hero.x;
    send(match,0,"abilityOrder",{arg:8});
    replay(match,2);
    assert(state(hero).ray.moving);
    assert.equal(hero.x-start,25*256);
    send(match,0,"abilityOrder",{arg:8});
    replay(match,1);
    assert(!state(hero).ray.moving);
    const x=hero.x;
    send(match,0,"move",{x:-960,y:1800});
    replay(match,4);
    assert.equal(hero.x,x);
    assert(hero.facing>0&&hero.facing<250);
    cast(f,7);
    assert(!state(hero).ray);
    assert.equal(marker(hero,4312),2);
    assert(!match.command({actor:0,type:"abilityOrder",arg:8}));
  }
  report.cases.push("Five Sun Ray beams, immediate evaluation, distinct group, friendly healing, original sound, timed splats, move and turn commands");
  for(const [slot,name] of [[0,"dive"],[1,"spirits"],[2,"ray"]]) {
    const f=fixture(slot),{match,hero}=f;
    hero.inventory[3]=match.itemRules.newEntry("I0B1",0);
    match.syncInventory(hero);
    cast(f,slot);
    replay(match,3);
    assert(state(hero)[name]);
    const life=hero.hp;
    send(match,0,"use",{arg:3});
    replay(match,2);
    assert(hero.hp>life);
    assert(state(hero)[name],"Item slot must not trigger Supernova teardown for "+name);
  }
  {
    const f=fixture(1),{match,hero}=f;
    cast(f,1);
    replay(match,240);
    cast(f,6,worldPoint(0,832));
    const projectile=state(hero).flights[0];
    assert.equal(projectile.tx,0);
    const flying=kit.visuals(match,hero).find(row=>row.key.includes(":"+projectile.serial+":carrier"));
    assert.deepEqual(flying.vertexColor,[255,255,255]);
  }
  report.cases.push("Real item use preserves all three skills and launched carriers resume full color at zero X");
  for(const upgraded of [false,true]) for(const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,target,ally}=f;
    if(upgraded)scepter(match,hero);
    hero.skills=[1,1,1,rank];
    hero.cooldowns[0]=hero.cooldowns[1]=hero.cooldowns[2]=500;
    hero.itemCooldowns.fixture=50000;
    ally.cooldowns[0]=500;
    hero.hp=hero.mana=50000;
    ally.hp=ally.mana=50000;
    assert.equal(match.canCast(hero,3),!upgraded);
    assert.equal(match.canCast(hero,9,ally),upgraded);
    assert(!match.canCast(hero,9,target));
    const edge=extra(f,725*256,700),outside=extra(f,725*256+1,701);
    const start=cast(f,upgraded?9:3,ally);
    const entry=state(hero).egg,egg=match.units.get(entry.unit);
    assert.equal(egg.hp,(2+3*rank)*100);
    assert.equal(egg.kind,"summoned");
    assert.equal(egg.key,["h0CV","h0CX","h0CW"][rank-1]);
    assert.equal(events(match,"selectUnit")[0].target,egg.id);
    assert.equal(hero.hidden,true);
    assert(isPaused(match,hero)&&hero.invulnerable&&marker(hero,4326)===1);
    assert.equal(Boolean(ally.hidden),upgraded);
    assert(!match.command({type:"move",actor:0,x:-500,y:900}));
    assert(match.canAttack(target,egg,true));
    assert(!match.canAttack(target,hero,true));
    assert.equal(match.damage(target,egg,1000000,"magic"),0);
    const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===target.team);
    assert.equal(match.damage(creep,egg,5000,"physical",weapon),0);
    target.illusion=true;
    assert.equal(match.damage(target,egg,5000,"physical",weapon),0);
    target.illusion=false;
    assert.equal(match.damage(target,egg,5000,"physical",weapon),100);
    replay(match,20);
    assert.equal(events(match,"supernovaPulse").length,1);
    assert.equal(edge.hp,edge.maxHp-(40+rank*20)*75);
    assert.equal(outside.hp,outside.maxHp);
    replay(match,84);
    assert.equal(egg.skillState.nativeFlyHeightFixed,175*256);
    replay(match,10);
    assert.equal(egg.skillState.nativeFlyHeightFixed,75*256);
    replay(match,6);
    assert.equal(events(match,"supernovaPulse").length,6);
    assert.equal(events(match,"supernovaRebirth").length,1);
    assert(!hero.hidden&&!hero.invulnerable&&!isPaused(match,hero));
    assert.equal(hero.hp,hero.maxHp);
    assert.equal(hero.mana,hero.maxMana);
    assert.equal(hero.cooldowns[3],start+2200);
    assert(hero.cooldowns.slice(0,3).every(value=>value<=match.frame));
    assert.equal(hero.itemCooldowns.fixture,50000);
    assert.equal(ally.cooldowns[0],500);
    if(upgraded) {
      assert(!ally.hidden&&!isPaused(match,ally));
      assert.equal(ally.hp,ally.maxHp);
      assert.equal(ally.mana,ally.maxMana);
      assert(events(match,"selectUnit").some(e=>e.target===ally.id&&e.audienceActor===ally.actor));
    }
    assert.equal(target.stunUntil,match.frame+(20+10*rank));
    assert.equal(edge.stunUntil,0);
    assert(kit.visuals(match,hero).some(item=>item.model.endsWith("firenova2.mdx")));
    replay(match,2);
    assert(!match.units.get(egg.id)?.hp);
    assert.equal(hero.deaths,0);
  }
  for(const upgraded of [false,true]) {
    const f=fixture(3), {match,hero,target,ally}=f;
    if(upgraded)scepter(match,hero);
    Object.assign(target,worldPoint(-880,832));
    const start=cast(f,upgraded?9:3,ally);
    const egg=match.units.get(state(hero).egg.unit);
    target.skillState.speedBonuses=[{ability:"scenario",attackBasisPoints:35000,until:start+120}];
    send(match,1,"attack",{target:egg.id});
    replay(match,70);
    assert.equal(egg.hp,0);
    assert.equal(hero.hp,0);
    assert.equal(hero.deaths,1);
    assert(!hero.hidden&&!isPaused(match,hero));
    assert.equal(ally.deaths,upgraded?1:0);
    assert.equal(target.kills,upgraded?2:1);
    assert.equal(events(match,"supernovaBroken").length,1);
    assert.equal(events(match,"supernovaRebirth").length,0);
    assert.equal(target.stunUntil,0);
    replay(match,60);
    assert.equal(events(match,"supernovaRebirth").length,0);
  }
  {
    const f=fixture(3),{match,hero}=f;
    scepter(match,hero);
    cast(f,9,hero);
    assert.equal(state(hero).egg.partner,0);
    replay(match,121);
    assert.equal(events(match,"selectUnit").filter(e=>e.target===hero.id).length,1);
    assert.equal(hero.hp,hero.maxHp);
  }
  {
    const f=fixture(3),{match,hero,target}=f;
    hero.inventory[5]=match.itemRules.newEntry("I0A8",0);
    match.syncInventory(hero);
    const edge=extra(f,400*256,713),outside=extra(f,400*256+1,714);
    cast(f,3);
    replay(match,20);
    const pulse=events(match,"supernovaPulse")[0];
    assert(pulse.auraTargets.includes(target.id)&&pulse.auraTargets.includes(edge.id));
    assert(!pulse.auraTargets.includes(outside.id));
    assert.equal(outside.hp-edge.hp,3750);
  }
  report.cases.push("Supernova all six profiles, native hero hit counts and actual attack deaths, passenger, radius distinction, restoration, cooldown ownership and command selection");
  for(const slot of [0,1,2,3]) {
    const {match,target,hero}=fixture(slot);
    if(slot===3)hero.hp=Math.floor(hero.maxHp/3);
    const order=computerOrder(match,0);
    assert.equal(order.arg,slot);
    assert(match.command(order));
    target.invisible=true;
    assert.equal(kit.aiOrder(match,hero,target),null);
    const before=match.checksum();
    kit.visuals(match,hero);
    kit.audioLoops(match,hero);
    assert.equal(match.checksum(),before);
  }
  report.cases.push("visible-only AI, compact helper orders, visual and audio read purity");
  assert.equal(report.maxOperationBytes,20);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
