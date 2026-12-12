import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/skywrath-mage/",base);
const isolated=process.argv.includes("--isolated");
const modifiersOnly=process.argv.includes("--modifiers");
const name=modifiersOnly?"modifiers":isolated?"match-isolated":"match";
await mkdir(out,{recursive:true});
const report={passed:false,isolatedRegistration:isolated,modifiersOnly,nativeRuntimeObserved:false,scope:"Original ability data, encoded Match operations, hero AI, ability effects and JSON replay with arranged level, health and positions",cases:[],ranks:[],maxOperationBytes:0,replayFrames:0};
try {
  if(isolated){
    const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
    registerHooks({load(url,context,next){
      const result=next(url,context);
      if(url!==registry)return result;
      const source=Buffer.from(result.source).toString();
      if(source.includes("skywrathMage:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {skywrathMageKit} from "./skywrath-mage.mjs";\n'+source.replace("export const heroKeys=","kits.skywrathMage=skywrathMageKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {isSilenced}=await import("../shared/silence.mjs");
  const {hasUnitAbility,spellDamageTakenBasisPoints}=await import("../shared/spell-protection.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.skywrathMage=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    Object.assign(data.summonedUnits,kit.summonedUnits);
  }
  const teams=[0,0,1,1];
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[1,1,1,1],mage="skywrathMage"){
    const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    for(const [actor,key] of ["sven",mage,"sniper","lina"].entries()){
      assert(heroes.includes(key),"unregistered "+key);
      send(match,actor,"pick",{arg:heroes.indexOf(key)});
      match.advance();
    }
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    for(const unit of match.players){
      Object.assign(unit,worldPoint([-1080,-960,-750,-420][unit.actor],832),{level:16,points:0,gold:0,order:{type:"hold"},idleAggro:false});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=1000000;
    }
    const [ally,hero,target,other]=match.players;
    hero.skills=[...skills];
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,target,ally,other};
  }
  function cast(match,hero,slot,target=null){
    const previous=match.eventId;
    send(match,hero.actor,slot===3?"groundCast":"cast",slot===3?{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)}:{arg:slot,target:target?.id??0});
    for(let step=0;step<32;step++){
      match.advance();
      const event=match.events.find(event=>event.kind==="cast"&&event.n>previous&&event.skill===slot&&event.source===hero.id);
      if(event){
        match.clearOrder(hero);
        hero.idleAggro=false;
        return event.frame;
      }
    }
    assert.fail("cast did not fire "+slot);
  }
  function replay(match,count){
    const peer=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    let previous=match.eventId;
    const events=[];
    for(let step=0;step<count;step++){
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum());
      events.push(...match.events.filter(event=>event.n>previous));
      previous=match.eventId;
      report.replayFrames++;
    }
    return events;
  }
  {
    const {match,hero,target}=fixture([0,0,0,0],"axe");
    const modifier=(ability,damageTakenBasisPoints,until=match.frame+2)=>({source:hero.id,ability,damageTakenBasisPoints,until});
    target.skillState.spellDamageModifiers=[modifier("A2HN",13000),modifier("A2HN",14500),modifier("second",11000),modifier("expired",50000,match.frame)];
    assert.equal(match.damage(hero,target,10000,"magic"),11962);
    assert.equal(match.damage(hero,target,10000,"pure"),10000);
    assert.equal(spellDamageTakenBasisPoints(match,target),15950);
    replay(match,1);
    assert.equal(spellDamageTakenBasisPoints(match,target),15950);
    replay(match,1);
    assert.equal(spellDamageTakenBasisPoints(match,target),10000);
    for(const invalid of [9999,10000.5,Number.MAX_SAFE_INTEGER]){
      target.skillState.spellDamageModifiers=[modifier("invalid",invalid)];
      assert.throws(()=>match.damage(hero,target,10000,"magic"));
    }
    report.cases.push("strongest non-expired spell amplification, distinct groups and malformed data");
  }
  if(!modifiersOnly){
    const kit=heroKit("skywrathMage");
    assert(kit&&data.heroes.skywrathMage);
    assert.deepEqual(data.heroes.skywrathMage.abilities,["A2BE","A2IT","A2HN","A2BG"]);
    for(let slot=0;slot<4;slot++){
      const {match,hero}=fixture([0,0,0,0]);
      hero.points=10;
      for(const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
        hero.level=level-1;
        assert(!match.command({actor:1,type:"learn",arg:slot}));
        hero.level=level;
        send(match,1,"learn",{arg:slot});
        replay(match,1);
        assert.equal(hero.skills[slot],index+1);
      }
      assert(!match.command({actor:1,type:"learn",arg:slot}));
    }
    report.cases.push("four-seat real tavern selection and all fifteen learned ranks");
    for(let rank=1;rank<=4;rank++){
      const {match,hero,target}=fixture([rank,0,0,0]);
      const mana=hero.mana,at=cast(match,hero,0,target);
      assert.equal(mana-hero.mana,7000);
      assert.equal(hero.cooldowns[0],at+ticks(6000-rank*1000));
      assert(match.reveals.some(entry=>entry.ability==="A2BE"&&entry.radius===325&&entry.fly));
      assert(kit.visuals(match,hero).some(entry=>entry.model===data.abilities.A2BE.projectile.model&&entry.scale===2));
      match.disjoint(target);
      const before=target.hp;
      replay(match,7);
      assert.equal(target.hp,before);
      const event=replay(match,1).find(entry=>entry.kind==="skywrathBoltHit");
      assert.equal(event.sourceAtUs,at*50000+390000);
      assert.equal(event.amount,Math.floor(((40+20*rank)*100+match.getHeroInt(hero,true)*160)*75/100));
      assert(!match.reveals.some(entry=>entry.ability==="A2BE"));
      report.ranks.push({bolt:rank,amount:event.amount});
    }
    {
      const {match,hero,target,ally}=fixture();
      assert(!match.canCast(hero,0,ally));
      target.magicImmune=true;
      assert(!match.canCast(hero,0,target));
      target.magicImmune=false;
      target.buffs=["B0BI"];
      cast(match,hero,0,target);
      assert(!kit.visuals(match,hero).length);
      assert(match.events.some(e=>e.kind==="spellBlock"&&e.source===hero.id));
    }
    {
      const {match,hero,target}=fixture();
      cast(match,hero,0,target);
      hero.skills[0]=4;
      hero.level++;
      match.updateVitals(hero);
      const hit=replay(match,8).find(event=>event.kind==="skywrathBoltHit");
      assert.equal(hit.raw,12000+160*match.getHeroInt(hero,true));
      hero.cooldowns[0]=0;
      cast(match,hero,0,target);
      match.killNoReward(hero,target,"test");
      assert(!replay(match,10).some(e=>e.kind==="skywrathBoltHit"));
    }
    report.cases.push("Arcane Bolt flight, live damage, shield, death and blink");
    for(let rank=1;rank<=4;rank++){
      const {match,hero,target,other}=fixture([0,rank,0,0]);
      const mana=hero.mana,at=cast(match,hero,1);
      assert.equal(mana-hero.mana,11000);
      assert.equal(hero.cooldowns[1],at+ticks(22000-2000*rank));
      assert(match.reveals.some(e=>e.ability==="A2IT"&&e.radius===400));
      other.x=target.x+200*256+rank%3-1;
      match.unitBodies.invalidate();
      const events=replay(match,5);
      const hit=events.find(e=>e.kind==="skywrathClapHit"&&e.target===target.id);
      assert.equal(hit.sourceAtUs,at*50000+240000);
      assert.equal(hit.amount,rank*4500);
      assert.equal(events.some(e=>e.kind==="skywrathClapHit"&&e.target===other.id),rank%3<=1);
      assert.equal(target.skillState.slows.find(e=>e.buff==="B0FY").moveBasisPoints,2500+rank*500);
      assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A2IT.buff.model&&e.attachment==="overhead"));
      const proxy=match.units.get(hit.proxy);
      assert.equal(proxy.key,"e00E");
      assert(proxy.hidden&&proxy.invulnerable&&proxy.pathingDisabled);
      replay(match,79);
      assert(hasUnitAbility(match,target,"B0FY"));
      replay(match,1);
      assert(!hasUnitAbility(match,target,"B0FY"));
      report.ranks.push({shot:rank,amount:hit.amount});
    }
    for(const delta of [-1,0,1]){
      const {match,hero,target,other}=fixture([0,1,0,0]);
      target.invisible=true;
      other.x=hero.x+1625*256+delta;
      match.reveal(hero,other,100,3000);
      match.vision.update(match,true);
      const mana=hero.mana;
      cast(match,hero,1);
      assert.equal(mana-hero.mana,11000);
      const launch=match.events.find(e=>e.kind==="skywrathLaunch");
      if(delta>0)assert(!launch);
      else assert.equal(launch.target,other.id);
    }
    report.cases.push("Concussive Shot nearest visible target, speed, filters, hit radius and 4s slow");
    for(let rank=1;rank<=4;rank++){
      const {match,hero,target,ally}=fixture([0,0,rank,0]);
      const mana=hero.mana,at=cast(match,hero,2,target);
      assert.equal(mana-hero.mana,7000+rank*1000);
      assert.equal(hero.cooldowns[2],at+220);
      assert(isSilenced(match,target));
      assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A2HN.buff.model&&e.target===target.id));
      const basis=12500+500*rank;
      assert.equal(match.damage(ally,target,10000,"magic"),Math.floor(7500*basis/10000));
      assert.equal(match.damage(hero,target,10000,"pure"),10000);
      replay(match,(2+rank)*20-1);
      assert(isSilenced(match,target));
      replay(match,1);
      assert(!isSilenced(match,target));
      assert.equal(spellDamageTakenBasisPoints(match,target),10000);
      report.ranks.push({seal:rank,basis});
    }
    report.cases.push("Ancient Seal ANso silence and separate hero-only AIdd damage modifier");
    for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
      const {match,hero,target,other}=fixture([0,0,0,rank]);
      if(upgraded){
        hero.inventory[0]=match.itemRules.newEntry("I0PT",0);
        match.syncInventory(hero);
      }
      const before=hero.mana,at=cast(match,hero,3,target);
      assert.equal(before-hero.mana,[35000,57500,80000][rank-1]);
      assert.equal(hero.cooldowns[3],at+(upgraded?[400,200,0]:[1200,800,400])[rank-1]);
      assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A2BG.effect.model&&e.kind==="ground"));
      assert(match.events.some(e=>e.kind==="skillSound"&&e.key===data.abilities.A2BG.soundKey));
      other.x=target.x+195*256;
      other.invisible=true;
      match.unitBodies.invalidate();
      const hits=replay(match,44).filter(e=>e.kind==="skywrathFlarePulse");
      assert.equal(hits.length,22);
      for(const [i,hit] of hits.entries()){
        assert.equal(hit.sourceAtUs,at*50000+(i+1)*100000);
        assert.deepEqual(hit.targets,[target.id,other.id]);
        assert.equal(hit.raw,Math.floor(Math.floor((200+400*rank)/2)/22)*100);
      }
      assert(!replay(match,3).some(e=>e.kind==="skywrathFlarePulse"));
      report.ranks.push({flare:rank,upgraded,pulses:hits.length});
    }
    {
      const {match,hero,target,other}=fixture([0,0,0,3]);
      hero.inventory[0]=match.itemRules.newEntry("I0PT",0);
      match.syncInventory(hero);
      cast(match,hero,3,target);
      other.x=target.x+195*256+1;
      const first=replay(match,2).find(e=>e.kind==="skywrathFlarePulse");
      assert.deepEqual(first.targets,[target.id]);
      other.x-=1;
      other.magicImmune=true;
      const second=replay(match,2).find(e=>e.kind==="skywrathFlarePulse");
      assert.deepEqual(second.targets,[target.id,other.id]);
      cast(match,hero,3,target);
      match.killNoReward(target,hero,"test");
      const both=replay(match,2).filter(e=>e.kind==="skywrathFlarePulse");
      assert.equal(both.length,2);
      assert.notEqual(both[0].serial,both[1].serial);
    }
    report.cases.push("Mystic Flare all ranks, Scepter, overlap after caster death and dynamic divisor");
    for(let slot=0;slot<4;slot++){
      const skills=[0,0,0,0];
      skills[slot]=1;
      const {match,hero}=fixture(skills);
      const order=computerOrder(match,hero.actor);
      assert.equal(order.arg,slot);
      assert.equal(order.type,slot===3?"groundCast":"cast");
      assert(match.command(order));
      const before=match.checksum();
      kit.visuals(match,hero);
      assert.equal(match.checksum(),before);
    }
    report.cases.push("AI legal orders and side-effect-free visuals");
  }
  assert(report.maxOperationBytes<=20);
  report.passed=true;
} finally {
  await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
