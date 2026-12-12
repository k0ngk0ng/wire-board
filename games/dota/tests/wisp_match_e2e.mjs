import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {worldPoint, ticks} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";
import {slowModifiers,speedModifiers} from "../shared/skill-modifiers.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/wisp/",base);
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
      if (/\bwisp:\s*wispKit\b/.test(source)) return result;
      return {...result,source:'import {wispKit} from "./wisp.mjs";\n'+source.replace('export const heroKeys=', 'kits.wisp=wispKit;\nexport const heroKeys=')};
    }});
  }
  const {DotaMatch,ruleVersion} = await import("../shared/match.mjs");
  const {heroes} = await import("../shared/combat-rules.mjs");
  const {heroKit} = await import("../shared/hero-kits/registry.mjs");
  const {computerOrder} = await import("../shared/opponent.mjs");
  const kit = heroKit("wisp");
  assert(kit && heroes.includes("wisp"), "Guardian Wisp must be registered");
  const path = process.argv.slice(2).find(value => !value.startsWith("--"));
  const data = JSON.parse(await readFile(path ? pathToFileURL(path) : new URL("assets/combat.json",base)));
  if (isolated) {
    const built = JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.wisp = built.hero;
    Object.assign(data.abilities,built.abilities);
    Object.assign(data.explicitSounds,built.explicitSounds);
    data.heroKits.wisp = {resources:built.resources};
  }
  assert.equal(data.heroes.wisp.id, "O01F");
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
    for (const [actor, key] of [[0,"wisp"],[1,"sniper"],[2,"sven"],[3,"lina"]]) {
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
  function cast(f, slot, target = slot===0?f.ally:f.target) {
    const {match,hero}=f;
    let mana = hero.mana;
    const rank = match.rank(hero,slot);
    if(slot===3)send(match,0,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
    else send(match,0,"cast",{arg:slot,target:slot===0?target.id:0});
    const before = match.eventId;
    for (let index=0; index<10; index++) {
      if((match.frame+1-match.started)%20===0) mana=Math.min(hero.maxMana,mana+match.stats(hero).manaRegen);
      match.advance();
      const event = match.events.find(value => value.n>before && value.kind==="cast" && value.skill===slot);
      if (!event) continue;
      if(slot!==2&&!hero.skillState?.wisp?.charge) assert.equal(mana-hero.mana,rank.mana*100);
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
  const state=unit=>unit.skillState.wisp;
  const events=(match,name)=>match.events.filter(event=>event.kind===name);
  const marker=(unit,key)=>unit.skillState?.nativeIntegers?.[key]??0;
  const speed=(match,unit)=>speedModifiers(unit,match.frame);
  for(const rank of [1,2,3,4]) {
    const f=fixture(0,rank),{match,hero,target,ally}=f;
    hero.hp=800000;
    hero.mana=50000;
    ally.hp=300000;
    ally.mana=1000;
    target.x=hero.x-100*256;
    assert(!match.canCast(hero,0,hero)&&!match.canCast(hero,0,target)&&!match.canCast(hero,5));
    const started=cast(f,0);
    assert(match.canCast(hero,5)&&!match.canCast(hero,0,ally));
    assert.equal(speed(match,hero).move,1700);
    assert.equal(speed(match,ally).move,1700);
    assert(kit.visuals(match,hero).some(d=>d.kind==="lightning"&&d.type==="CHIM"));
    hero.hp+=10000;
    hero.mana+=2000;
    replay(match,1);
    assert.equal(ally.hp,315000);
    assert.equal(ally.mana,4000);
    const slow=target.skillState.slows.find(e=>e.ability==="A1TA");
    assert.equal(slow.until-started,1+5+10*rank);
    assert.deepEqual(slowModifiers(target,match.frame),{movement:[10000],attack:10000});
    hero.hp+=1000000;
    hero.mana+=50000;
    replay(match,1);
    assert.equal(ally.hp,315000);
    assert.equal(ally.mana,4000);
    hero.skillState.nativeIntegers={4298:1};
    hero.hp+=10000;
    hero.mana+=1000;
    replay(match,1);
    assert.equal(ally.hp,315000);
    assert.equal(ally.mana,5500);
    replay(match,slow.until-match.frame+2);
    assert.equal(slowModifiers(target,match.frame).attack,0);
    assert.equal(events(match,"tetherSlow").length,1);
    const cooldown=hero.cooldowns[0];
    cast(f,5);
    assert(!state(hero).link&&!match.canCast(hero,5));
    assert.equal(hero.cooldowns[0],cooldown);
    assert.equal(speed(match,ally).move,0);
  }
  {
    const f=fixture(0),{match,hero,ally}=f;
    ally.x=hero.x+1200*256;
    const before=hero.x;
    cast(f,0);
    assert.equal(marker(hero,4295),1);
    replay(match,1);
    assert.equal(hero.x-before,40*256);
    replay(match,20);
    assert.equal(marker(hero,4295),2);
    assert(state(hero).link);
    assert(Math.abs(ally.x-hero.x)<300*256);
    ally.x=hero.x+925*256;
    replay(match,1);
    assert(state(hero).link);
    ally.x++;
    replay(match,1);
    assert(!state(hero).link);
  }
  {
    const f=fixture(0),{match,hero}=f;
    cast(f,0);
    replay(match,240);
    assert.equal(state(hero).link.count,600);
    replay(match,1);
    assert(!state(hero).link);
  }
  {
    const f=fixture(0),{match,hero}=f;
    cast(f,0);
    replay(match,225);
    cast(f,5);
    replay(match,14);
    assert(hero.cooldowns[5]>match.frame);
    cast(f,0);
    assert(match.canCast(hero,5));
  }
  report.cases.push("Tether eight-sample collision, movement, positive ratio transfer, cap, marker, manual release, pull and break conditions");
  function clearOrbit(f) {
    f.target.x=f.hero.x+1450*256;
    f.other.x=f.hero.x+1500*256;
  }
  for(const rank of [1,2,3,4]) {
    const f=fixture(1,rank), {match,hero,target,other}=f;
    clearOrbit(f);
    assert(!match.canCast(hero,6)&&!match.canCast(hero,7));
    cast(f,1);
    const orbit=()=>kit.visuals(match,hero).filter(item=>item.model?.endsWith("spiritofvengeancemissile.mdx"));
    assert.equal(orbit().length,1);
    assert.equal(orbit()[0].x,hero.x+250*256);
    replay(match,19);
    assert.equal(orbit().length,1);
    for(const n of [2,3,4,5]) {
      replay(match,n===2?1:20);
      assert.equal(orbit().length,n);
    }
    assert.equal(state(hero).spirits.radius,150);
    cast(f,7);
    replay(match,65);
    assert.equal(state(hero).spirits.radius,875);
    cast(f,7);
    assert.equal(state(hero).spirits.mode,0);
    const orb=orbit()[0];
    Object.assign(target,{x:orb.x,y:orb.y});
    Object.assign(other,{x:orb.x,y:orb.y,magicImmune:true});
    replay(match,1);
    assert.equal(target.maxHp-target.hp,1875*rank);
    assert.equal(other.hp,other.maxHp);
    assert.equal(orbit().length,4);
    assert(match.reveals.some(item=>item.ability==="A1T8"&&item.radius===400&&item.until-item.from===40));
    clearOrbit(f);
    cast(f,6);
    replay(match,66);
    assert.equal(state(hero).spirits.radius,100);
    replay(match,165);
    assert(!state(hero).spirits&&!match.canCast(hero,6)&&!match.canCast(hero,7));
    assert.equal(events(match,"wispExplosion").length,5);
  }
  {
    const f=fixture(1), {match,hero}=f;
    clearOrbit(f);
    const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team!==hero.team);
    Object.assign(creep,{hp:200000,maxHp:200000,x:hero.x,y:hero.y,stunUntil:1000,idleAggro:false});
    cast(f,1);
    replay(match,19);
    assert.equal(events(match,"spiritGraze").length,1);
    replay(match,21);
    const grazes=events(match,"spiritGraze");
    assert.equal(grazes.filter(e=>e.orb===1).length,1);
    assert(grazes.some(e=>e.orb===2));
    replay(match,1);
    assert.equal(events(match,"spiritGraze").filter(e=>e.orb===1).length,2);
    match.damage(f.target,hero,hero.hp,"pure");
    assert.equal(events(match,"wispExplosion").length,5);
    assert(!state(hero).spirits);
  }
  report.cases.push("Spirits staged activation, oscillation, dynamic survivors, immunity, impact, graze locks, death and lifespan");
  for(const rank of [1,2,3,4]) {
    const f=fixture(2,rank),{match,hero,ally,target}=f;
    hero.skills[0]=1;
    cast(f,0);
    hero.hp=1000000;
    hero.mana=50000;
    cast(f,2);
    assert.equal(hero.hp,991000);
    assert.equal(hero.mana,49550);
    assert.equal(speed(match,hero).attack,3000+1000*rank);
    assert.equal(speed(match,ally).attack,3000+1000*rank);
    assert(!match.canCast(hero,2));
    assert(kit.visuals(match,hero).some(item=>item.model?.endsWith("wispshellblue_2.mdx")));
    const before=hero.hp;
    match.damage(target,hero,10000,"pure");
    assert.equal(before-hero.hp,10000-500*rank);
    match.damage(target,ally,10000,"pure");
    assert.equal(ally.hp,ally.maxHp-10000);
    replay(match,1);
    assert.equal(ally.hp,ally.maxHp-10000+500*rank);
    const hp=hero.hp,mana=hero.mana;
    replay(match,3);
    assert.equal(hero.hp,Math.round(hp*9910/10000));
    assert.equal(hero.mana,Math.round(mana*9910/10000));
    cast(f,5);
    replay(match,4);
    assert.equal(speed(match,ally).attack,0);
    assert.equal(speed(match,hero).attack,3000+1000*rank);
    replay(match,35);
    cast(f,2);
    assert(!state(hero).charge&&!speed(match,hero).attack);
    assert.equal(kit.abilityPresentation(match,hero,2).active,false);
  }
  {
    const f=fixture(2,4), {match,hero,target}=f;
    hero.hp=hero.mana=100;
    cast(f,2);
    replay(match,4);
    assert.equal(hero.hp,100);
    assert.equal(hero.mana,100);
    match.damage(target,hero,100,"pure");
    assert.equal(hero.hp,0);
    assert(!state(hero).charge);
    replay(match,2);
    assert.equal(hero.hp,0);
  }
  report.cases.push("Overcharge orders, immediate and deferred QGI, exact drain ticks, tethered partner, expiry and life floor");
  function destination(match) {
    for(let x=380;x<=780;x+=20) for(let y=740;y<=1000;y+=20) {
      if(match.nav.walkable(x,y)&&match.vision.stateAt(0,x*256,y*256)>0) return worldPoint(x,y);
    }
    assert.fail("No explored and walkable destination");
  }
  for(const rank of [1,2,3]) {
    const f=fixture(3,rank), {match,hero,ally}=f;
    hero.skills[0]=1;
    cast(f,0);
    const point=destination(match),home={x:hero.x,y:hero.y};
    const started=cast(f,3,point),delay=55-5*rank;
    assert.equal(marker(hero,4294),1);
    assert.equal(match.reveals.filter(item=>item.ability==="A1TB"&&item.radius===300).length,2);
    const destinationMarker=kit.visuals(match,hero).find(item=>item.model?.endsWith("earthlyeminence.mdx"));
    assert.equal(destinationMarker.sequence,"stand");
    assert.equal(destinationMarker.deathOnRemove,false);
    replay(match,delay);
    assert.equal(hero.x,home.x);
    const originMarker=kit.visuals(match,hero).find(item=>item.model?.endsWith("earthlyeminence.mdx"));
    assert.notEqual(originMarker.key,destinationMarker.key);
    assert.equal(originMarker.deathOnRemove,false);
    assert(match.reveals.some(item=>item.ability==="A1TB"&&item.radius===400));
    replay(match,1);
    assert.equal(hero.x,point.x);
    assert.equal(hero.y,point.y);
    assert.equal(ally.x,point.x);
    assert.equal(marker(ally,4402),1);
    assert.equal(events(match,"cameraPan").length,2);
    assert.equal(events(match,"relocateTrip")[0].sourceAtUs-started*50000,delay*50000+10000);
    replay(match,238);
    assert.equal(marker(ally,4402),2);
    assert.equal(hero.x,point.x);
    assert(state(hero).link);
    assert.deepEqual(events(match,"relocateCountdown").map(item=>item.text),["11","10","9","8","7","6","5","4","3","2","1"]);
    replay(match,1);
    assert.equal(hero.x,home.x);
    assert.equal(ally.x,home.x);
    assert.equal(marker(hero,4294),2);
    assert.equal(events(match,"cameraPan").length,4);
    assert(!match.reveals.some(item=>item.ability==="A1TB"));
    replay(match,1);
    assert(!state(hero).link);
  }
  {
    const f=fixture(3), {match,hero,ally}=f;
    hero.skills[0]=1;
    cast(f,0);
    const point=destination(match);
    cast(f,3,point);
    replay(match,55);
    cast(f,5);
    replay(match,234);
    assert.equal(ally.x,point.x);
    assert.equal(hero.x,-960*256);
  }
  for(const variant of ["stun","death","enemyBase","unexplored"]) {
    const f=fixture(3),{match,hero,target}=f;
    const point=destination(match);
    if(variant==="enemyBase"||variant==="unexplored") {
      const before=hero.mana;
      match.vision.explored[0].fill(variant==="enemyBase"?1:0);
      send(match,0,"groundCast",{arg:3,x:variant==="enemyBase"?6600:-4000,y:6300});
      replay(match,4);
      assert.equal(hero.mana,before);
      assert.equal(hero.cooldowns[3],0);
      assert.equal(events(match,"relocateRejected").length,1);
      const error=events(match,"interfaceError")[0];
      assert.equal(error.audienceActor,hero.actor);
      assert.equal(error.text,variant==="enemyBase"?"You cannot teleport there":"Cannot Relocate to unexplored terrain.");
      assert(events(match,"skillSound").some(event=>event.key==="wispError"&&event.audienceActor===hero.actor));
      assert.equal(events(match,"minimapPing").length,0);
    } else {
      cast(f,3,point);
      if(variant==="stun")hero.stunUntil=match.frame+10;
      else match.damage(target,hero,hero.hp,"pure");
      replay(match,60);
      assert.equal(marker(hero,4294),2);
      assert(!state(hero).relocate);
      assert(!events(match,"cameraPan").length);
    }
  }
  report.cases.push("Relocate full duration, delayed departures, both-team warning, countdown, marker cleanup, dynamic partner and protected regions");
  for(const slot of [0,1,2,3]) {
    const {match,target,hero}=fixture(slot);
    const order=computerOrder(match,0);
    assert.equal(order.arg,slot);
    assert(match.command(order));
    const before=match.checksum();
    kit.visuals(match,hero);
    kit.abilityPresentation(match,hero,slot);
    assert.equal(match.checksum(),before);
    if(slot!==0) {
      target.invisible=true;
      assert.equal(kit.aiOrder(match,hero,target),null);
    }
  }
  report.cases.push("visible-only AI, command mapping and renderer read purity");
  assert.equal(report.maxOperationBytes,20);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
