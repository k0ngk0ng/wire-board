import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/puck/",base);
const isolated=process.argv.includes("--isolated");
const name=isolated?"match-isolated":"match";
await mkdir(out,{recursive:true});
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,scope:"Original ability data, encoded Match operations, hero AI, ability effects and JSON replay with arranged level, health and positions",cases:[],ranks:[],maxOperationBytes:0,replayFrames:0};
try {
  if(isolated){
    const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
    registerHooks({load(url,context,next){
      const result=next(url,context);
      if(url!==registry)return result;
      const source=Buffer.from(result.source).toString();
      if(source.includes("puck:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {puckKit} from "./puck.mjs";\n'+source.replace("export const heroKeys=","kits.puck=puckKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {isSilenced}=await import("../shared/silence.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.puck=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    Object.assign(data.summonedUnits,kit.summonedUnits);
  }
  const teams=[0,0,1,1];
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[1,1,1,1],mage="puck"){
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
    send(match,hero.actor,(slot===0||slot===3)?"groundCast":"cast",(slot===0||slot===3)?{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)}:{arg:slot,target:target?.id??0});
    for(let step=0;step<32;step++){
      match.advance();
      const event=match.events.find(event=>event.kind==="cast"&&event.n>previous&&event.skill===slot&&event.source===hero.id);
      if(event){
        if(slot!==2)match.clearOrder(hero);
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
  const kit=heroKit("puck");
  assert(kit&&data.heroes.puck);
  assert.deepEqual(data.heroes.puck.abilities,["A0S9","A0SC","A0SB","A0S8"]);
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
  report.cases.push("four-seat original tavern and fifteen legal learning ranks");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,other}=fixture([rank,0,0,0]);
    const mana=hero.mana,begin=hero.x;
    assert(!match.canCast(hero,5));
    const at=cast(match,hero,0,target);
    assert.equal(mana-hero.mana,15000);
    assert.equal(hero.cooldowns[0],at+240);
    assert(match.canCast(hero,5));
    const projectile=match.units.get(hero.skillState.puck.orb.id);
    assert.equal(projectile.key,"h06O");
    assert.equal(match.sight(projectile),800);
    assert.equal(projectile.x,begin);
    const hits=replay(match,60).filter(e=>e.kind==="puckOrbHit");
    assert.equal(hits.filter(e=>e.target===target.id).length,1);
    assert.equal(hits.filter(e=>e.target===other.id).length,1);
    assert.equal(hits[0].sourceAtUs,at*50000+25000);
    assert.equal(hits[0].amount,rank*5250);
    assert.equal(projectile.x,begin+1800*256);
    replay(match,1);
    assert.equal(hero.skillState.puck.orb,null);
    assert.equal(hero.x,begin);
    report.ranks.push({orb:rank,amount:hits[0].amount});
  }
  for(const delta of [-1,0,1]){
    const {match,hero,target}=fixture([1,0,0,0]);
    target.x=hero.x+250*256+delta;
    const at=cast(match,hero,0,target);
    const hit=replay(match,1).find(e=>e.kind==="puckOrbHit"&&e.target===target.id);
    assert.equal(hit.sourceAtUs-at*50000,delta>0?50000:25000);
  }
  {
    const {match,hero,target}=fixture([1,0,0,0]);
    cast(match,hero,0,target);
    replay(match,8);
    const start=hero.x;
    const at=cast(match,hero,5);
    assert.equal(hero.skillState.puck.orb,null);
    assert.equal(hero.cooldowns[5],at+100);
    assert(hero.x>start);
    assert(match.events.some(e=>e.kind==="puckJaunt"&&e.x===hero.x));
    replay(match,3);
    hero.cooldowns[5]=0;
    cast(match,hero,5);
    assert(match.events.some(e=>e.kind==="interfaceError"&&e.audienceActor===1));
  }
  report.cases.push("120 pre-move area queries, single hits, exact travel, natural expiry, Jaunt and owner-only error");
  {
    const {match,hero,target}=fixture([1,0,0,0]);
    const at=cast(match,hero,0,target);
    const first=match.units.get(hero.skillState.puck.orb.id);
    replay(match,5);
    hero.cooldowns[0]=0;
    cast(match,hero,0,target);
    const second=match.units.get(hero.skillState.puck.orb.id);
    const before=first.x;
    replay(match,2);
    assert(first.x>before&&first.x>second.x,"the first missile must keep travelling after a refresh");
    cast(match,hero,5);
    assert.equal(second.hp,0);
    assert(first.hp>0);
    replay(match,at+61-match.frame);
    assert.equal(first.hp,0);
    assert(![...match.units.values()].some(unit=>unit.key==="h06O"&&unit.hp>0));
  }
  report.cases.push("multiple projectiles after a cooldown reset share only the native Jaunt pointer");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,other}=fixture([0,rank,0,0]);
    target.x=hero.x+400*256;
    other.x=hero.x+425*256;
    const hp=target.hp,mana=hero.mana,at=cast(match,hero,1);
    assert.equal(mana-hero.mana,9000+rank*1000);
    assert.equal(hero.cooldowns[1],at+320);
    assert.equal(hp-target.hp,5250*rank);
    assert.equal(hp-other.hp,5250*rank);
    assert(isSilenced(match,target));
    assert(!isSilenced(match,other));
    assert(kit.visuals(match,hero).some(entry=>entry.model===data.abilities.A0SC.buff.model&&entry.attachment==="overhead"));
    replay(match,rank*15-1);
    assert(isSilenced(match,target));
    replay(match,1);
    assert(!isSilenced(match,target));
    report.ranks.push({rift:rank});
  }
  report.cases.push("425 damage radius and separate 400 silence, four durations");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target}=fixture([0,0,rank,0]);
    const before=match.frame,at=cast(match,hero,2);
    assert.equal(at,before+1);
    assert.equal(hero.cooldowns[2],at+120);
    assert.equal(match.damage(target,hero,5000,"pure"),0);
    assert.equal(kit.presentation(match,hero).opacityByte,0);
    assert(hasUnitAbility(match,hero,"A04R"));
    const duration=[15,30,45,65][rank-1];
    replay(match,duration);
    assert.equal(kit.presentation(match,hero).opacityByte,255);
    assert(hero.invulnerable);
    replay(match,4);
    assert(hero.invulnerable);
    replay(match,1);
    assert(!hero.invulnerable&&!hasUnitAbility(match,hero,"A04R"));
    assert.equal(match.damage(target,hero,5000,"pure"),5000);
    report.ranks.push({phaseShift:rank});
  }
  for(const delta of [-1,0,1]){
    const {match,hero}=fixture([0,0,1,0]);
    cast(match,hero,2);
    hero.x+=125*256+delta;
    replay(match,5);
    assert.equal(hero.invulnerable,delta<=0);
    send(match,1,"hold");
    replay(match,1);
    assert(!hero.invulnerable&&!hasUnitAbility(match,hero,"A04R"));
  }
  {
    const {match,hero}=fixture([0,0,1,0]);
    send(match,1,"autocastOn",{arg:2});
    replay(match,1);
    assert(kit.autocastState(match,hero,2).enabled);
    replay(match,1);
    assert(!kit.autocastState(match,hero,2).enabled);
    cast(match,hero,2);
    match.killNoReward(null,hero,"test");
    assert(!hero.invulnerable&&!hasUnitAbility(match,hero,"A04R"));
  }
  report.cases.push("order-time Phase Shift, native and script clocks, displacement, order, death and forced auto-off");
  for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
    const {match,hero,target,other}=fixture([0,0,0,rank]);
    if(upgraded){
      hero.inventory[0]=match.itemRules.newEntry("I0LV",0);
      match.syncInventory(hero);
    }
    other.x=target.x+400*256;
    const hp=target.hp,mana=hero.mana,at=cast(match,hero,3,target);
    assert.equal(mana-hero.mana,5000+rank*5000);
    assert.equal(hero.cooldowns[3],at+ticks(85000));
    assert.equal(target.stunUntil,at+10);
    assert.equal(hp-target.hp,(50+rank*50)*75);
    assert.equal(kit.visuals(match,hero).filter(e=>e.kind==="lightning"&&e.type==="HWPB").length,2);
    target.x+=600*256;
    assert(!replay(match,1).some(e=>e.kind==="puckSnap"));
    target.x+=1;
    const snap=replay(match,1).find(e=>e.kind==="puckSnap");
    assert.equal(snap.target,target.id);
    assert.equal(snap.sourceAtUs,at*50000+60000);
    assert.equal(snap.amount,(50+50*rank+(upgraded?100:0))*75);
    assert.equal(target.stunUntil,match.frame+(upgraded?[30,60,90]:[30,45,60])[rank-1]);
    assert.equal(kit.visuals(match,hero).filter(e=>e.kind==="lightning").length,1);
    const tail=replay(match,(upgraded?160:120)-2);
    assert(!tail.some(e=>e.kind==="puckSnap"));
    assert(!kit.visuals(match,hero).some(e=>e.kind==="lightning"));
    report.ranks.push({coil:rank,upgraded});
  }
  report.cases.push("normal and upgraded Dream Coil per-unit break, 600 threshold, independent expiry and HWPB");
  for(let slot=0;slot<4;slot++){
    const skills=[0,0,0,0];
    skills[slot]=1;
    const {match,hero}=fixture(skills);
    if(slot===2)hero.hp=Math.floor(hero.maxHp/8);
    const op=computerOrder(match,hero.actor);
    assert.equal(op.arg,slot);
    assert.equal(op.type,slot===0||slot===3?"groundCast":"cast");
    assert(match.command(op));
    const checksum=match.checksum();
    kit.visuals(match,hero);
    assert.equal(match.checksum(),checksum);
  }
  report.cases.push("ordinary AI and side-effect-free rendering");
  assert(report.maxOperationBytes<=20);
  report.passed=true;
} finally {
  await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
