import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {worldPoint, ticks} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";
import {slowModifiers} from "../shared/skill-modifiers.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/winter-wyvern/",base);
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
      if (/\bwinterWyvern:\s*winterWyvernKit\b/.test(source)) return result;
      return {...result,source:'import {winterWyvernKit} from "./winter-wyvern.mjs";\n'+source.replace('export const heroKeys=', 'kits.winterWyvern=winterWyvernKit;\nexport const heroKeys=')};
    }});
  }
  const {DotaMatch,ruleVersion} = await import("../shared/match.mjs");
  const {heroes} = await import("../shared/combat-rules.mjs");
  const {heroKit} = await import("../shared/hero-kits/registry.mjs");
  const {computerOrder} = await import("../shared/opponent.mjs");
  const kit = heroKit("winterWyvern");
  assert(kit && heroes.includes("winterWyvern"), "Winter Wyvern must be registered");
  const path = process.argv.slice(2).find(value => !value.startsWith("--"));
  const data = JSON.parse(await readFile(path ? pathToFileURL(path) : new URL("assets/combat.json",base)));
  if (isolated) {
    const built = JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.winterWyvern = built.hero;
    Object.assign(data.abilities,built.abilities);
    Object.assign(data.explicitSounds,built.explicitSounds);
    data.heroKits.winterWyvern = {resources:built.resources};
  }
  assert.equal(data.heroes.winterWyvern.id, "N0M7");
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
    for (const [actor, key] of [[0,"winterWyvern"],[1,"sniper"],[2,"sven"],[3,"lina"]]) {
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
  function cast(f, slot, target = slot===2?f.ally:f.target) {
    const {match,hero}=f;
    const mana = hero.mana;
    const rank = match.rank(hero,slot);
    send(match,0,"cast",{arg:slot,target:slot?target.id:0});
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
  const state=hero=>hero.skillState.winterWyvern;
  const events=(match,name)=>match.events.filter(event=>event.kind===name);
  const marker=(unit,id)=>unit.skillState?.nativeIntegers?.[id]??0;
  const slow=(match,unit)=>slowModifiers(unit,match.frame).movement;
  function stop(match,hero) {
    match.clearOrder(hero);
    hero.idleAggro=false;
    hero.order={type:"hold"};
  }
  for(const rank of [1,2,3,4]) {
    const f=fixture(0,rank), {match,hero,target}=f;
    const before=match.stats(hero);
    const started=cast(f,0);
    assert.equal(match.blueprint(hero).id,["N0MB","N0MC","N0MO","N0MA"][rank-1]);
    assert.equal(match.blueprint(hero).movementType,"fly");
    assert.equal(match.stats(hero).range,600+rank*100);
    assert.equal(match.stats(hero).projectile,1200);
    assert.equal(match.stats(hero).min,before.min);
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("arcticsiege.mdx")&&value.attachment==="chest"));
    assert(match.reveals.some(value=>value.ability==="A2NE"&&!value.fly&&value.radius===(match.isNight()?1200:1800)));
    send(match,0,"attack",{target:target.id});
    replay(match,2);
    assert.equal(state(hero).watches.length,1);
    const watcher=state(hero).watches[0];
    assert.equal(watcher.until-watcher.begin,50);
    replay(match,3);
    assert(match.effects.some(item=>item.source===hero.id&&item.projectile?.model?.endsWith("freezingbreathmissile.mdx")));
    replay(match,6);
    stop(match,hero);
    assert.equal(state(hero).burns.length,1);
    const burn=state(hero).burns[0];
    assert.equal(marker(target,4329),1);
    assert.deepEqual(slow(match,target),[2000+rank*500]);
    match.damage(hero,target,300,"pure");
    assert.equal(state(hero).burns.length,1);
    replay(match,burn.begin+99-match.frame);
    assert.equal(events(match,"arcticBurnPulse").length,4);
    replay(match,1);
    const pulses=events(match,"arcticBurnPulse");
    assert.equal(pulses.length,5);
    for(const [index,pulse] of pulses.entries()) {
      assert.equal(pulse.frame,burn.begin+(index+1)*20);
      assert.equal(pulse.raw,Math.floor(pulse.hpBefore*600/10000));
      assert.equal(pulse.raw,pulse.damage);
    }
    assert.equal(state(hero).burns.length,0);
    assert.equal(slow(match,target).length,0);
    replay(match,started+120-match.frame);
    assert.equal(match.blueprint(hero).movementType,"hover");
    assert.equal(match.stats(hero).range,425);
    assert.equal(marker(target,4329),1);
    replay(match,burn.begin+120-match.frame);
    assert.equal(marker(target,4329),2);
  }
  {
    const f=fixture(0), {match,hero,target,other}=f;
    cast(f,0);
    send(match,0,"attack",{target:target.id});
    replay(match,1);
    stop(match,hero);
    match.damage(other,target,500,"pure");
    assert.equal(state(hero).burns.length,0);
    replay(match,50);
    match.damage(hero,target,0,"pure");
    assert.equal(state(hero).burns.length,0);
    send(match,0,"attack",{target:target.id});
    replay(match,1);
    stop(match,hero);
    target.magicImmune=true;
    match.damage(hero,target,0,"pure");
    assert.equal(state(hero).burns.length,1);
    const frost=kit.visuals(match,hero).find(item=>item.model.endsWith("frostdamage.mdx"));
    assert.equal(frost.sequence,"birth");
    replay(match,1);
    assert.equal(kit.visuals(match,hero).find(item=>item.key===frost.key)?.sequence,"stand");
    match.damage(target,hero,hero.hp,"pure");
    assert.equal(match.stats(hero).range,425);
    replay(match,20);
    assert(events(match,"arcticBurnPulse").at(-1).damage>0);
    target.nativeBuffs=["B01N"];
    replay(match,20);
    assert.equal(events(match,"arcticBurnPulse").at(-1).damage,0);
  }
  {
    const f=fixture(0), {match,hero}=f;
    const start=cast(f,0);
    let destination;
    for(let radius=128; !destination&&radius<=640; radius+=32) {
      for(let dx=-radius; !destination&&dx<=radius; dx+=32) for(const dy of [-radius,radius]) {
        const x=-960+dx, y=832+dy;
        if(!match.nav.walkable(x,y)&&match.nav.routeFor(hero,x,y,match.blueprint(hero)).length===1) {
          destination={x,y};
          break;
        }
      }
    }
    assert(destination,"Expected a passable fly route across blocked ground");
    send(match,0,"move",destination);
    replay(match,90);
    assert.equal(hero.x,destination.x*256);
    assert.equal(hero.y,destination.y*256);
    assert(!match.nav.walkable(hero.x/256,hero.y/256));
    replay(match,start+120-match.frame);
    assert.equal(match.blueprint(hero).movementType,"hover");
    assert(match.nav.walkable(hero.x/256,hero.y/256));
  }
  report.cases.push("Arctic Siege native forms, ground sight, real projectile, watcher expiry, universal burn and marker cleanup");
  for(const rank of [1,2,3,4]) {
    const f=fixture(1,rank), {match,hero,target,other}=f;
    const edge=extra(f,525*256,700),outside=extra(f,525*256+1,701),immune=extra(f,220*256,702),dead=extra(f,225*256,703);
    const started=cast(f,1);
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("splinterblastmainprojectile_pe.mdx")));
    replay(match,11);
    assert.equal(events(match,"splinterSplit").length,0);
    replay(match,1);
    const split=events(match,"splinterSplit")[0];
    assert.equal(split.sourceAtUs-started*50000,580000);
    assert.deepEqual(split.targets,[other.id,edge.id,immune.id,dead.id]);
    immune.magicImmune=true;
    other.skillState.nativeIntegers={4422:1};
    match.damage(hero,dead,dead.hp,"pure");
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("splinterblastsubprojectile_pe.mdx")));
    replay(match,9);
    assert.equal(target.hp,target.maxHp);
    assert.equal(other.maxHp-other.hp,(20+rank*80)*75);
    assert.deepEqual(slow(match,other),[2500]);
    replay(match,9);
    assert.equal(edge.maxHp-edge.hp,(20+rank*80)*75);
    assert.equal(immune.hp,immune.maxHp);
    assert.equal(outside.hp,outside.maxHp);
    assert.equal(events(match,"splinterImpact").length,2);
    assert(!state(hero).bolts.length);
    assert(!match.scriptUnitReferences.length);
    assert(hasUnitAbility(match,other,"B0G4"));
    replay(match,81);
    assert.equal(slow(match,other).length,0);
    assert(!hasUnitAbility(match,other,"A2MK"));
  }
  {
    const f=fixture(1), {match,hero,target,other}=f;
    cast(f,1);
    replay(match,4);
    target.x+=80*256;
    match.damage(hero,target,target.hp,"pure");
    replay(match,13);
    assert.equal(events(match,"splinterSplit")[0].x,target.x);
    hero.skills[1]=4;
    replay(match,12);
    assert.equal(other.maxHp-other.hp,340*75);
    assert.equal(state(hero).bolts.length,0);
  }
  {
    const f=fixture(1), {match,hero,target,other}=f;
    target.x=hero.x+1200*256;
    other.x=target.x+60*256;
    match.vision.update(match,true);
    assert(match.canCast(hero,1,target));
    const started=cast(f,1);
    replay(match,26);
    assert.equal(events(match,"splinterSplit").length,0);
    replay(match,1);
    const split=events(match,"splinterSplit")[0];
    assert(split.sourceAtUs-started*50000<=1350000);
    assert.deepEqual(split.targets,[other.id]);
    replay(match,3);
    assert.equal(events(match,"splinterImpact").length,1);
  }
  report.cases.push("Splinter Blast 20ms primary then 30ms shards, 525 edge, immune and dead units, live rank and primary exclusion");
  for(const rank of [1,2,3,4]) {
    const f=fixture(2,rank), {match,hero,target,ally}=f;
    assert(!match.canCast(hero,2,target));
    assert(match.canCast(hero,2,hero));
    ally.hp=600000;
    const armor=match.stats(ally).armor100;
    const started=cast(f,2);
    assert.equal(ally.stunUntil,started+80);
    assert.equal(match.stats(ally).armor100,armor+9999900);
    assert.equal(match.damage(target,ally,2000,"physical"),0);
    assert.equal(match.damage(target,ally,2000,"magic"),1500);
    const visuals=kit.visuals(match,hero);
    assert.equal(visuals.filter(item=>item.model.endsWith("cryofreeze5.mdx")).length,9);
    const before=ally.hp;
    replay(match,1);
    const heal=200+Math.floor(ally.maxHp*(2+rank)/1000);
    assert.equal(ally.hp-before,heal);
    replay(match,76);
    assert.equal(events(match,"coldEmbraceHeal").length,39);
    replay(match,1);
    const heals=events(match,"coldEmbraceHeal");
    assert.equal(heals.length,40);
    assert(heals.every((item,index)=>item.amount===heal&&item.sourceAtUs===started*50000+index*100000));
    assert.equal(match.stats(ally).armor100,armor);
    assert.equal(state(hero).embraces.length,0);
    assert.equal(ally.stunUntil-match.frame,2);
  }
  {
    const f=fixture(2), {match,hero}=f;
    hero.hp=1000000;
    cast(f,2,hero);
    hero.hidden=true;
    replay(match,1);
    assert.equal(events(match,"coldEmbraceHeal").length,1);
    assert.equal(state(hero).embraces.length,0);
    assert(!hasUnitAbility(match,hero,"A2LD"));
  }
  {
    const f=fixture(2), {match,hero,ally,target}=f;
    ally.hp=300000;
    cast(f,2);
    replay(match,1);
    hero.skills[2]=4;
    ally.maxHp=1000000;
    replay(match,1);
    assert.equal(events(match,"coldEmbraceHeal").at(-1).amount,6200);
    match.damage(target,ally,ally.hp,"pure");
    replay(match,5);
    assert.equal(ally.hp,0);
    assert.equal(state(hero).embraces.length,0);
  }
  report.cases.push("Cold Embrace real self and ally casts, physical armor, magic, nine attachments and all forty healing events");
  for(const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,target,other,ally}=f;
    const edge=extra(f,375*256,700),outside=extra(f,375*256+1,701);
    other.sleepUntil=match.frame+500;
    assert(!match.canAttack(other,target,true));
    assert(!match.canCast(hero,3,ally));
    const started=cast(f,3);
    const duration=45+rank*5;
    assert.equal(target.stunUntil,started+duration);
    assert.equal(state(hero).curses[0].members.length,0);
    assert(kit.visuals(match,hero).some(value=>value.model.endsWith("winterscurseaoe.mdx")));
    replay(match,1);
    assert.equal(marker(target,4328),0);
    assert.equal(marker(other,4328),1);
    assert.equal(marker(edge,4328),1);
    assert.equal(marker(outside,4328),0);
    assert.equal(other.order.target,target.id);
    assert(!match.isSleeping(other));
    assert(match.canAttack(other,target,true));
    assert(!match.command({type:"move",actor:2,x:-460,y:950}));
    outside.x-=2;
    edge.x+=500*256;
    replay(match,1);
    assert.equal(marker(outside,4328),1);
    assert.equal(edge.order.target,target.id);
    replay(match,duration-3);
    assert.equal(match.frame,started+duration-1);
    assert(target.hp<target.maxHp);
    replay(match,1);
    assert(!state(hero).curses.length);
    assert.equal(marker(other,4328),1);
    assert(match.command({type:"move",actor:2,x:-460,y:950}));
    replay(match,14);
    assert.equal(marker(other,4328),1);
    replay(match,1);
    assert.equal(marker(other,4328),2);
    assert(!match.canAttack(other,target,true));
  }
  {
    const f=fixture(3), {match,hero,target,other}=f;
    other.x=target.x+60*256;
    target.hp=1;
    cast(f,3);
    replay(match,12);
    assert.equal(target.hp,0);
    assert.equal(hero.kills,1);
    assert.equal(other.denies,0);
    const death=events(match,"death").find(e=>e.target===target.id);
    assert.equal(death.creditHero,hero.id);
    assert.equal(death.source,other.id);
    assert.equal(state(hero).curses.length,0);
    replay(match,16);
    assert.equal(marker(other,4328),2);
  }
  {
    const f=fixture(3), {match,hero,target,other}=f;
    other.nativeBuffs=["B008"];
    target.magicImmune=true;
    assert(match.canCast(hero,3,target));
    cast(f,3);
    replay(match,1);
    assert.equal(other.order.target,target.id);
    assert(match.command({type:"move",actor:2,x:-340,y:900}));
    other.nativeBuffs=[];
    replay(match,1);
    assert.equal(other.order.target,target.id);
    assert(!match.command({type:"move",actor:2,x:-340,y:900}));
  }
  {
    const f=fixture(0), {match,hero,target,other}=f;
    cast(f,0);
    other.skillState.nativeIntegers={4328:1};
    match.damage(other,target,target.hp,"pure");
    assert.equal(hero.kills,0);
    assert.equal(other.denies,1);
  }
  {
    const f=fixture(3), {match,hero,target,other}=f;
    cast(f,3);
    replay(match,64);
    assert.equal(marker(other,4328),1);
    match.damage(other,target,target.hp,"pure");
    assert.equal(hero.kills,1);
    assert.equal(other.denies,0);
  }
  report.cases.push("Curse stun and group, 375 radius, entrants, order lock, timed tail, real forced allied attack and OPO kill credit");
  for(const slot of [1,3]) {
    const f=fixture(slot),{match,hero,target}=f;
    target.nativeBuffs=["B0BI"];
    cast(f,slot);
    replay(match,20);
    assert.equal(events(match,"spellBlock").length,1);
    assert.equal(kit.visuals(match,hero).length,0);
    assert.equal(target.hp,target.maxHp);
  }
  for (const slot of [0,1,2,3]) {
    const {match,hero,target,ally}=fixture(slot);
    if(slot===2)ally.hp=Math.floor(ally.maxHp/4);
    const op=computerOrder(match,0);
    assert.equal(op.arg,slot);
    assert(match.command(op));
    if(slot!==2) {
      target.invisible=true;
      assert.equal(kit.aiOrder(match,hero,target),null);
    }
    const before=match.checksum();
    kit.visuals(match,hero);
    assert.equal(match.checksum(),before);
  }
  report.cases.push("spell block, visible information, computer orders and renderer purity");
  assert.equal(report.maxOperationBytes,20);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
