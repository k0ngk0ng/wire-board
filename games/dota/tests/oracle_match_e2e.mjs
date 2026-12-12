import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/oracle/",base);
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
      if(source.includes("oracle:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {oracleKit} from "./oracle.mjs";\n'+source.replace("export const heroKeys=","kits.oracle=oracleKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {isDisarmed}=await import("../shared/disarm.mjs");
  const {hasUnitAbility,isMagicImmune,spellDamageTakenBasisPoints}=await import("../shared/spell-protection.mjs");
  const {isRooted,applyStun}=await import("../shared/status.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.oracle=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    Object.assign(data.summonedUnits,kit.summonedUnits);
  }
  const teams=[0,0,1,1];
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[1,1,1,1],mage="oracle"){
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
    send(match,hero.actor,"cast",{arg:slot,target:target.id});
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
  const kit=heroKit("oracle");
  assert(kit&&data.heroes.oracle);
  assert.deepEqual(data.heroes.oracle.abilities,["A2QT","A2T5","A2SG","A2TF"]);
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
    const {match,hero,target,other,ally}=fixture([rank,0,0,0]);
    assert(!match.canCast(hero,0,ally));
    const mana=hero.mana,at=cast(match,hero,0,target);
    assert.equal(mana-hero.mana,13000);
    assert.equal(hero.cooldowns[0],at+240);
    assert.equal(hero.skillState.channel.until,at+52);
    target.x+=100*256;
    other.x=target.x+240*256;
    assert(!replay(match,51).some(e=>e.kind==="oracleFortuneHit"));
    const hits=replay(match,1).filter(e=>e.kind==="oracleFortuneHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    assert(hits.every(e=>e.amount===rank*5625&&e.purgeRank===5));
    assert(!hero.skillState.channel);
    assert(isRooted(match,target)&&isRooted(match,other));
    assert(!isRooted(match,ally)&&!isDisarmed(match,target));
    assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A2QT.effect.model&&e.target===target.id));
    const reveal=[...match.units.values()].find(u=>u.key==="o00Z");
    assert.equal(reveal.x,target.x);
    assert.equal(match.sight(reveal),600);
    assert.equal(reveal.expires,match.frame+10);
    replay(match,49);
    assert(isRooted(match,target));
    replay(match,1);
    assert(!isRooted(match,target));
    report.ranks.push({fortune:rank,amount:hits[0].amount});
  }
  for(const [frames,expected] of [[1,1],[13,1],[14,2],[24,3],[34,4],[44,5]]){
    const {match,hero,target,other}=fixture([1,0,0,0]);
    other.x=target.x+240*256+1;
    cast(match,hero,0,target);
    replay(match,frames-1);
    send(match,1,"hold");
    const hits=replay(match,1).filter(e=>e.kind==="oracleFortuneHit");
    assert.equal(hits.length,1);
    assert.equal(hits[0].purgeRank,expected);
  }
  {
    const {match,hero,target}=fixture([1,0,0,0]);
    send(match,1,"cast",{arg:0,target:target.id});
    replay(match,2);
    assert(kit.visuals(match,hero).some(e=>e.model===data.abilities.A2QT.areaEffect.model));
    send(match,1,"hold");
    assert(!replay(match,60).some(e=>e.kind==="oracleFortuneHit"));
  }
  {
    const {match,hero,target,other}=fixture([1,0,0,0]);
    other.x=target.x+220*256;
    cast(match,hero,0,target);
    target.respawn=match.frame+120;
    match.killNoReward(null,target,"test");
    const hits=replay(match,52).filter(e=>e.kind==="oracleFortuneHit");
    assert.deepEqual(hits.map(e=>e.target),[other.id]);
  }
  report.cases.push("cast-start visuals, spell-effect guard, release-only splash, half-second tiers, 240 boundary and target death");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target,ally}=fixture([0,rank,0,0]);
    const mana=hero.mana;
    assert(match.canCast(hero,1,hero)&&match.canCast(hero,1,ally));
    const at=cast(match,hero,1,target);
    assert.equal(mana-hero.mana,5000);
    assert.equal(hero.cooldowns[1],at+240);
    assert(isDisarmed(match,target));
    assert(hasUnitAbility(match,target,"Abun")&&hasUnitAbility(match,target,"A2T4"));
    assert(!isMagicImmune(match,target));
    assert.equal(spellDamageTakenBasisPoints(match,target),0);
    assert.equal(match.damage(hero,target,25000,"magic"),0);
    const hp=target.hp;
    match.damage(hero,target,10000,"pure");
    assert.equal(hp-target.hp,15000);
    const previous=target.hp;
    const normal=match.damage(hero,target,10000,"physical");
    assert.equal(previous-target.hp,normal+Math.round(normal/2));
    assert.equal(kit.visuals(match,hero).filter(e=>e.skill===1).length,2);
    replay(match,20*(rank+2)-1);
    assert(isDisarmed(match,target));
    replay(match,1);
    assert(!isDisarmed(match,target));
    assert(!hasUnitAbility(match,target,"Abun")&&!hasUnitAbility(match,target,"A2T4"));
    assert.equal(spellDamageTakenBasisPoints(match,target),10000);
    assert.equal(match.damage(hero,target,10000,"magic"),7500);
    report.ranks.push({edict:rank});
  }
  {
    const {match,hero,ally}=fixture([0,1,1,0]);
    ally.buffs=["BNss"];
    ally.hp=100000;
    cast(match,hero,1,ally);
    assert(match.canCast(hero,2,ally));
    cast(match,hero,2,ally);
    assert.equal(ally.hp,100000);
    const benefit=replay(match,20).find(e=>e.kind==="oracleFlamesHeal");
    assert.equal(benefit.amount,1100);
    match.killNoReward(null,ally,"test");
    assert(!isDisarmed(match,ally));
    assert(!kit.visuals(match,hero).some(e=>e.target===ally.id));
  }
  for(const slot of [0,1,2]){
    const {match,hero,target}=fixture();
    target.buffs=["B0BI"];
    cast(match,hero,slot,target);
    assert(match.events.some(e=>e.kind==="spellBlock"&&e.skill===slot));
    assert(!replay(match,60).some(e=>["oracleFortuneHit","oracleFlamesHeal"].includes(e.kind)));
    assert.equal(target.hp,target.maxHp);
    assert(!isDisarmed(match,target)&&!isRooted(match,target));
  }
  report.cases.push("Fates Edict disarm, temporary resistance without immunity, non-recursive secondary damage, ally combinations, enemy-only spell block");
  for(let rank=1;rank<=4;rank++){
    const {match,hero,target}=fixture([0,0,rank,0]);
    const mana=hero.mana;
    target.hp=100000;
    const at=cast(match,hero,2,target);
    assert.equal(mana-hero.mana,4000+rank*1500);
    assert.equal(hero.cooldowns[2],at+60);
    assert.equal(target.hp,100000-rank*6750);
    assert(!replay(match,19).some(e=>e.kind==="oracleFlamesHeal"));
    const heals=replay(match,202).filter(e=>e.kind==="oracleFlamesHeal");
    assert.equal(heals.length,10);
    assert(heals.every((e,i)=>e.frame===at+20*(i+1)&&e.amount===1100*rank));
    assert(!kit.visuals(match,hero).some(e=>e.skill===2));
    report.ranks.push({flames:rank,heals:heals.length});
  }
  {
    const {match,hero,ally}=fixture([0,0,1,0]);
    ally.hp=3000;
    cast(match,hero,2,ally);
    assert.equal(ally.hp,750);
    hero.skills[2]=2;
    assert.equal(replay(match,20).find(e=>e.kind==="oracleFlamesHeal").amount,2200);
    hero.cooldowns[2]=0;
    cast(match,hero,2,ally);
    assert.equal(replay(match,20).filter(e=>e.kind==="oracleFlamesHeal").length,2);
  }
  {
    const {match,hero,target}=fixture([1,4,1,0]);
    cast(match,hero,2,target);
    cast(match,hero,1,target);
    cast(match,hero,0,target);
    const events=replay(match,52);
    assert.equal(events.find(e=>e.kind==="oracleFortuneHit").amount,5625);
    assert(!isDisarmed(match,target));
    assert(!replay(match,60).some(e=>e.kind==="oracleFlamesHeal"));
  }
  report.cases.push("Purifying Flames scripted ten ticks, live skill level, independent overlapping healing, nonlethal ally guard and early purge");
  for(let rank=1;rank<=3;rank++){
    const {match,hero,target,ally}=fixture([0,0,0,rank]);
    assert(!match.canCast(hero,3,target));
    assert(match.canCast(hero,3,hero));
    const mana=hero.mana;
    applyStun(match,ally,5000,"BPSE");
    ally.skillState.buffs=["BPSE","B09Y","retained"];
    const at=cast(match,hero,3,ally);
    assert.equal(mana-hero.mana,20000);
    assert.equal(hero.cooldowns[3],at+400);
    assert.equal(ally.stunUntil,0);
    assert(!hasUnitAbility(match,ally,"B09Y")&&hasUnitAbility(match,ally,"retained"));
    assert(hasUnitAbility(match,ally,"A2T0")&&hasUnitAbility(match,ally,"A2SZ"));
    replay(match,1);
    assert(match.isInvisible(ally));
    match.damage(target,ally,10000,"pure");
    replay(match,1);
    assert.equal(ally.hp,ally.maxHp);
    const until=at+20*(rank+6)+1;
    replay(match,until-match.frame-1);
    assert(match.isInvisible(ally));
    const settle=replay(match,1).find(e=>e.kind==="oraclePromiseEnd");
    assert.equal(settle.sourceAtUs,at*50000+(rank+6)*1000000+40000);
    assert.equal(settle.records,1);
    assert.equal(ally.hp,ally.maxHp-10000);
    assert(!match.isInvisible(ally)&&!hasUnitAbility(match,ally,"A2T0"));
    report.ranks.push({promise:rank,elapsedUs:settle.sourceAtUs-at*50000});
  }
  {
    const {match,hero,target,ally}=fixture([0,0,0,1]);
    ally.hp=1000000;
    const at=cast(match,hero,3,ally);
    for(const value of [200,201,299999,300000]){
      match.damage(target,ally,value,"pure");
      replay(match,1);
      assert.equal(ally.hp,1000000);
    }
    const active=hero.skillState.oracle.promises[0];
    assert.deepEqual(active.records.map(record=>record.amount),[201,299999]);
    ally.hp+=10000;
    replay(match,1);
    assert.equal(active.healing,10000);
    assert.equal(ally.hp,1000000);
    ally.skillState.nativeIntegers={4298:1};
    ally.hp+=10000;
    replay(match,1);
    assert.equal(active.healing,10000);
    ally.skillState.nativeIntegers[4298]=2;
    ally.maxHp+=200000;
    ally.hp+=120000;
    replay(match,1);
    assert.equal(active.healing,10000);
    assert.equal(ally.hp,1120000);
    replay(match,at+140-match.frame);
    const total=active.healing*2;
    const settlement=replay(match,1).find(e=>e.kind==="oraclePromiseEnd");
    assert.equal(settlement.healing,total);
    assert.equal(ally.hp,1120000+total-300200);
  }
  {
    const {match,hero,target,ally}=fixture([0,0,0,1]);
    ally.hp=ally.maxHp-10000;
    cast(match,hero,3,ally);
    ally.hp+=10000;
    replay(match,1);
    match.damage(target,ally,25000,"pure");
    const events=replay(match,140);
    const end=events.find(e=>e.kind==="oraclePromiseEnd");
    assert.equal(ally.hp,ally.maxHp-10000+end.healing-25000);
  }
  report.cases.push("False Promise strict RSI gates, QGI deferred life, invisibility, purge list, double healing, overflow and changed max life");
  for(const source of ["enemy","oracle","grave","early-death"]){
    const {match,hero,target,ally}=fixture([0,0,0,1]);
    ally.hp=10000;
    cast(match,hero,3,ally);
    if(source==="grave")ally.skillState.nativeIntegers={2485:1};
    match.damage(source==="oracle"?hero:target,ally,60000,"pure");
    assert.equal(ally.hp,10000);
    if(source==="early-death")match.killNoReward(null,ally,"test");
    const events=replay(match,141);
    if(source==="enemy"){
      assert.equal(ally.hp,0);
      assert(events.some(e=>e.kind==="death"&&e.target===ally.id&&e.creditHero===target.id));
    }else if(source==="early-death")assert(!events.some(e=>e.kind==="oraclePromiseEnd"&&e.records>0));
    else assert.equal(ally.hp,200);
    assert(!match.isInvisible(ally));
    assert.equal(hero.skillState.oracle.promises.length,0);
  }
  report.cases.push("False Promise attacker credit, Oracle and Grave life floor, interrupted settlement and cleanup");
  for(let slot=0;slot<4;slot++){
    const skills=[0,0,0,0];
    skills[slot]=1;
    const {match,hero,ally}=fixture(skills);
    if(slot===3)ally.hp=10000;
    const op=computerOrder(match,hero.actor);
    assert.equal(op.arg,slot);
    assert.equal(op.type,"cast");
    assert(match.command(op));
    const checksum=match.checksum();
    kit.visuals(match,hero);
    assert.equal(match.checksum(),checksum);
  }
  report.cases.push("ordinary AI and side-effect-free rendering");
  assert(report.maxOperationBytes<=20);
  report.passed=true;
}finally{
  await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
