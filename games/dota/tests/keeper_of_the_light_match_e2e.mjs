import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/keeper-of-the-light/",base);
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
      if(source.includes("keeperOfTheLight:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {keeperOfTheLightKit} from "./keeper-of-the-light.mjs";\n'+source.replace("export const heroKeys=","kits.keeperOfTheLight=keeperOfTheLightKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {setTimeOverride}=await import("../shared/solar-clock.mjs");
  const {abilityAvailable}=await import("../shared/ability-commands.mjs");
  const {blindMissBasisPoints}=await import("../shared/blind.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.keeperOfTheLight=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    Object.assign(data.summonedUnits,kit.summonedUnits);
  }
  const teams=[0,0,1,1];
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[1,1,1,1],mage="keeperOfTheLight"){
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
    send(match,hero.actor,([0,6,7].includes(slot)&&!target?.id)?"groundCast":"cast",([0,6,7].includes(slot)&&!target?.id)?{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)}:{arg:slot,target:target?.id??0});
    for(let step=0;step<32;step++){
      match.advance();
      const event=match.events.find(event=>event.kind==="cast"&&event.n>previous&&event.skill===slot&&event.source===hero.id);
      if(event){
        if(!hero.skillState.channel)match.clearOrder(hero);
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
  const kit=heroKit("keeperOfTheLight");
  assert(kit&&data.heroes.keeperOfTheLight);
  assert.deepEqual(data.heroes.keeperOfTheLight.abilities,["A085","A10X","A112","A2XQ"]);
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
  function scepter(match,hero,key="I00D"){
    hero.inventory[0]=key?match.itemRules.newEntry(key,0):null;
    match.syncInventory(hero);
  }
  function point(hero,dx,dy=0){
    return {x:hero.x+dx*256,y:hero.y+dy*256};
  }
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,other}=fixture([rank,0,0,0]);
    const mana=hero.mana,at=cast(match,hero,0,point(hero,1400));
    assert.equal(mana-hero.mana,14000+1000*rank);
    assert.equal(hero.cooldowns[0],at+200);
    assert.equal(hero.skillState.channel.until,at+20*(rank+1));
    assert(!abilityAvailable(match,hero,0)&&abilityAvailable(match,hero,5));
    const charge=match.units.get(hero.skillState.keeperOfTheLight.charge.proxy);
    assert.equal(charge.key,"u00J");
    assert.equal(charge.x,hero.x+150*256);
    assert(!replay(match,20*(rank+1)-1).some(e=>e.kind==="keeperWaveHit"));
    assert(charge.hp>0);
    const events=replay(match,27);
    const end=events.find(e=>e.kind==="keeperRelease");
    assert.equal(end.frame,at+20*(rank+1));
    assert.equal(end.steps,2+2*rank);
    assert.equal(charge.hp,0);
    assert(!hero.skillState.channel&&abilityAvailable(match,hero,0)&&!abilityAvailable(match,hero,5));
    const hits=events.filter(e=>e.kind==="keeperWaveHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    assert(hits.every(e=>e.amount===(rank+1)*7500));
    const vision=[...match.units.values()].find(u=>u.key==="h06M");
    assert.equal(match.sight(vision),350);
    assert.equal(vision.expires-vision.bornAt,140);
    report.ranks.push({light:rank,steps:end.steps,amount:hits[0].amount});
  }
  for(const cancel of ["stop","abilityOrder","death"]){
    const {match,hero}=fixture([4,0,0,0]);
    cast(match,hero,0,point(hero,1300));
    replay(match,21);
    if(cancel==="death")match.killNoReward(null,hero,"test");
    else send(match,1,cancel,cancel==="abilityOrder"?{arg:5}:{});
    replay(match,2);
    assert(!hero.skillState.channel);
    assert(!abilityAvailable(match,hero,5));
    const release=match.events.find(e=>e.kind==="keeperRelease");
    assert.equal(release.steps,2);
    const hits=replay(match,15).filter(e=>e.kind==="keeperWaveHit");
    assert(hits.every(e=>e.amount===7500));
  }
  report.cases.push("normal Illuminate, native half-second levels, autonomous vision proxies, cancel, stop and death");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,ally}=fixture([0,rank,0,0]);
    assert(!match.canCast(hero,1,ally));
    const start=hero.mana;
    const at=cast(match,hero,1,target);
    assert.equal(start-hero.mana,7500);
    assert.equal(hero.cooldowns[1],at+320);
    assert(hasUnitAbility(match,target,["B09M","B09N","B09O","B09L"][rank-1]));
    const mana=target.mana;
    target.x+=100*256;
    replay(match,1);
    assert.equal(target.mana,mana);
    replay(match,1);
    assert.equal(target.mana,mana-50000);
    target.x+=300*256+1;
    replay(match,2);
    assert.equal(target.mana,mana-50000);
    target.x-=300*256;
    replay(match,2);
    assert.equal(target.mana,mana-200000);
    assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A10X.drainEffect.model));
    target.magicImmune=true;
    target.x+=100*256;
    replay(match,2);
    assert.equal(target.mana,mana-200000);
    target.magicImmune=false;
    target.mana=99;
    replay(match,2);
    assert.equal(target.stunUntil,match.frame+20+10*rank);
    assert(!hasUnitAbility(match,target,["B09M","B09N","B09O","B09L"][rank-1]));
    report.ranks.push({manaLeak:rank,stunFrames:target.stunUntil-match.frame});
  }
  {
    const {match,hero,target}=fixture([0,1,0,0]);
    target.buffs=["B0BI"];
    cast(match,hero,1,target);
    assert(match.events.some(e=>e.kind==="spellBlock"));
    assert(!hasUnitAbility(match,target,"B09M"));
    target.buffs=[];
    hero.cooldowns[1]=0;
    cast(match,hero,1,target);
    replay(match,99);
    assert(hasUnitAbility(match,target,"B09M"));
    target.mana=0;
    replay(match,1);
    assert(!hasUnitAbility(match,target,"B09M"));
    assert.equal(target.stunUntil,0);
  }
  report.cases.push("100 ms Mana Leak, strict 300 cutoff, movement, native immunity, spell block and expiry before stun");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,ally}=fixture([0,0,rank,0]);
    assert(!match.canCast(hero,2,target));
    ally.mana=0;
    ally.invulnerable=true;
    const mana=hero.mana;
    const at=cast(match,hero,2,ally);
    assert.equal(mana-hero.mana,1500+1000*rank);
    assert.equal(hero.cooldowns[2],at+400-rank*20);
    assert.equal(ally.mana,0);
    replay(match,1);
    assert.equal(ally.mana,rank*7500);
    assert(kit.visuals(match,hero).some(e=>e.target===ally.id&&e.skill===2));
    hero.cooldowns[2]=0;
    cast(match,hero,2,hero);
    replay(match,1);
    assert.equal(hero.mana,hero.maxMana);
    report.ranks.push({chakra:rank});
  }
  report.cases.push("Chakra Magic allows allied invulnerability, self and clamps to max mana on the zero timer");
  for(let rank=1;rank<=3;rank++){
    const {match,hero}=fixture([1,0,0,rank]);
    assert(!abilityAvailable(match,hero,6)&&!abilityAvailable(match,hero,7));
    const before=hero.mana;
    const at=cast(match,hero,3);
    assert.equal(before-hero.mana,10000);
    assert.equal(hero.cooldowns[3],at+ticks(90000-rank*10000));
    assert.equal(match.blueprint(hero).id,["H06X","H06Y","H06W"][rank-1]);
    assert(match.blueprint(hero).model.includes("heroarchmageghost"));
    assert(abilityAvailable(match,hero,6)&&abilityAvailable(match,hero,7));
    assert.equal(match.rank(hero,6).nativeAbility,["A10U","A11Y","A11Z"][rank-1]);
    assert.equal(match.rank(hero,7).nativeAbility,["A11X","A11V","A11W"][rank-1]);
    if(rank===1){
      replay(match,799);
      assert(abilityAvailable(match,hero,6));
      replay(match,1);
      assert.equal(match.blueprint(hero).id,"Hblm");
      assert(!abilityAvailable(match,hero,6));
    }else{
      match.killNoReward(null,hero,"test");
      assert(!abilityAvailable(match,hero,6));
      assert.equal(match.blueprint(hero).id,"Hblm");
    }
    report.ranks.push({spirit:rank});
  }
  report.cases.push("actual A11T cast, spirit ghost units, temporary form expiry, death and rank-specific commands");
  for(const hour of [6,12,18,22]){
    const {match,hero,ally}=fixture([1,0,0,1]);
    setTimeOverride(match,{durationMs:15000,hour,source:hero.id});
    scepter(match,hero,hour===12?"I00D":"I0LV");
    assert(abilityAvailable(match,hero,8)&&!abilityAvailable(match,hero,3)&&!match.canCast(hero,3));
    assert.equal(match.blueprint(hero).id,"H06X");
    ally.x=hero.x+1700*256;
    ally.hp-=100000;
    replay(match,4);
    const sight=[...match.units.values()].find(u=>u.key==="o01A");
    assert.equal(Boolean(sight.hidden),hour!==12);
    assert.equal(match.sight(sight),match.isNight()?1800:1200);
    const at=cast(match,hero,0,point(hero,1500));
    assert(!hero.skillState.channel);
    const spirit=[...match.units.values()].find(u=>u.key==="h06Z");
    assert.equal(spirit.skillState.nativeOpacityByte,75);
    send(match,1,"hold");
    const events=replay(match,92);
    const release=events.find(e=>e.kind==="keeperRelease");
    assert.equal(release.frame,at+50);
    assert.equal(release.steps,4);
    const healing=events.filter(e=>e.kind==="keeperHeal"&&e.target===ally.id);
    assert.equal(healing.length,hour===12?1:0);
    if(hour===12)assert.equal(healing[0].amount,15000);
    scepter(match,hero,null);
    replay(match,4);
    assert.equal(match.blueprint(hero).id,"Hblm");
    assert(abilityAvailable(match,hero,3)&&!abilityAvailable(match,hero,8));
    assert(![...match.units.values()].some(u=>u.key==="o01A"&&!u.hidden&&u.hp>0));
  }
  {
    const {match,hero}=fixture([4,0,0,1]);
    scepter(match,hero);
    cast(match,hero,0,point(hero,1500));
    replay(match,32);
    send(match,1,"abilityOrder",{arg:5});
    const events=replay(match,3);
    assert.equal(events.find(e=>e.kind==="keeperRelease").steps,3);
    assert(!abilityAvailable(match,hero,5));
  }
  report.cases.push("Scepter rank swap, strict day boundaries, projected Illuminate, healing beyond the damage lane and manual discharge");
  for(let rank=1;rank<=3;rank++){
    const {match,hero,ally,target}=fixture([0,0,0,rank]);
    scepter(match,hero);
    assert(!match.canCast(hero,6,target));
    assert(!match.canCast(hero,6,hero));
    const start=ally.x;
    const at=cast(match,hero,6,rank===1?point(ally,40):ally);
    assert.equal(hero.cooldowns[6],at+300);
    assert(kit.visuals(match,hero).some(e=>e.target===ally.id&&e.skill===6));
    hero.x+=40*256;
    match.damage(target,ally,200,"pure");
    replay(match,20*(6-rank)-1);
    assert.equal(ally.x,start);
    replay(match,1);
    assert.equal(ally.skillState.nativeIntegers[4410],1);
    assert(Math.abs(ally.x-hero.x)<96*256);
    replay(match,20);
    assert.equal(ally.skillState.nativeIntegers[4410],2);
    report.ranks.push({recall:rank});
  }
  for(const interrupt of ["caster","target","damage"]){
    const {match,hero,ally,target}=fixture([0,0,0,3]);
    scepter(match,hero);
    cast(match,hero,6,ally);
    if(interrupt==="damage")match.damage(target,ally,201,"pure");
    else match.killNoReward(null,interrupt==="caster"?hero:ally,"test");
    assert(!kit.visuals(match,hero).some(e=>e.skill===6));
    assert(!replay(match,62).some(e=>e.kind==="keeperRecall"));
  }
  {
    const {match,hero,ally}=fixture([0,0,0,1]);
    scepter(match,hero);
    ally.skillState.nativeBooleans={139:true};
    send(match,1,"cast",{arg:6,target:ally.id});
    const events=replay(match,1);
    assert(events.some(e=>e.kind==="interfaceError"&&e.audienceActor===hero.actor));
    assert.equal(hero.cooldowns[6],0);
  }
  report.cases.push("Recall direct and point, 5/4/3 seconds, current destination, 2-damage threshold, disable help and both deaths");
  for(let rank=1;rank<=3;rank++){
    const {match,hero,target,other}=fixture([0,0,0,rank]);
    scepter(match,hero);
    const start=target.x,at=cast(match,hero,7,point(hero,100));
    assert.equal(hero.cooldowns[7],at+20*(24-4*rank));
    other.x+=650*256;
    replay(match,8);
    assert.equal(target.x,start);
    replay(match,1);
    assert.equal(target.x,start+50*256);
    replay(match,6);
    assert.equal(blindMissBasisPoints(match,target),0);
    replay(match,1);
    assert.equal(target.x,start+400*256);
    assert.equal(blindMissBasisPoints(match,target),8000);
    assert.equal(blindMissBasisPoints(match,other),8000);
    assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A11X.buff.model&&e.attachment==="overhead"));
    replay(match,20*(3+rank)-1);
    assert.equal(blindMissBasisPoints(match,target),8000);
    replay(match,1);
    assert.equal(blindMissBasisPoints(match,target),0);
    report.ranks.push({blindingLight:rank});
  }
  {
    const {match,hero,target,other}=fixture([0,0,0,1]);
    scepter(match,hero);
    target.magicImmune=true;
    other.x=hero.x+700*256+1;
    const x=target.x,y=other.x;
    cast(match,hero,7,point(hero,0));
    replay(match,16);
    assert.equal(target.x,x);
    assert.equal(other.x,y);
    assert.equal(blindMissBasisPoints(match,target),0);
    assert.equal(blindMissBasisPoints(match,other),0);
  }
  report.cases.push("Blinding Light locked group, 16 timed 25-unit steps, player control and 80% shared blind");
  for(const slot of [0,1,2,3]){
    const skills=[0,0,0,0];
    skills[slot]=1;
    const {match,hero,ally}=fixture(skills);
    if(slot===2)ally.mana=0;
    const op=computerOrder(match,hero.actor);
    assert.equal(op.arg,slot);
    assert.equal(op.type,slot===0?"groundCast":"cast");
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
