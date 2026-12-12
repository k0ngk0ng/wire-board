import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/morphling/",local);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,scope:"Encoded DotaMatch orders, all ranks, timers, owner attribution and JSON replay",registration:isolated?"private-process":"repository",nativeRuntimeObserved:false,releaseReady:false,cases:[],ranks:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  await mkdir(new URL("isolated/",out),{recursive:true});
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   let source=Buffer.from(result.source).toString();
   if(url===registry&&!/\bmorphling:\s*morphlingKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {morphlingKit}from "./morphling.mjs";\n'+source.replace("export const heroKeys=","kits.morphling=morphlingKit;\nexport const heroKeys=");
   }
   return {...result,source};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {changeNativeAttributes}=await import("../shared/native-attributes.mjs");
 assert(heroes.includes("morphling"),"Morphling must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.morphling=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.morphling={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.morphling.id,"O00P");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 const kit=heroKit("morphling"),origin=[-880,960];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),JSON.stringify({actor,type,fields}));
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,match.mode,{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<count;i++){
   match.advance();peer.advance();assert.equal(peer.checksum(),match.checksum());report.replayedFrames++;
  }
 }
 function fixture(slot,rank=1){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of ["morphling","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(origin[0]+(unit===target?200:0),origin[1]),{points:0,level:16,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp=300000;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  hero.points=rank;
  for(let i=0;i<rank;i++){send(match,0,"learn",{arg:slot});match.advance();assert.equal(hero.skills[slot],i+1);}
  return {match,hero,target};
 }
 function cast(match,hero,slot,target=null,point=null){
  const start=match.eventId,before=hero.mana,rank=match.rank(hero,slot);
  send(match,hero.actor,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});
  for(let i=0;i<60;i++){
   match.advance();
   const event=match.events.find(e=>e.n>start&&e.kind==="cast"&&e.source===hero.id&&e.skill===slot);
   if(!event)continue;
   hero.idleAggro=false;
   if(hero.key==="morphling"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot===7?6:slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function events(match,kind){return match.events.filter(e=>e.kind===kind);}
 function visuals(match,hero,model){return kit.visuals(match,hero).filter(entry=>entry.model===model);}
 function image(match){return [...match.units.values()].find(unit=>unit.ability==="A0G8"&&unit.hp>0);}
 function summon(match,owner,x,y){
  const unit=match.spawnSummoned(owner,data.creeps.scourge.melee,[origin[0]+x,origin[1]+y],{controllable:true});
  return Object.assign(unit,{idleAggro:false,nextAttack:10000});
 }
 function stats(match,hero,agi,str){
  const now=match.stats(hero);assert(changeNativeAttributes(hero,{AGI:agi-now.AGI,STR:str-now.STR}));
  match.updateVitals(hero);hero.hp=hero.maxHp;
 }
 {
  const match=new DotaMatch(grid,data,"duel");
  send(match,0,"pick",{arg:heroes.indexOf("morphling")});match.advance();
  const hero=match.hero(0);
  assert.equal(hero.maxHp,51100);assert.equal(hero.hp,51100);assert(!hero.inventory.some(Boolean));
  send(match,1,"pick",{arg:heroes.indexOf("sniper")});match.advance();
  const before=hero.maxHp;replay(match,20);
  assert.equal(hero.maxHp,before);assert.deepEqual(match.blueprint(hero).vertexColor,[216,216,216]);
  assert(hero.skillState.nativeOpacityByte>=229&&hero.skillState.nativeOpacityByte<=255);
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank),wave=data.abilities.A0FN;
  const event=cast(match,hero,0,null,[origin[0]+399,origin[1]]);
  assert(hero.pathingDisabled&&hero.invulnerable);assert.equal(hero.skillState.nativeOpacityByte,0);
  assert.equal(hero.skillState.morphling.wave.remaining,7);
  assert.equal(match.damage(target,hero,1000,"pure"),0);
  replay(match,1);assert.equal(hero.x,(origin[0]+50)*256);assert.equal(target.maxHp-target.hp,(25+75*rank)*75);
  assert.equal(visuals(match,hero,wave.effect.model).length,1);
  replay(match,3);assert.equal(hero.x,(origin[0]+250)*256);assert(hero.invulnerable);
  replay(match,2);assert.equal(hero.x,(origin[0]+350)*256);assert(!hero.pathingDisabled&&!hero.invulnerable);assert.equal(hero.skillState.nativeOpacityByte,255);
  assert.equal(events(match,"morphlingWaveHit").length,1);
  assert.equal(visuals(match,hero,wave.effect.model).length,7);
  report.ranks.push({slot:0,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(0);
  const edge=summon(match,target,0,225),outside=summon(match,target,0,-225),ally=summon(match,hero,0,100),forbidden=summon(match,target,100,100);
  outside.y--;forbidden.nativeBuffs=["A04R"];
  cast(match,hero,0,null,origin);hero.skills[0]=3;
  replay(match,1);assert.equal(hero.x,(origin[0]+50)*256);
  assert.equal(edge.maxHp-edge.hp,25000);assert.equal(target.maxHp-target.hp,18750);
  for(const unit of [outside,ally,forbidden])assert.equal(unit.hp,unit.maxHp);
 }
 {
  const {match,hero,target}=fixture(0);
  cast(match,hero,0,target);replay(match,4);
  assert.equal(hero.x,target.x);assert(!hero.invulnerable);assert.equal(events(match,"morphlingWaveHit").length,1);
 }
 report.cases.push("JS3-powerup-JY3-tint-JI3-point-unit-live-rank-before-move-floor-radius-once-and-restore");
 for(let rank=1;rank<=4;rank++){
  for(const [agi,str]of [[12,36],[20,40],[30,30],[45,30],[60,30]]){
   const {match,hero,target}=fixture(1,rank);
   stats(match,hero,agi,str);
   const event=cast(match,hero,1,target),hit=events(match,"morphlingAdaptiveStrike")[0];
   const damageFactor=Math.max(0,Math.min(1,agi/str-0.5)),controlFactor=Math.max(0,Math.min(1,str/agi-0.5));
   const expected=Math.round(100*(20*rank+(0.25+damageFactor*(0.5*rank-0.25))*agi));
   const duration=Math.round((0.25+controlFactor*rank)*1000000)/1000;
   const tier=[250,500,750,1000,1200,1250,1400,1500,1650,1750,1800,2000,2200,2250,2400,2500,2600,2750,2800,3000,3250,3500,3750,4000].filter(ms=>ms<=duration).at(-1);
   assert.equal(hit.raw,expected);assert.equal(hit.amount,Math.floor(expected*75/100));
   assert.equal(hit.stunMs,tier);assert.equal(hit.pushFixed,Math.round((100+200*controlFactor)*256));
   assert.equal(target.stunUntil,event.frame+ticks(tier));assert.equal(target.stunBuff,"BPSE");
   assert(hit.floatingText&&hit.text.includes("+"));
   assert.equal(visuals(match,hero,data.abilities.A0G6.missile.model).length,1);
   replay(match,3);assert.equal(events(match,"morphlingAdaptiveStrike").length,1);
   if(agi===str)report.ranks.push({slot:1,rank,castFrame:event.frame});
  }
 }
 {
  const {match,hero,target}=fixture(1);
  target.nativeBuffs=["B0BI"];cast(match,hero,1,target);assert.equal(events(match,"spellBlock").length,1);
  assert(!events(match,"morphlingAdaptiveStrike").length);
 }
 report.cases.push("JR3-two-clamped-stat-ratios-DD1-minimum-and-tiered-stun-live-projectile-and-NNI");
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=fixture(2,rank),morph=data.abilities.A0KX,original=match.stats(hero);
  assert.equal(original.AGI,24+15*3+2+rank);assert.equal(original.STR,19+15*2+2+rank);
  assert(!abilityAvailable(match,hero,2)&&abilityAvailable(match,hero,5)&&abilityAvailable(match,hero,6));
  const hp=hero.hp,before=hero.mana;
  send(match,0,"abilityOrder",{arg:5});match.advance();
  assert.equal(match.stats(hero).AGI,original.AGI+2);assert.equal(match.stats(hero).STR,original.STR-2);
  assert.equal(before-hero.mana,[3000,1500,1000,600][rank-1]);assert.equal(hp-hero.hp,3800);
  assert.equal(hero.cooldowns[2],match.frame+ticks(morph.levels[rank-1].cooldownMs));
  send(match,0,"abilityOrder",{arg:6});match.advance();
  assert.equal(match.stats(hero).AGI,original.AGI);assert.equal(match.stats(hero).STR,original.STR);assert.equal(hero.hp,hp);
  send(match,0,"autocastOn",{arg:5});match.advance();const begin=match.frame;
  assert(kit.autocastState(match,hero,5).enabled);assert(!kit.autocastState(match,hero,6).enabled);
  assert.equal(visuals(match,hero,morph.effect.model).length,1);
  replay(match,20);
  const count=[1,2,3,5][rank-1],steps=events(match,"morphlingTransfer").filter(event=>event.automatic);
  assert.equal(steps.length,count);assert.equal(steps.at(-1).frame,begin+20);
  assert(steps.every(step=>step.manaHundredths===[3000,1500,1000,750][rank-1]));
  assert.equal(match.stats(hero).AGI,original.AGI+2*count);
  send(match,0,"autocastOn",{arg:6});match.advance();assert(!kit.autocastState(match,hero,5).enabled&&kit.autocastState(match,hero,6).enabled);
  assert(!hasUnitAbility(match,hero,"A22L")&&hasUnitAbility(match,hero,"A22T"));
  replay(match,20);assert.equal(match.stats(hero).AGI,original.AGI);
  send(match,0,"autocastOff",{arg:6});match.advance();assert(!kit.autocastState(match,hero,6).enabled);
  assert(!hasUnitAbility(match,hero,"A22T"));replay(match,3);
  report.ranks.push({slot:2,rank,transferCount:count});
 }
 {
  const {match,hero}=fixture(2,4);
  stats(match,hero,34,2);const original=hero.mana;
  send(match,0,"abilityOrder",{arg:5});match.advance();assert.equal(match.stats(hero).STR,2);assert.equal(hero.mana,original);
  stats(match,hero,34,3);hero.mana=749;send(match,0,"autocastOn",{arg:5});match.advance();replay(match,4);
  assert.equal(match.stats(hero).STR,3);hero.mana=750;replay(match,4);
  assert.equal(match.stats(hero).STR,1);assert.equal(hero.mana,0);
 }
 {
  const {match,hero}=fixture(2,3);
  const prior=match.stats(hero).STR;send(match,0,"autocastOn",{arg:6});match.advance();
  send(match,0,"abilityOrder",{arg:5});match.advance();assert.equal(match.stats(hero).STR,prior);
  replay(match,19);assert.equal(match.stats(hero).STR,prior+6);
 }
 report.cases.push("A0KX-A0KW-JW3-bonus-JH3-mutual-toggles-JA3-cost-stat-threshold-guard-and-1-over-3-period");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank);
  assert(!match.canCast(hero,3,hero));assert(!abilityAvailable(match,hero,7));
  const event=cast(match,hero,3,target),copy=image(match);
  assert(copy?.controllable&&copy.illusion);assert.equal(copy.ownerActor,0);assert.equal(copy.team,hero.team);assert.equal(copy.playerColor,target.playerColor);
  assert.equal(match.stats(copy).min,Math.floor(match.stats(target).min/2));assert.equal(match.damage(target,copy,1000,"pure"),1000);
  assert(hasUnitAbility(match,copy,"B030"));assert.equal(copy.expires,event.frame+ticks(15000+15000*rank));
  assert(!abilityAvailable(match,hero,3)&&abilityAvailable(match,hero,7));
  assert.equal(hero.skillState.nativeHandles[228],target.id);assert.equal(hero.skillState.nativeHandles[229],copy.id);
  assert(!match.command({actor:1,type:"unitMove",unit:copy.id,x:0,y:0}));
  send(match,0,"unitMove",{unit:copy.id,x:origin[0]+440,y:origin[1]+200});replay(match,20);
  const labels=events(match,"morphlingReplicaTime");
  assert.equal(labels.length,2);assert(labels.every(e=>e.audienceActor===0&&e.text===String(15*rank+13)));
  copy.nextAttack=10000;copy.idleAggro=false;
  replay(match,copy.expires-match.frame);assert(!image(match));
  assert(abilityAvailable(match,hero,3)&&!abilityAvailable(match,hero,7));
  assert.equal(hero.cooldowns[3],event.frame+1600);
  report.ranks.push({slot:3,rank,castFrame:event.frame});
 }
 for(const mode of ["return","wave","death"]){
  const {match,hero,target}=fixture(3);
  cast(match,hero,3,target);const copy=image(match),cooldown=hero.cooldowns[3];
  if(mode==="death"){match.damage(target,hero,hero.hp*2,"pure");assert(!image(match));assert(!abilityAvailable(match,hero,7));continue;}
  if(mode==="wave"){hero.skills[0]=1;cast(match,hero,0,null,[origin[0]+1000,origin[1]]);assert(hero.invulnerable);}
  copy.idleAggro=false;copy.order={type:"hold"};const point=[copy.x,copy.y];
  const event=cast(match,hero,7);assert.equal(event.skill,7);
  assert.deepEqual([hero.x,hero.y],point);assert(!image(match));assert(!hero.invulnerable&&!hero.pathingDisabled);
  assert.equal(hero.cooldowns[3],cooldown);assert(!abilityAvailable(match,hero,7));assert(abilityAvailable(match,hero,3));
  assert.equal(events(match,"cameraPan").at(-1).audienceActor,0);replay(match,2);
 }
 report.cases.push("A0G8-B030-current-color-countdowns-all-durations-A0GC-cost-return-wave-interruption-and-death");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","morphling","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4),ally=match.hero(0);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   Object.assign(unit,worldPoint(origin[0]+(unit===hero?0:unit===ally?220:2500+index*50),origin[1]),{points:1,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);send(match,4,"learn",{arg:3});match.advance();
  cast(match,hero,3,ally);const copy=image(match);assert.equal(copy.ownerActor,4);assert.equal(copy.playerColor,ally.playerColor);
  cast(match,hero,7);assert.equal(events(match,"cameraPan").at(-1).audienceActor,4);replay(match,2);
 }
 for(const slot of [0,1,2,3]){
  const {match}=fixture(slot);const order=computerOrder(match,0);
  if(slot===2){assert.equal(order.type,"autocastOn");assert([5,6].includes(order.arg));}
  else assert.equal(order.arg,slot);
  assert(match.command(order));match.advance(12);
  if(slot!==2)assert(events(match,"cast").some(e=>e.skill===slot));
 }
 assert.equal(report.ranks.length,15);assert(report.maxOperationBytes<=20);
 report.cases.push("ten-seat-allied-copied-color-actor-four-camera-and-four-compact-AI-choices");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
