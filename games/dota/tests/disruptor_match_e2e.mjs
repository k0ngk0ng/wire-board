import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {worldPoint, ticks} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {isSilenced} from "../shared/silence.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/disruptor/",base);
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
      if (/\bdisruptor:\s*disruptorKit\b/.test(source)) return result;
      return {...result,source:'import {disruptorKit} from "./disruptor.mjs";\n'+source.replace('export const heroKeys=', 'kits.disruptor=disruptorKit;\nexport const heroKeys=')};
    }});
  }
  const {DotaMatch,ruleVersion} = await import("../shared/match.mjs");
  const {heroes} = await import("../shared/combat-rules.mjs");
  const {heroKit} = await import("../shared/hero-kits/registry.mjs");
  const {computerOrder} = await import("../shared/opponent.mjs");
  const kit = heroKit("disruptor");
  assert(kit && heroes.includes("disruptor"), "Disruptor must be registered");
  const path = process.argv.slice(2).find(value => !value.startsWith("--"));
  const data = JSON.parse(await readFile(path ? pathToFileURL(path) : new URL("assets/combat.json",base)));
  if (isolated) {
    const built = JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.disruptor = built.hero;
    Object.assign(data.abilities,built.abilities);
    Object.assign(data.explicitSounds,built.explicitSounds);
    data.heroKits.disruptor = {resources:built.resources};
  }
  assert.equal(data.heroes.disruptor.id, "E02J");
  const manifest = JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid = new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.ruleVersion = ruleVersion;
  const send = (match,actor,type,fields) => {
    const bytes = encodeOperation({type,actor,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes = Math.max(report.maxOperationBytes, bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
  };
  function fixture(slot, rank = 1) {
    const match = new DotaMatch(grid,data,"duel");
    for (const [actor, key] of [[0,"disruptor"],[1,"sniper"]]) {
      send(match,actor,"pick",{arg:heroes.indexOf(key)});
      match.advance();
    }
    for (const unit of match.units.values()) if (unit.kind!=="hero") unit.hp=0;
    const hero = match.hero(0), target=match.hero(1);
    for (const unit of [hero,target]) {
      Object.assign(unit,worldPoint(unit===hero?-960:-660,832),{idleAggro:false,order:{type:"hold"},level:16,points:0,gold:0,skills:[0,0,0,0]});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=100000;
    }
    if (slot !== null) hero.skills[slot] = rank;
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,target};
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
  function cast(f, slot, point = [-660,832]) {
    const {match,hero,target}=f;
    const mana = hero.mana;
    const rank = match.rank(hero,slot);
    if (slot<2) send(match,0,"cast",{arg:slot,target:target.id});
    else send(match,0,"groundCast",{arg:slot,x:point[0],y:point[1]});
    const before = match.eventId;
    for (let index=0; index<10; index++) {
      match.advance();
      const event = match.events.find(value => value.n>before && value.kind==="cast" && value.skill===slot);
      if (!event) continue;
      assert.equal(mana-hero.mana,rank.mana*100);
      assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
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
  for (const rank of [1,2,3,4]) {
    const f=fixture(0,rank), {match,hero,target}=f;
    const edge=extra(f,265*256,700), outside=extra(f,265*256+1,701);
    const castAt=cast(f,0);
    hero.skills[0]=1;
    replay(match,1);
    assert.equal(target.maxHp-target.hp,(20+rank*20)*75);
    assert.equal(edge.maxHp-edge.hp,(20+rank*20)*75);
    assert.equal(outside.hp,outside.maxHp);
    const visuals=kit.visuals(match,hero);
    assert(visuals.some(value=>value.kind==="lightning" && value.type==="CHIM"));
    assert(visuals.some(value=>value.height===500));
    assert(visuals.some(value=>value.model?.endsWith("thunderstorm_groundeffect.mdx")));
    assert(match.reveals.some(value=>value.ability==="A1TV" && value.radius===450 && !value.trueSightRadius));
    match.forcePosition(target,target.x-256*80,target.y);
    replay(match,16);
    const remaining=kit.visuals(match,hero);
    assert(remaining.some(value=>value.kind==="lightning" && value.until-value.begin===40),"CHIM outlives impact");
    assert(!remaining.some(value=>value.model?.endsWith("boltimpact.mdx")));
    replay(match,103);
    const strikes = match.events.filter(value=>value.kind==="thunderStrike");
    assert.deepEqual(strikes.map(value=>value.sourceAtUs-castAt*50000),[20000,2000000,4000000,6000000]);
    assert(strikes.every(value=>value.raw===(20+rank*20)*100));
    assert.equal(hero.skillState.disruptor.strikes.length,0);
    assert.equal(match.scriptUnitReferences.length,0);
  }
  {
    const f=fixture(0), {match,hero,target}=f;
    const edge=extra(f,200*256,702);
    cast(f,0);
    match.killNoReward(hero,target,"test");
    replay(match,1);
    assert.equal(edge.maxHp-edge.hp,3000);
    assert.equal(match.events.find(event=>event.kind==="thunderStrike").primary,0);
  }
  report.cases.push("Thunder Strike 20/2000/4000/6000 ms, moving/dead primary and exact 265-unit edge");
  for (const slot of [0,1]) {
    const f=fixture(slot), {match,hero,target}=f;
    target.magicImmune = true;
    assert.equal(match.canCast(hero,slot,target),false);
    target.magicImmune = false;
    target.skillState.buffs=["B0BI"];
    cast(f,slot);
    assert(match.events.some(value=>value.kind==="spellBlock"));
    assert(!kit.visuals(match,hero).length);
  }
  report.cases.push("protection consumes casts without scripted effects");
  for (const rank of [1,2,3,4]) {
    const f=fixture(1,rank), {match,hero,target}=f;
    const old=worldPoint(-1200,832);
    match.forcePosition(target,old.x,old.y);
    match.advance(80);
    assert.equal(hero.skillState.disruptor.history[target.id].length,16);
    match.forcePosition(target,-660*256,832*256);
    match.vision.update(match,true);
    const started=cast(f,1);
    assert(kit.visuals(match,hero).some(value=>value.height===65));
    replay(match,5);
    match.forcePosition(target,-620*256,832*256);
    replay(match,17);
    const event=match.events.find(value=>value.kind==="glimpseReturn");
    assert.deepEqual([event.x,event.y,event.ownerActor,event.target],[-1200,832,1,target.id]);
    assert.equal(event.sourceAtUs-started*50000,840000);
    assert.equal(kit.visuals(match,hero).filter(item=>item.model.endsWith("lightning_ball_tail_fx.mdx") && item.sequence==="death").length,2);
    assert.equal(target.skillState.nativeIntegers[4411],1);
    replay(match,20);
    assert(!target.skillState.nativeIntegers[4411]);
  }
  for (const gap of [39*256,40*256,40*256+1]) {
    const f=fixture(1), {match,hero,target}=f;
    match.advance(80);
    match.forcePosition(target,target.x+gap,target.y);
    const started=cast(f,1);
    if(gap<40*256) assert(!hero.skillState.disruptor.orbs.length);
    else assert.equal(hero.skillState.disruptor.orbs.length,1);
    replay(match,1);
    assert.equal(match.events.find(value=>value.kind==="glimpseReturn").sourceAtUs-started*50000,gap<40*256?0:20000);
  }
  {
    const f=fixture(1);
    f.target.illusion=true;
    cast(f,1);
    assert.equal(f.target.hp,0);
  }
  {
    const f=fixture(1);
    cast(f,1);
    assert.equal(f.hero.skillState.disruptor.orbs[0].tx,0);
    f.target.magicImmune=true;
    replay(f.match,1);
    assert(!f.hero.skillState.disruptor.orbs.length);
    assert(!f.match.events.some(value=>value.kind==="glimpseReturn"));
  }
  report.cases.push("Glimpse 16 samples, zero-key fallback, strict 40, illusion, immunity and owner camera signal");
  for (const rank of [1,2,3,4]) {
    const f=fixture(2,rank), {match,hero,target}=f;
    const center=[-960,832];
    const before=hero.x+325*256;
    match.forcePosition(target,before,hero.y);
    const outside=extra(f,1,703), immune=extra(f,0,704);
    immune.magicImmune=true;
    cast(f,2,center);
    assert(match.reveals.some(value=>value.ability==="A1SU" && value.radius===300 && value.until-value.from===110));
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("kineticfield_fx_start.mdx")));
    replay(match,24);
    assert.equal(target.x,before);
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("kineticfield_fx_start.mdx") && value.sequence==="death"));
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("kineticfield_fx_stand.mdx")));
    replay(match,1);
    assert.equal(target.x,before-44*256);
    assert.equal(outside.x,before+1+44*256);
    assert.equal(immune.x,before);
    assert.equal(target.skillState.nativeIntegers[4324],1);
    replay(match,39+rank*10);
    assert.equal(hero.skillState.disruptor.fields.length,1);
    replay(match,1);
    assert(!hero.skillState.disruptor.fields.length);
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("kineticfield_fx_stand.mdx") && value.sequence==="death"));
    replay(match,7);
    assert(!kit.visuals(match,hero).length);
  }
  report.cases.push("Kinetic Field delay, repeated endpoint probes, live duration, inside, outside and immunity");
  for (const upgraded of [false,true]) for (const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,target}=f;
    const outer=extra(f,475*256,705), beyond=extra(f,475*256+1,706);
    if (upgraded) {
      hero.inventory[0]=match.itemRules.newEntry(data.abilities.A1U6.scepter.itemIds[0],0);
      match.syncInventory(hero);
    }
    target.inventory[0]=match.itemRules.newEntry("I0B1",0);
    match.syncInventory(target);
    const started=cast(f,3);
    const pulses=upgraded?28:20;
    assert.equal(kit.audioLoops(match,hero).length,1);
    assert(kit.visuals(match,hero).some(value => value.model.endsWith("staticstorm_9.mdx")));
    replay(match,4);
    assert.equal(target.maxHp,target.hp);
    assert(isSilenced(match,target) && !isSilenced(match,outer));
    replay(match,1);
    assert.equal(match.command({actor:1,type:"use",arg:0}),!upgraded);
    assert(outer.hp<outer.maxHp && beyond.hp===beyond.maxHp);
    replay(match,5*(pulses-1));
    const entries=match.events.filter(event => event.kind==="staticStormPulse");
    assert.equal(entries.length,pulses);
    for(const [index,entry] of entries.entries()){
      assert.equal(entry.sourceAtUs-started*50000,(index+1)*250000);
      assert.equal(entry.raw,Math.round(25*(150+50*rank)*(index+1)/pulses));
    }
    replay(match,5);
    assert(!isSilenced(match,target));
    assert(!kit.audioLoops(match,hero).length);
    if(upgraded)assert(match.command({actor:1,type:"use",arg:0}));
    assert(match.events.some(event=>event.kind==="skillSoundStop" && event.key==="disruptorStormLoop"));
  }
  report.cases.push("Static Storm all 6 ordinary/Scepter levels, 450/475 edge, pulses, silence, active items and audio cleanup");
  for (const slot of [0,1,2,3]) {
    const {match,target,hero}=fixture(slot);
    if(slot===1)match.advance(80);
    const op=computerOrder(match,0);
    assert.equal(op.arg,slot);
    assert(match.command(op));
    target.invisible=true;
    assert.equal(kit.aiOrder(match,hero,target),null);
    const before=match.checksum();
    kit.visuals(match,hero);
    kit.audioLoops(match,hero);
    assert.equal(match.checksum(),before);
  }
  report.cases.push("visible-only AI and renderer purity");
  assert.equal(report.maxOperationBytes,20);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
