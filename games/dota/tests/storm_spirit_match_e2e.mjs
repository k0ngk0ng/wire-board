import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/storm-spirit/",base);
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
      if(source.includes("stormSpirit:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {stormSpiritKit} from "./storm-spirit.mjs";\n'+source.replace("export const heroKeys=","kits.stormSpirit=stormSpiritKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.stormSpirit=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    Object.assign(data.summonedUnits,kit.summonedUnits);
  }
  const teams=[0,0,1,1];
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[1,1,1,1],mage="stormSpirit"){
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
    send(match,hero.actor,(slot===3&&!target?.id)?"groundCast":"cast",(slot===3&&!target?.id)?{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)}:{arg:slot,target:target?.id??0});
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
  const kit=heroKit("stormSpirit");
  assert(kit&&data.heroes.stormSpirit);
  assert.deepEqual(data.heroes.stormSpirit.abilities,["A14P","A14R","A0QW","A14O"]);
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
    const {match,hero,target,ally,other}=fixture([rank,0,0,0]);
    const mana=hero.mana,x=hero.x;
    target.x=x+235*256;
    other.x=x+285*256;
    const at=cast(match,hero,0);
    assert.equal(hero.cooldowns[0],at+70);
    assert.equal(mana-hero.mana,6000+rank*1000);
    assert.equal(kit.visuals(match,hero).length,2);
    hero.x+=500*256;
    assert(!replay(match,10).some(e=>e.kind==="stormRemnantHit"));
    assert.equal(kit.visuals(match,hero).length,1);
    assert(!replay(match,9).some(e=>e.kind==="stormRemnantHit"));
    const hits=replay(match,1).filter(e=>e.kind==="stormRemnantHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    assert(hits.every(e=>e.amount===(100+40*rank)*75&&e.frame===at+20));
    assert.equal(ally.hp,ally.maxHp);
    const proxy=match.units.get(hits[0].proxy);
    assert.equal(proxy.key,"h07F");
    assert.equal(proxy.x,x);
    assert.equal(proxy.hp,0);
    assert.equal(kit.visuals(match,hero).filter(entry=>entry.model===data.abilities.A14P.blastEffect.model).length,2);
    report.ranks.push({remnant:rank,amount:hits[0].amount});
  }
  {
    const {match,hero,target,other}=fixture([1,0,0,0]);
    target.x=hero.x+235*256+1;
    other.x=hero.x+285*256+1;
    const at=cast(match,hero,0);
    replay(match,20);
    const unit=[...match.units.values()].find(u=>u.key==="h07F");
    assert.equal(unit.expires,at+260);
    assert.equal(unit.skillState.nativeOpacityByte,100);
    assert.equal(match.sight(unit),800);
    target.x--;
    target.abilities=["A04R"];
    replay(match,2);
    assert(unit.hp>0);
    target.abilities=[];
    const hits=replay(match,1).filter(e=>e.kind==="stormRemnantHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id]);
    assert.equal(unit.hp,0);
  }
  {
    const {match,hero,target}=fixture([1,0,0,0]);
    target.x+=1000*256;
    const at=cast(match,hero,0);
    replay(match,70);
    cast(match,hero,0);
    replay(match,20);
    const units=[...match.units.values()].filter(u=>u.key==="h07F");
    assert.equal(units.length,2);
    match.killNoReward(null,hero,"test");
    const events=replay(match,at+260-match.frame);
    assert(!events.some(e=>e.kind==="stormRemnantHit"));
    assert.equal(units[0].hp,0);
    assert(units[1].hp>0);
    replay(match,78);
    assert.equal(units[1].hp,0);
  }
  report.cases.push("remnant arming, 235 and 285 boundary, fixed origin, independent summons and nonexplosive timeout");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,ally}=fixture([0,rank,0,0]);
    target.x=hero.x+290*256;
    const mana=hero.mana,x=target.x,hp=target.hp;
    assert(!match.canCast(hero,1,ally));
    const at=cast(match,hero,1,target);
    assert.equal(mana-hero.mana,9000+rank*1000);
    assert.equal(hero.cooldowns[1],at+ticks(22000-rank*1000));
    assert(isPaused(match,target));
    assert.equal(kit.audioLoops(match,hero).length,1);
    assert(kit.visuals(match,hero).some(entry=>entry.type==="CLPB"));
    assert.deepEqual(slowModifiers(hero,match.frame),{movement:[5000],attack:0});
    hero.y+=300*256;
    const y=target.y;
    const steps=10+rank*10;
    replay(match,steps-1);
    assert(isPaused(match,target));
    assert.equal(target.x,x-(steps-1)*5*256);
    replay(match,1);
    assert.equal(target.x,x-steps*5*256);
    assert.equal(target.y,y);
    assert.equal(target.hp,hp);
    assert(!isPaused(match,target));
    assert.equal(kit.audioLoops(match,hero).length,0);
    assert(!kit.visuals(match,hero).some(entry=>entry.type==="CLPB"));
    replay(match,60-steps);
    assert.deepEqual(slowModifiers(hero,match.frame),{movement:[],attack:0});
    report.ranks.push({vortex:rank,steps});
  }
  for(const delta of [-1,0,1]){
    const {match,hero,target}=fixture([0,1,0,0]);
    target.x=hero.x+15*256+delta;
    cast(match,hero,1,target);
    replay(match,1);
    assert.equal(target.x,hero.x+(delta<0?0:10*256+delta));
  }
  {
    const {match,hero,target}=fixture([0,1,1,0]);
    target.buffs=["B0BI"];
    cast(match,hero,1,target);
    assert(match.events.some(e=>e.kind==="spellBlock"));
    assert(!isPaused(match,target));
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    hero.cooldowns[1]=0;
    target.buffs=[];
    cast(match,hero,1,target);
    assert.equal(kit.visuals(match,hero).filter(e=>e.skill===2).length,2);
    const x=target.x;
    match.killNoReward(null,target,"test");
    assert.equal(target.x,x-5*256);
    assert.equal(kit.audioLoops(match,hero).length,0);
    assert(!isPaused(match,target));
    replay(match,3);
    assert.equal(target.x,x-5*256);
  }
  report.cases.push("leash, initial direction, exact snap, no damage, caster slow, blocked cast and death");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,other,ally}=fixture([1,0,rank,0]);
    assert(!match.canCast(hero,2));
    target.x=hero.x+260*256;
    other.x=target.x+300*256;
    cast(match,hero,0);
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    const hands=kit.visuals(match,hero).filter(e=>e.skill===2);
    assert.equal(hands.length,2);
    assert(hands.every(e=>e.audienceTeams[0]===hero.team&&e.observers));
    send(match,1,"attack",{target:target.id});
    replay(match,1);
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    match.damage(ally,target,1,"pure");
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    const hits=replay(match,18).filter(e=>e.kind==="stormOverloadHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    assert(hits.every(e=>e.amount===(rank*20+10)*75));
    assert.equal(hero.skillState.nativeIntegers[4264],2);
    assert.deepEqual(slowModifiers(target,match.frame),{movement:[8000],attack:5000});
    assert(!kit.visuals(match,hero).some(e=>e.attachment==="right hand"));
    replay(match,12);
    assert.deepEqual(slowModifiers(target,match.frame),{movement:[],attack:0});
    report.ranks.push({overload:rank,amount:hits[0].amount});
  }
  for(const expired of [false,true]){
    const {match,hero,target,other}=fixture([1,0,1,0]);
    target.x=hero.x+260*256;
    cast(match,hero,0);
    send(match,1,"attack",{target:target.id});
    replay(match,1);
    target.x+=2000*256;
    other.x+=2000*256;
    send(match,1,"stop");
    replay(match,expired?50:1);
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    match.damage(hero,target,100,"magic");
    assert.equal(hero.skillState.nativeIntegers[4264],expired?1:2);
  }
  {
    const {match,hero}=fixture([1,0,1,0]);
    hero.illusion=true;
    cast(match,hero,0);
    assert(!kit.visuals(match,hero).some(e=>e.skill===2));
  }
  report.cases.push("Overload is passive, private, nonstacking, source and attack-window scoped with native area slows");
  for(let rank=1;rank<=3;rank++){
    const {match,hero,target,other}=fixture([0,0,1,rank]);
    const x=hero.x,mana=hero.mana;
    const at=cast(match,hero,3,{x:x+630*256,y:hero.y});
    assert.equal(mana-hero.mana,71500);
    assert.equal(hero.skillState.nativeIntegers[4264],1);
    assert.equal(kit.presentation(match,hero).opacityByte,0);
    assert(hero.pathingDisabled&&hero.invulnerable);
    assert.equal(match.damage(target,hero,1000,"pure"),0);
    assert(kit.visuals(match,hero).some(e=>e.type==="FORK"));
    const steps=Math.floor(630/(25+25*rank)),duration=Math.ceil(steps*40000/50000);
    const events=replay(match,duration);
    const hits=events.filter(e=>e.kind==="stormBallHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    const step=25+25*rank;
    const firstStep=Math.max(1,Math.ceil((210-75-75*rank)/step));
    assert.equal(hits[0].sourceAtUs,at*50000+firstStep*40000);
    assert.equal(hits[0].amount,Math.floor(step*firstStep*(4*rank+4)*75/100));
    assert.equal(hero.x,x+steps*step*256);
    assert.equal(kit.presentation(match,hero).opacityByte,255);
    assert(!hero.pathingDisabled&&!hero.invulnerable);
    assert(![...match.units.values()].some(u=>["o010","H07G"].includes(u.key)&&u.hp>0));
    assert(!kit.visuals(match,hero).some(e=>e.type==="FORK"));
    report.ranks.push({ball:rank,steps,firstDamage:hits[0].amount});
  }
  {
    const {match,hero,target}=fixture([0,0,0,2]);
    hero.mana=hero.maxMana=123456;
    target.x=hero.x+370*256;
    const x=hero.x;
    cast(match,hero,3,target);
    target.x+=300*256;
    replay(match,4);
    assert.equal(hero.x,x+300*256);
    assert.equal(hero.mana,123456-Math.round(1500+123456*0.07)-Math.round(3*(1200+123456*0.007)));
  }
  {
    const {match,hero}=fixture([0,0,0,1]);
    const start=hero.x;
    cast(match,hero,3,{x:start+5*256,y:hero.y});
    replay(match,1);
    assert.equal(hero.x,start+50*256);
  }
  for(const delta of [-1,0,1000,1001]){
    const {match,hero}=fixture([0,0,0,1]);
    const start=hero.x;
    hero.mana=71500+delta;
    if(delta<0){
      send(match,1,"groundCast",{arg:3,x:0,y:832});
      const events=replay(match,1);
      assert(events.some(e=>e.kind==="interfaceError"&&e.audienceActor===hero.actor));
      assert.equal(hero.mana,71500+delta);
      assert(!hero.windup);
    }else{
      cast(match,hero,3,{x:0,y:hero.y});
      assert.equal(hero.mana,delta);
      assert.equal(Boolean(hero.invulnerable),delta>1000);
      replay(match,1);
      assert.equal(hero.x,start+(delta>1000?50*256:0));
      assert(!hero.invulnerable&&!hero.pathingDisabled);
    }
  }
  {
    const {match,hero}=fixture([1,0,0,1]);
    const start=hero.x;
    cast(match,hero,3,{x:start+1800*256,y:hero.y});
    replay(match,20);
    assert.equal(kit.visuals(match,hero).find(e=>e.type==="FORK").x,start);
    replay(match,1);
    assert.equal(kit.visuals(match,hero).find(e=>e.type==="FORK").x,start+50*256);
    assert(match.canCast(hero,0));
    match.killNoReward(null,hero,"test");
    assert(!hero.invulnerable&&!hero.pathingDisabled);
    assert(!kit.visuals(match,hero).some(e=>e.type==="FORK"));
    replay(match,5);
  }
  {
    const {match,hero}=fixture([0,0,0,1]);
    const tree=match.destructibles.livingTrees().find(entry=>Math.abs(entry.x)<5000*256&&Math.abs(entry.y)<5000*256);
    assert(tree);
    hero.x=tree.x-50*256;
    hero.y=tree.y;
    cast(match,hero,3,{x:tree.x,y:tree.y});
    const events=replay(match,1);
    assert(events.some(e=>e.kind==="treeDeath"&&e.target===tree.id));
    assert(!match.destructibles.alive(tree.id));
    replay(match,3);
  }
  {
    const {match,hero,target,other}=fixture([1,0,0,1]);
    target.magicImmune=true;
    other.ancient=true;
    const start=hero.x;
    cast(match,hero,3,{x:start+1500*256,y:hero.y});
    const hp=target.hp;
    const at=cast(match,hero,0);
    assert(hero.invulnerable&&hero.pathingDisabled);
    const where=hero.x;
    const events=replay(match,22);
    assert.equal(target.hp,hp);
    assert(!events.some(e=>e.kind==="stormBallHit"&&e.target===other.id));
    assert.equal(hero.x,start+1500*256);
    assert(!hero.invulnerable&&!hero.pathingDisabled);
    const remnant=[...match.units.values()].find(unit=>unit.key==="h07F");
    assert.equal(remnant.bornAt,at+20);
    assert.equal(remnant.x,where);
  }
  report.cases.push("40 ms substeps, one hit per victim, target capture, mana fractions and cutoffs, invulnerability, tail and death");
  for(const slot of [0,1,3]){
    const skills=[0,0,0,0];
    skills[slot]=1;
    const {match,hero,target}=fixture(skills);
    if(slot===3)target.x=hero.x+600*256;
    const op=computerOrder(match,hero.actor);
    assert.equal(op.arg,slot);
    assert.equal(op.type,slot===3?"groundCast":"cast");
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
