import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/terrorblade/",local);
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
   if(url===registry&&!/\bterrorblade:\s*terrorbladeKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {terrorbladeKit}from "./terrorblade.mjs";\n'+source.replace("export const heroKeys=","kits.terrorblade=terrorbladeKit;\nexport const heroKeys=");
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
 const {applyStun}=await import("../shared/status.mjs");
 assert(heroes.includes("terrorblade"),"Terrorblade must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.terrorblade=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.terrorblade={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.terrorblade.id,"Eevi");
 const kit=heroKit("terrorblade"),origin=[-880,960];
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
  for(const [actor,key]of ["terrorblade","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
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
   if(hero.key==="terrorblade"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function image(match,ability){return [...match.units.values()].find(unit=>unit.ability===ability&&unit.hp>0);}
 function art(match,hero,path){return kit.visuals(match,hero).filter(entry=>entry.model===path);}
 function events(match,kind){return match.events.filter(event=>event.kind===kind);}
 function summon(match,owner){
  const unit=match.spawnSummoned(owner,data.creeps.scourge.melee,[origin[0]+120,origin[1]+100],{controllable:true});
  return Object.assign(unit,{idleAggro:false,nextAttack:10000});
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank),definition=data.abilities.A2KZ;
  assert(!match.canCast(hero,0,hero));target.magicImmune=true;assert(!match.canCast(hero,0,target));target.magicImmune=false;
  const base=match.stats(target),event=cast(match,hero,0,target),copy=image(match,"A24K");
  assert(copy&&copy.illusion&&!copy.controllable);assert.equal(copy.ownerActor,0);assert.equal(copy.ownerHeroId,hero.id);
  assert.equal(copy.x,target.x+100*256);assert.equal(copy.y,target.y+100*256);
  assert.equal(copy.skillState.nativeOpacityByte,102);assert(hasUnitAbility(match,copy,"Aloc"));
  assert(!match.canAttack(target,copy,true));assert(!match.command({actor:0,type:"unitMove",unit:copy.id,x:0,y:0}));
  assert.equal(copy.order.target,target.id);assert.equal(copy.expires,event.frame+ticks(1500+rank*1000));
  assert.equal(match.stats(copy).speed,522);assert.equal(match.stats(copy).min,Math.floor(base.min*(30+10*rank)/100));
  assert.equal(match.stats(target).speed,Math.floor(base.speed*4000/10000));assert(match.stats(target).interval>base.interval);
  assert(hasUnitAbility(match,target,"A26W")&&hasUnitAbility(match,target,"B0EJ"));
  assert.equal(art(match,hero,definition.marker.model).length,1);
  assert.deepEqual(art(match,hero,definition.buff.model).map(item=>item.attachment),["overhead","chest","head"]);
  assert(events(match,"skillSound").some(e=>e.key==="terrorbladeReflection"&&!e.global));
  match.clearOrder(copy);copy.idleAggro=false;replay(match,3);assert(!copy.order);replay(match,1);assert.equal(copy.order.target,target.id);
  replay(match,copy.expires-match.frame-1);assert(copy.hp>0);replay(match,1);
  assert.equal(copy.hp,0);assert(!hasUnitAbility(match,target,"B0EJ"));assert.equal(match.stats(target).speed,base.speed);
  assert(art(match,hero,definition.image.death.model).length);
  report.ranks.push({slot:0,rank,castFrame:event.frame});
 }
 for(const mode of ["unit","immune","death","exception"]){
  const {match,hero,target}=fixture(0),victim=mode==="unit"||mode==="exception"?summon(match,target):target;
  if(mode==="exception")victim.definition.id=data.abilities.A2KZ.excludedTypes[0];
  cast(match,hero,0,victim);
  const copy=image(match,"A24K");assert(copy);
  if(mode==="unit")assert(!match.blueprint(copy).unitTypes.includes("hero"));
  if(mode==="immune"){
   victim.magicImmune=true;replay(match,3);assert(hasUnitAbility(match,victim,"B0EJ"));replay(match,1);
   assert(!hasUnitAbility(match,victim,"B0EJ"));assert(copy.hp>0);
  }
  if(mode==="death"){
   match.killNoReward(hero,victim,"reflection-target");
   assert.equal(copy.hp,0);assert(!hasUnitAbility(match,victim,"B0EJ"));
  }
  if(mode==="exception")assert(!hasUnitAbility(match,victim,"B0EJ"));
 }
 report.cases.push("A24K-reflected-unit-speed-opacity-locust-BJ1-rki-200ms-reissue-and-cleanup");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank),start=match.frame;
  hero.hp=Math.floor(hero.maxHp*2/3);
  const event=cast(match,hero,1),copy=image(match,"A2JN");
  assert.equal(event.frame-start,11);assert(copy?.controllable&&copy.illusion);
  assert.equal(copy.ownerActor,hero.actor);assert.equal(copy.hp,hero.hp);assert.equal(copy.maxHp,hero.maxHp);
  assert.equal(match.blueprint(copy).id,"Eevi");assert.equal(match.stats(copy).range,128);
  assert(hasUnitAbility(match,copy,"BIil")&&!hasUnitAbility(match,copy,"B0EI"));
  assert.equal(match.stats(copy).min,Math.floor(match.stats(hero).min*(20+10*rank)/100));
  assert.equal(match.damage(target,copy,1000,"pure"),3000);assert.equal(match.damage(target,copy,1000,"magic"),2250);
  assert.equal(copy.expires,event.frame+640);
  assert(!match.command({actor:1,type:"unitMove",unit:copy.id,x:0,y:0}));
  send(match,0,"unitMove",{unit:copy.id,x:origin[0]+350,y:origin[1]+150});replay(match,2);
  assert.equal(copy.order?.type,"move");
  send(match,0,"unitAttack",{unit:copy.id,target:target.id});replay(match,3);assert.equal(copy.order?.target,target.id);
  replay(match,copy.expires-match.frame-1);assert(copy.hp>0);replay(match,1);assert.equal(copy.hp,0);
  report.ranks.push({slot:1,rank,castFrame:event.frame});
 }
 report.cases.push("M21-real-0.2-second-cast-A2JN-BIil-current-life-no-B0EI-owner-damage-duration");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank),base=match.stats(hero),morph=data.abilities.A1RI;
  const event=cast(match,hero,2),end=event.frame+ticks((36+4*rank)*1000);
  assert(hasUnitAbility(match,hero,"BEme"));assert.equal(hero.animationOverride.sequence,"morph");
  assert.equal(hero.animationOverride.until,event.frame+30);assert(!match.blueprint(hero).animationProperties.includes("alternate"));
  replay(match,29);assert(hero.animationOverride);replay(match,1);
  assert(!hero.animationOverride);const form=match.blueprint(hero);
  assert.equal(form.id,["Eevm","E02V","E02W","E02U"][rank-1]);
  assert(form.animationProperties.includes("alternate"));assert.equal(form.modelScale,"1.1");
  const stats=match.stats(hero);assert.equal(stats.range,550);assert.equal(stats.min,base.min+rank*20);assert.equal(stats.max,base.max+rank*20);
  assert.equal(stats.hp,base.hp);assert.equal(stats.armor100,base.armor100);assert.equal(stats.projectile,900);
  assert.equal(form.weaponType,"missile");assert.equal(form.attackType,"hero");assert.equal(hero.skills[2],rank);
  hero.skills[1]=1;cast(match,hero,1);const copy=image(match,"A2JN");assert(copy);
  assert.equal(match.stats(copy).range,550);assert(match.blueprint(copy).animationProperties.includes("alternate"));
  copy.idleAggro=false;copy.nextAttack=10000;
  target.x=hero.x+425*256;hero.nextAttack=match.frame;
  send(match,0,"attack",{target:target.id});replay(match,8);
  const projectile=match.effects.find(effect=>effect.source===hero.id&&effect.kind==="attack");
  assert(projectile);assert.equal(projectile.projectile.model,form.projectile);assert.equal(projectile.projectile.speed,900);
  match.clearOrder(hero);hero.nextAttack=10000;hero.idleAggro=false;
  match.advance(end-match.frame-1);replay(match,1);
  assert(!hasUnitAbility(match,hero,"BEme"));assert.equal(match.stats(hero).range,128);assert.equal(match.stats(hero).projectile,0);
  assert.equal(hero.animationOverride.sequence,"morph");assert(match.blueprint(hero).animationProperties.includes("alternate"));
  replay(match,ticks(morph.exitMs));assert(!hero.animationOverride);assert(!match.blueprint(hero).animationProperties.includes("alternate"));
  assert.equal(match.stats(hero).min,base.min);
  report.ranks.push({slot:2,rank,castFrame:event.frame,endFrame:end});
 }
 {
  const {match,hero,target}=fixture(2);
  cast(match,hero,2);replay(match,30);assert(match.blueprint(hero).animationProperties.includes("alternate"));
  match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(match.blueprint(hero).id,"Eevi");assert(!hasUnitAbility(match,hero,"BEme"));assert(!hero.animationOverride);
 }
 report.cases.push("A1RI-BEme-ANcr-four-forms-morph-alternate-weapon-ranged-shot-return-and-death");
 for(let rank=1;rank<=3;rank++){
  const threshold=30-rank*5;
  for(const percent of [threshold-1,threshold,threshold+1,11,70]){
   const {match,hero,target}=fixture(3,rank),definition=data.abilities.A07Q;
   hero.maxHp=100000;target.maxHp=250000;hero.hp=percent*1000;target.hp=25000;
   assert(!match.canCast(hero,3,hero));assert(!match.canCast(hero,3,summon(match,target)));
   const event=cast(match,hero,3,target);
   assert.equal(hero.hp,20000);assert.equal(target.hp,(percent<threshold?20:percent)*2500);
   assert.equal(art(match,hero,definition.missile.model).length,2);
   const swap=events(match,"terrorbladeSunder")[0];assert.equal(swap.casterBefore,percent*1000);assert.equal(swap.targetBefore,25000);
   replay(match,6);assert.equal(art(match,hero,definition.missile.model).length,0);
   assert.equal(art(match,hero,definition.impact.model).length,2);assert.equal(events(match,"terrorbladeSunder").length,1);
   if(percent===threshold)report.ranks.push({slot:3,rank,castFrame:event.frame});
  }
 }
 {
  const {match,hero,target}=fixture(3);
  hero.hp=100;hero.maxHp=target.maxHp=100000;target.hp=75000;
  cast(match,hero,3,target);assert.equal(hero.hp,75000);assert.equal(target.hp,100);
 }
 {
  const {match,hero,target}=fixture(3),mana=hero.mana;
  send(match,0,"cast",{arg:3,target:target.id});match.advance(3);applyStun(match,hero,500);replay(match,8);
  assert.equal(hero.mana,mana);assert.equal(events(match,"terrorbladeSunder").length,0);
 }
 report.cases.push("EZ5-snapshots-ED5-minimum-strict-cutoffs-unit-life-guard-A07R-dual-projectile-and-interruption");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","terrorblade","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4),ally=match.hero(0);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   const delta=unit===hero?0:unit===ally?200:2500+index*50;
   Object.assign(unit,worldPoint(origin[0]+delta,origin[1]),{points:2,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  for(const slot of [1,3]){send(match,4,"learn",{arg:slot});match.advance();}
  cast(match,hero,1);const copy=image(match,"A2JN");assert.equal(copy.ownerActor,4);assert.equal(copy.team,0);
  hero.hp=hero.maxHp=200000;ally.maxHp=100000;ally.hp=60000;
  cast(match,hero,3,ally);
  const exchange=events(match,"terrorbladeSunder")[0];
  assert.equal(exchange.source,hero.id);assert.equal(exchange.target,ally.id);
  assert.equal(hero.hp,Math.round(hero.maxHp*exchange.targetBefore/ally.maxHp));assert.equal(ally.hp,100000);
  replay(match,3);
 }
 for(const slot of [0,1,2,3]){
  const {match,hero,target}=fixture(slot);
  if(slot===3)hero.hp=hero.maxHp/3;
  const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(15);assert(events(match,"cast").some(e=>e.skill===slot));
  target.invisible=true;match.vision.update(match,true);
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
 }
 assert.equal(report.ranks.length,15);assert(report.maxOperationBytes<=20);
 report.cases.push("ten-seat-hero-ally-sunder-control-four-legal-AI-spells-and-binary-operation-limit");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
