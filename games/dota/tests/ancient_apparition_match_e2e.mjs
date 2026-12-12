import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {worldPoint, ticks} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {spellDamageTakenBasisPoints} from "../shared/spell-protection.mjs";
import {slowModifiers} from "../shared/skill-modifiers.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/ancient-apparition/",base);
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
      if (/\bancientApparition:\s*ancientApparitionKit\b/.test(source)) return result;
      return {...result,source:'import {ancientApparitionKit} from "./ancient-apparition.mjs";\n'+source.replace('export const heroKeys=', 'kits.ancientApparition=ancientApparitionKit;\nexport const heroKeys=')};
    }});
  }
  const {DotaMatch,ruleVersion} = await import("../shared/match.mjs");
  const {heroes} = await import("../shared/combat-rules.mjs");
  const {heroKit} = await import("../shared/hero-kits/registry.mjs");
  const {computerOrder} = await import("../shared/opponent.mjs");
  const kit = heroKit("ancientApparition");
  assert(kit && heroes.includes("ancientApparition"), "Ancient Apparition must be registered");
  const path = process.argv.slice(2).find(value => !value.startsWith("--"));
  const data = JSON.parse(await readFile(path ? pathToFileURL(path) : new URL("assets/combat.json",base)));
  if (isolated) {
    const built = JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.ancientApparition = built.hero;
    Object.assign(data.abilities,built.abilities);
    Object.assign(data.explicitSounds,built.explicitSounds);
    data.heroKits.ancientApparition = {resources:built.resources};
  }
  assert.equal(data.heroes.ancientApparition.id, "N0HP");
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
    for (const [actor, key] of [[0,"ancientApparition"],[1,"sniper"]]) {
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
    if (slot===0 || slot===5) send(match,0,"cast",{arg:slot,target:slot===0?target.id:0});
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
  const state=hero=>hero.skillState.ancientApparition;
  const events=(match,name)=>match.events.filter(event=>event.kind===name);
  for (const rank of [1,2,3,4]) {
    const f=fixture(0,rank), {match,hero,target}=f;
    const started=cast(f,0);
    hero.skills[0]=1;
    const ground=kit.visuals(match,hero).find(item=>item.model.endsWith("glowingrunes4.mdx"));
    const overhead=kit.visuals(match,hero).find(item=>item.attachment==="overhead");
    assert.equal(ground.sequence,"birth");
    assert(kit.visuals(match,hero).some(item=>item.attachment==="overhead"));
    target.x+=765*256;
    replay(match,15);
    assert.equal(target.hp,target.maxHp);
    replay(match,1);
    assert.equal(target.maxHp-target.hp,[37,50,62,75][rank-1]*75);
    assert.notEqual(kit.visuals(match,hero).find(item=>item.attachment==="overhead").key,overhead.key);
    replay(match,24);
    assert.equal(kit.visuals(match,hero).find(item=>item.key===ground.key)?.sequence,"stand");
    replay(match,39);
    assert.deepEqual(events(match,"coldFeetPulse").map(e=>e.frame-started),[16,32,50,68]);
    assert.equal(target.stunUntil<=match.frame || !target.stunUntil,true);
    replay(match,1);
    assert.equal(target.stunUntil,started+80+[25,40,55,70][rank-1]);
    assert.equal(target.stunBuff,"B0CF");
    assert(kit.visuals(match,hero).some(item=>item.model.endsWith("icecrown_crystal3.mdx")));
    assert(!target.skillState.buffs.includes("B0CC"));
    replay(match,target.stunUntil-match.frame);
    assert.equal(kit.visuals(match,hero).length,0);
  }
  for(const variant of ["escape","dispel","shield","death"]) {
    const f=fixture(0),{match,hero,target}=f;
    target.mechanical=true;
    assert(!match.canCast(hero,0,target));
    target.mechanical=false;
    assert(!match.canCast(hero,0,hero));
    if(variant==="shield")target.nativeBuffs=["B0BI"];
    cast(f,0);
    replay(match,15);
    if(variant==="escape")target.x+=765*256+1;
    if(variant==="dispel")target.skillState.buffs=[];
    if(variant==="death")match.damage(hero,target,target.hp,"pure");
    replay(match,2);
    assert.equal(events(match,"coldFeetPulse").length,0);
    assert.equal(kit.visuals(match,hero).length,0);
    assert.equal(events(match,"spellBlock").length,variant==="shield"?1:0);
  }
  report.cases.push("Cold Feet pulse offsets, protection, fixed edge, captured rank, original crystal stun, death and cleanup");
  for(const rank of [1,2,3,4]) {
    const f=fixture(1,rank),{match,hero,target}=f;
    const edge=extra(f,300*256,700), outside=extra(f,300*256+1,701), immune=extra(f,0,702), friend=extra(f,0,703);
    immune.magicImmune=true;
    friend.team=hero.team;
    cast(f,1);
    assert(match.reveals.some(entry=>entry.radius===200 && entry.until-entry.from===320));
    assert(kit.visuals(match,hero).some(item=>item.model.endsWith("icetornado.mdx")));
    replay(match,1);
    assert.equal(spellDamageTakenBasisPoints(match,target),10000);
    replay(match,1);
    const slow=1000+500*rank;
    for(const unit of [edge,target]) {
      assert.deepEqual(slowModifiers(unit,match.frame).movement,[slow]);
      assert.equal(spellDamageTakenBasisPoints(match,unit),10000+slow);
    }
    for(const unit of [outside,immune,friend]) assert.equal(spellDamageTakenBasisPoints(match,unit),10000);
    assert.equal(match.damage(hero,target,10000,"magic"),Math.floor(7500*(10000+slow)/10000));
    target.x+=301*256;
    replay(match,10);
    assert.equal(spellDamageTakenBasisPoints(match,target),10000+slow);
    replay(match,2);
    assert.equal(spellDamageTakenBasisPoints(match,target),10000);
    edge.x+=1;
    replay(match,2);
    assert.equal(spellDamageTakenBasisPoints(match,edge),10000+slow);
    replay(match,2);
    assert.equal(spellDamageTakenBasisPoints(match,edge),10000);
  }
  {
    const f=fixture(1),{match,hero,target}=f;
    cast(f,1);
    replay(match,80);
    hero.skills[1]=4;
    cast(f,1);
    replay(match,240);
    assert.equal(spellDamageTakenBasisPoints(match,target),13000);
    assert.equal(state(hero).fields.length,1);
    replay(match,82);
    assert.equal(spellDamageTakenBasisPoints(match,target),10000);
    assert.equal(state(hero).fields.length,0);
  }
  report.cases.push("Vortex original spell books, strict elapsed grace, immunity and overlapping fields");
  for(const rank of [1,2,3,4]) {
    const f=fixture(2,rank), {match,hero,target}=f;
    const friend=extra(f,-150*256,700), outside=extra(f,-150*256-1,701);
    friend.team=outside.team=hero.team;
    const started=cast(f,2,[-260,832]);
    assert.equal(slowModifiers(hero,match.frame).attack,2000);
    assert.equal(slowModifiers(friend,match.frame).attack,2000);
    assert.equal(slowModifiers(outside,match.frame).attack,0);
    assert.equal(slowModifiers(target,match.frame).attack,0);
    assert.equal(kit.visuals(match,hero).filter(item=>item.attachment?.includes("hand")).length,4);
    send(match,0,"attack",{target:target.id});
    replay(match,2);
    match.damage(friend,target,1500,"pure");
    match.damage(hero,target,100,"pure");
    assert.equal(events(match,"chillingTouchHit").length,0);
    replay(match,18);
    const hit=events(match,"chillingTouchHit");
    assert.equal(hit.length,1);
    assert.equal(hit[0].damage,(40+10*rank)*75);
    assert.equal(hit[0].charges,rank+1);
    assert.equal(hit[0].text,"+"+(40+10*rank));
    assert.deepEqual(hit[0].floatingText.colorRgba,[100,200,255,255]);
    match.damage(hero,target,200,"pure");
    assert.equal(events(match,"chillingTouchHit").length,1);
    replay(match,200);
    assert.equal(events(match,"chillingTouchHit").length,rank+2);
    assert.equal(slowModifiers(hero,match.frame).attack,0);
    assert.equal(slowModifiers(friend,match.frame).attack,2000);
    assert.equal(state(hero).touches[0].until,started+600);
  }
  {
    const f=fixture(2), {match,hero,target}=f;
    cast(f,2);
    send(match,0,"attack",{target:target.id});
    replay(match,2);
    assert.equal(state(hero).watchers.length,1);
    const started=state(hero).watchers[0];
    assert.equal(started.until-started.begin,40);
    assert.equal(state(hero).touches[0].lockUntil-started.begin,8);
    match.clearOrder(hero);
    hero.idleAggro=false;
    hero.order={type:"hold"};
    replay(match,40);
    match.damage(hero,target,1000,"pure");
    assert.equal(events(match,"chillingTouchHit").length,0);
    match.damage(target,hero,hero.hp,"pure");
    assert.equal(state(hero).touches.length,0);
  }
  {
    const f=fixture(2), {match,hero,target}=f;
    cast(f,2);
    send(match,0,"attack",{target:target.id});
    replay(match,2);
    target.hp=200;
    match.damage(hero,target,300,"pure");
    assert.equal(target.hp,0);
    assert.equal(events(match,"chillingTouchHit").length,1);
    assert.equal(state(hero).touches[0].charges,2);
    assert.equal(hero.kills,1);
  }
  {
    const f=fixture(2), {match,hero,target}=f;
    cast(f,2);
    const building=match.structures.find(unit=>unit.team===target.team);
    Object.assign(building,worldPoint(-780,832),{hp:building.maxHp,invulnerable:false,idleAggro:false});
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    send(match,0,"attack",{target:building.id});
    replay(match,4);
    assert.equal(hero.windup?.target,building.id);
    assert(!state(hero).watchers.length);
    match.clearOrder(hero);
    hero.idleAggro=false;
    replay(match,595);
    assert.equal(slowModifiers(hero,match.frame).attack,2000);
    replay(match,1);
    assert.equal(slowModifiers(hero,match.frame).attack,0);
    assert(!hero.skillState.buffs.includes("B0CJ"));
    assert.equal(state(hero).touches.length,0);
  }
  report.cases.push("Chilling Touch allied radius, extra caster, weapon watcher, damage threshold, all charges, expiry and death");
  function fire(f,frames=3) {
    const {match,hero}=f;
    assert(!match.canCast(hero,5));
    assert(!match.command({actor:0,type:"cast",arg:5,target:0}));
    const started=cast(f,3);
    assert(!match.canCast(hero,3));
    assert(match.canCast(hero,5));
    assert.deepEqual(kit.abilityPresentation(match,hero,5),{name:"Ice Blast",description:"Activate to release the Ice Blast"});
    const native=match.rank(hero,3).scepter?"A2QE":"A1MI";
    assert.equal(kit.abilityPresentation(match,hero,3).description,data.abilities[native].levelDescriptions[hero.skills[3]-1]);
    const cooldown=hero.cooldowns[3];
    hero.cooldowns[3]=0;
    assert(!match.canCast(hero,3));
    hero.cooldowns[3]=cooldown;
    replay(match,frames);
    assert.equal(state(hero).tracer.x,hero.x+Math.floor(frames*50/20)*30*256);
    const at=cast(f,5);
    assert.equal(hero.cooldowns[3],cooldown);
    assert(!match.canCast(hero,5));
    assert(!state(hero).tracer);
    const launch=events(match,"iceBlastLaunch").at(-1);
    assert.equal(launch.x,hero.x+(Math.floor((at-started)*50/20)+1)*30*256);
    assert.equal(launch.radiusFixed,275*256+(at-started)*640);
    assert(kit.visuals(match,hero).some(item=>item.audienceTeams?.includes(hero.team) && item.observers));
    return launch;
  }
  for(const upgraded of [false,true])for(const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,target}=f;
    if(upgraded) {
      hero.inventory[0]=match.itemRules.newEntry(data.abilities.A1MI.scepter.itemIds[0],0);
      match.syncInventory(hero);
    }
    assert.equal(Boolean(match.rank(hero,3).scepter),upgraded);
    const launch=fire(f);
    const edge=extra(f,launch.x-target.x+launch.radiusFixed+25*256,700);
    const outside=extra(f,edge.x-target.x+1,701);
    const illusion=extra(f,0,702);
    illusion.illusion=true;
    replay(match,3);
    assert(target.skillState.buffs.includes("B0CD"));
    assert.equal(target.hp,target.maxHp);
    replay(match,7);
    const impact=events(match,"iceBlastImpact").at(-1);
    assert(impact);
    assert.equal(impact.frame-launch.frame,Math.ceil((Math.round((launch.x-hero.x)/(30*256))-1)*40/50));
    for(const unit of [target,edge,illusion])assert.equal(unit.maxHp-unit.hp,(150+rank*100)*75);
    assert.equal(outside.hp,outside.maxHp);
    assert(!illusion.skillState?.buffs?.includes("B0CD"));
    const frost=state(hero).frosts.find(item=>item.target===target.id);
    assert.equal(frost.untilUs-impact.sourceAtUs,(upgraded?17:7+rank)*1000000);
    assert.equal(kit.visuals(match,hero).some(item=>item.audienceTeams),false);
    replay(match,3);
    const hp=target.hp;
    target.hp+=500;
    target.mana-=3000;
    replay(match,2);
    assert.equal(target.hp,hp);
    assert(target.mana>=target.maxMana-3000);
    replay(match,18);
    const pulse=events(match,"iceBlastPulse").find(item=>item.target===target.id);
    assert.equal(pulse.raw,[1250,2000,3200][rank-1]);
    replay(match,Math.ceil(frost.untilUs/50000)-match.frame+3);
    assert(!target.skillState.buffs.includes("B0CD"));
    assert(!state(hero).frosts.length);
    assert(!match.reveals.some(entry=>entry.ability==="A1MI"));
  }
  for(const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,target}=f;
    fire(f);
    replay(match,10);
    target.hp=target.maxHp*(9+rank)/100;
    match.damage(hero,target,100,"pure");
    assert(target.hp>0);
    target.skillState.nativeIntegers={2485:1};
    match.damage(hero,target,100,"pure");
    assert(target.hp>0);
    target.skillState.nativeIntegers[2485]=2;
    match.damage(target,target,100,"pure");
    assert(target.hp>0);
    match.damage(hero,target,100,"pure");
    assert.equal(target.hp,0);
    assert(target.removedNativeAbilities.includes("Aetl"));
    assert.equal(events(match,"iceBlastShatter").length,1);
    assert.equal(kit.visuals(match,hero).filter(item=>item.model.endsWith("frostboltmissile.mdx")).length,3);
    replay(match,10);
  }
  {
    const f=fixture(3), {match,hero,target}=f;
    hero.skills[1]=1;
    cast(f,3);
    const x=hero.x;
    const begin=match.frame;
    cast(f,1);
    assert.equal(state(hero).tracer.x,x+(Math.floor((match.frame-begin)*50/20)+1)*30*256);
    hero.x-=100*256;
    match.damage(target,hero,hero.hp,"pure");
    assert(!state(hero).tracer);
    assert.equal(state(hero).flights[0].x,hero.x);
    replay(match,20);
    assert.equal(events(match,"iceBlastImpact").length,1);
  }
  {
    const f=fixture(3), {match,hero,target}=f;
    cast(f,3);
    replay(match,135);
    const launch=events(match,"iceBlastLaunch")[0];
    assert.equal(launch.x,data.abilities.A1MI.boundsFixed256[2]-50*256);
    replay(match,40);
    const impact=events(match,"iceBlastImpact")[0];
    assert(impact.sourceAtUs-launch.sourceAtUs<=2000000);
    assert.equal(target.hp<target.maxHp,true);
    assert(!impact.targets.includes(target.id));
    assert(!state(hero).flights.length);
  }
  {
    const f=fixture(3), {match,hero,target}=f;
    fire(f);
    replay(match,12);
    assert(target.skillState.buffs.includes("B0CD"));
    target.skillState.buffs=target.skillState.buffs.filter(buff=>buff!=="B0CD");
    replay(match,2);
    const hp=target.hp;
    target.hp+=1000;
    replay(match,2);
    assert(target.hp>=hp+1000);
    assert.equal(state(hero).frosts.length,0);
    assert(!target.skillState.buffs.includes("A1LD"));
  }
  report.cases.push("Ice Blast shared T, travel, bounds auto-release, death, pass-through, impact, shatter, strict thresholds, healing and six rank profiles");
  for (const slot of [0,1,2,3]) {
    const {match,target,hero}=fixture(slot);
    const op=computerOrder(match,0);
    assert.equal(op.arg,slot);
    assert(match.command(op));
    target.invisible=true;
    assert.equal(kit.aiOrder(match,hero,target),null);
    const before=match.checksum();
    kit.visuals(match,hero);
    assert.equal(match.checksum(),before);
  }
  report.cases.push("visible-only AI and renderer purity");
  assert.equal(report.maxOperationBytes,20);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
