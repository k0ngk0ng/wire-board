import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/shadow-demon/",local);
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
   if(url===registry&&!/\bshadowDemon:\s*shadowDemonKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {shadowDemonKit}from "./shadow-demon.mjs";\n'+source.replace("export const heroKeys=","kits.shadowDemon=shadowDemonKit;\nexport const heroKeys=");
   }
   return {...result,source};
  }});
 }
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {applyStun,isPaused}=await import("../shared/status.mjs");
 assert(heroes.includes("shadowDemon"),"Shadow Demon must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.shadowDemon=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.shadowDemon={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.shadowDemon.id,"E02H");
 const kit=heroKit("shadowDemon"),origin=[-880,960];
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
 function fixture(slot,rank=1,enhanced=false){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of ["shadowDemon","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(origin[0]+(unit===target?200:0),origin[1]),{points:0,level:16,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp=300000;
  }
  if(enhanced){
   hero.inventory[0]=match.itemRules.newEntry(data.abilities.A2XI.scepter.itemIds[0],0);
   match.syncInventory(hero);match.updateVitals(hero);hero.mana=hero.maxMana;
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
   if(hero.key==="shadowDemon"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function events(match,kind){return match.events.filter(e=>e.kind===kind);}
 function images(match){return [...match.units.values()].filter(unit=>unit.hp>0&&unit.ability==="A1S5");}
 function summon(match,owner,dx,dy=0,properties={}){
  const unit=match.spawnSummoned(owner,data.creeps.scourge.melee,[origin[0]+dx,origin[1]+dy],{controllable:true});
  return Object.assign(unit,{idleAggro:false,nextAttack:10000,...properties});
 }
 function art(match,hero,model){return kit.visuals(match,hero).filter(entry=>entry.model===model);}
 function disableAggro(unit){unit.idleAggro=false;unit.nextAttack=10000;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank),disrupt=data.abilities.A1S8,start=match.frame;
  const creep=summon(match,target,120,100);assert(!match.canCast(hero,0,creep));assert(match.canCast(hero,0,hero));
  const event=cast(match,hero,0,target);
  assert.equal(event.frame-start,7);assert.equal(target.skillState.nativeIntegers[4293],1);
  assert(target.hidden&&target.invulnerable&&isPaused(match,target));assert(!match.visibleTo(0,target));
  assert.equal(match.damage(hero,target,1000,"pure"),0);
  assert.equal(art(match,hero,disrupt.effect.model).length,1);assert.equal(match.reveals.filter(entry=>entry.ability==="A1S8").length,2);
  replay(match,49);assert(!images(match).length);assert(target.hidden);
  replay(match,1);assert(!target.hidden&&!target.invulnerable&&!isPaused(match,target));assert.equal(target.skillState.nativeIntegers[4293],2);
  const copies=images(match);assert.equal(copies.length,2);
  assert.equal(events(match,"skillSound").at(-1).key,"shadowDemonImages");
  assert(events(match,"selectUnit").some(e=>e.target===target.id&&e.audienceActor===1&&!e.additive));
  for(const image of copies){
   assert.equal(match.blueprint(image).model,match.blueprint(target).model);assert.equal(image.ownerActor,0);assert.equal(image.ownerHeroId,hero.id);
   assert(image.controllable&&image.illusion&&hasUnitAbility(match,image,"B0DA"));
   assert.equal(image.order.target,target.id);assert.equal(image.expires-match.frame,ticks(4000+rank*1000));
   assert.equal(match.stats(image).min,Math.floor(match.stats(target).min*(20+10*rank)/100));
   assert.equal(match.damage(target,image,1000,"pure"),1500);assert.equal(match.damage(target,image,1000,"magic"),1125);
   disableAggro(image);
  }
  assert(!match.command({actor:1,type:"unitMove",unit:copies[0].id,x:0,y:0}));
  send(match,0,"unitMove",{unit:copies[0].id,x:origin[0]+350,y:origin[1]});replay(match,2);
  replay(match,copies[0].expires-match.frame-1);assert.equal(images(match).length,2);replay(match,1);
  assert.equal(images(match).length,0);assert.equal(art(match,hero,disrupt.imageDeath.model).length,2);
  report.ranks.push({slot:0,rank,castFrame:event.frame});
 }
 for(const mode of ["self","death","block","stun"]){
  const {match,hero,target}=fixture(0);
  if(mode==="stun"){
   const before=hero.mana;send(match,0,"cast",{arg:0,target:target.id});match.advance(3);applyStun(match,hero,800);
   replay(match,20);assert.equal(hero.mana,before);assert(!target.hidden);continue;
  }
  if(mode==="block")target.nativeBuffs=["B0BI"];
  cast(match,hero,0,mode==="self"?hero:target);
  if(mode==="death")match.killNoReward(hero,target,"disrupt-test");
  if(mode==="self"){assert(hero.hidden);assert.equal(match.reveals.filter(entry=>entry.ability==="A1S8").length,1);}
  replay(match,50);assert(!target.hidden&&!hero.hidden&&!isPaused(match,hero));
  assert.equal(images(match).length,mode==="self"?2:0);
  if(mode==="block")assert.equal(events(match,"spellBlock").length,1);
  if(mode==="self")assert.equal(events(match,"selectUnit").filter(e=>e.audienceActor===0&&e.additive).length,2);
 }
 report.cases.push("M85-o019-M75-DF-M55-two-owned-images-damage-selection-control-and-exit");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank),catcher=data.abilities.A1SB;
  target.x=hero.x+475*256;
  const event=cast(match,hero,1,null,origin);
  assert.equal(art(match,hero,catcher.effect.model).length,1);assert.equal(art(match,hero,catcher.curse.model)[0].target,target.id);
  const before=target.hp;match.damage(hero,target,500,"pure");assert.equal(before-target.hp,500);
  match.damage(hero,target,10000,"pure");assert.equal(before-target.hp,10500+(1+rank)*1000);
  assert.equal(events(match,"shadowDemonAmplify").length,1);
  replay(match,239);assert.equal(art(match,hero,catcher.curse.model).length,1);
  replay(match,1);assert.equal(art(match,hero,catcher.curse.model).length,0);
  const unmarked=target.hp;match.damage(hero,target,1000,"pure");assert.equal(unmarked-target.hp,1000);
  report.ranks.push({slot:1,rank,castFrame:event.frame});
 }
 for(const mode of ["disrupted","edge","immune","empty","multiple"]){
  const {match,hero,target}=fixture(1);
  if(mode==="disrupted"||mode==="edge"){
   hero.skills[0]=1;target.x=hero.x+(mode==="edge"?475:474)*256;cast(match,hero,0,target);
  }
  if(mode==="immune")target.magicImmune=true;
  if(mode==="empty")target.x=hero.x+475*256+1;
  if(mode==="multiple"){
   const creep=summon(match,target,100,120);
   send(match,0,"groundCast",{arg:1,x:origin[0],y:origin[1]});replay(match,7);
   const marks=hero.skillState.shadowDemon.curses;
   assert.equal(marks.length,1);assert([target.id,creep.id].includes(marks[0].target));continue;
  }
  cast(match,hero,1,null,origin);
  assert.equal(hero.skillState.shadowDemon.curses.length,mode==="disrupted"?1:0,mode);
  if(mode==="disrupted"){
   replay(match,50);hero.skills[1]=4;const hp=target.hp;match.damage(hero,target,10000,"pure");assert.equal(hp-target.hp,15000);
  }
 }
 report.cases.push("MB5-disrupted-strict-radius-one-seeded-victim-MA5-threshold-live-rank-12s-no-recursion");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank),poison=data.abilities.A1S4;
  assert(!abilityAvailable(match,hero,5));
  const event=cast(match,hero,2,null,[origin[0]+1000,origin[1]]);
  assert(abilityAvailable(match,hero,5));
  assert.equal(art(match,hero,data.summonedUnits.h0C2.model).filter(a=>a.kind==="projectile").length,1);
  replay(match,1);const shot=hero.skillState.shadowDemon.shots[0];
  assert.equal(shot.x,hero.x+40*256);assert.equal(target.maxHp-target.hp,3750);
  assert.equal(target.skillState.nativeIntegers[627],1);
  const label=events(match,"shadowDemonPoisonStack").at(-1);assert.equal(label.text,"+1");assert.equal(label.floatingText.lifetimeMs,3000);
  assert(kit.visuals(match,hero).some(v=>v.target===target.id&&v.attachment==="chest"));
  replay(match,28);assert.equal(shot.x,hero.x+1440*256);replay(match,1);assert.equal(shot.x,hero.x+1480*256);
  assert(!hero.skillState.shadowDemon.shots.length);assert.equal(events(match,"shadowDemonPoisonStack").length,1);
  const release=cast(match,hero,5),pop=events(match,"shadowDemonPoisonRelease").at(-1);
  assert.equal(pop.raw,[2000,3500,5000,6500][rank-1]);assert.equal(pop.frame,release.frame);assert.equal(pop.text,pop.raw/100+"!");
  assert.equal(pop.floatingText.lifetimeMs,2000);assert.equal(target.skillState.nativeIntegers[627],0);
  assert.equal(art(match,hero,poison.heroMark.model).length,0);
  report.ranks.push({slot:2,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(2),point=[origin[0]+1000,origin[1]];
  const edge=summon(match,target,160,215),outside=summon(match,target,160,215),immune=summon(match,target,120,80,{magicImmune:true});
  outside.y++;cast(match,hero,2,null,point);replay(match,30);
  assert(hasUnitAbility(match,hero,"A1S9"));
  assert.equal(edge.skillState.nativeIntegers[627],1);assert(!outside.skillState?.nativeIntegers?.[627]);assert(!immune.skillState?.nativeIntegers?.[627]);
  assert(kit.visuals(match,hero).some(v=>v.target===edge.id&&v.attachment==="origin"));
  match.killNoReward(hero,edge,"poison-target");assert.equal(edge.skillState.nativeIntegers[627],0);
  const first=hero.skillState.shadowDemon.poisons[0].until;
  for(let stack=2;stack<=6;stack++){
   match.advance(hero.cooldowns[2]-match.frame);
   cast(match,hero,2,null,point);replay(match,1);assert.equal(target.skillState.nativeIntegers[627],stack);
  }
  const end=hero.skillState.shadowDemon.poisons[0].until;assert(end>first);
  hero.skills[2]=4;replay(match,end-match.frame);assert.equal(target.skillState.nativeIntegers[627],6);
  replay(match,1);assert.equal(events(match,"shadowDemonPoisonRelease").at(-1).raw,109000);
  assert.equal(target.skillState.nativeIntegers[627],0);
 }
 {
  const {match,hero,target}=fixture(2);hero.skills[0]=1;
  cast(match,hero,2,null,[origin[0]+800,origin[1]]);replay(match,2);cast(match,hero,0,target);
  assert(target.invulnerable);cast(match,hero,5);
  assert(target.invulnerable);assert.equal(events(match,"shadowDemonPoisonRelease").at(-1).amount,1500);
 }
 report.cases.push("M25-74-steps-215-radius-M15-UYI-M05-six-stacks-strict-deadline-4293-and-A1S9");
 for(const enhanced of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank,enhanced),purge=data.abilities.A2XI;
  assert(!match.canCast(hero,3,hero));
  const speed=match.stats(target).speed;
  target.skillState??={};target.skillState.buffs=["B07W"];target.skillState.speedBonuses=[{buff:"B07W",ability:"A0R7",until:9999,moveBasisPoints:100000}];
  const event=cast(match,hero,3,target);
  assert.equal(event.ability,enhanced?"A2Y4":"A1SA");assert.equal(event.nativeRank,enhanced?1:rank);
  assert(!hasUnitAbility(match,target,"B07W"));assert(hasUnitAbility(match,target,"B0D9"));
  assert(match.stats(target).speed<speed);assert(!isPaused(match,target));
  assert.equal(art(match,hero,purge.buff.model)[0].attachment,"overhead");
  if(enhanced)assert.equal(hero.skillState.nativeIntegers[826],2);
  else assert.equal(hero.cooldowns[3],event.frame+1000);
  replay(match,99);assert(!events(match,"shadowDemonPurgeHit").length);replay(match,1);
  const hit=events(match,"shadowDemonPurgeHit").at(-1);
  assert.equal(hit.frame,event.frame+100);assert.equal(hit.raw,10000+rank*10000);assert.equal(hit.amount,Math.floor(hit.raw*75/100));
  assert.equal(match.stats(target).speed,speed);assert(!hasUnitAbility(match,target,"B0D9"));
  report.ranks.push({slot:3,rank,enhanced,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(3,1,true),scepter=data.abilities.A2XI.scepter;
  assert.equal(hero.skillState.nativeIntegers[826],3);
  for(const remaining of [2,1,0]){
   assert.equal(kit.abilityPresentation(match,hero,3).icon,data.abilities[scepter.chargeIds[remaining+1]].icon);
   cast(match,hero,3,target);assert.equal(hero.skillState.nativeIntegers[826],remaining);
  }
  assert.equal(kit.abilityPresentation(match,hero,3).icon,data.abilities.A2XH.icon);
  assert(!match.canCast(hero,3,target));
  const next=hero.cooldowns[3];assert(next>match.frame);
  replay(match,next-match.frame-1);assert.equal(hero.skillState.nativeIntegers[826],0);
  replay(match,1);assert.equal(hero.skillState.nativeIntegers[826],1);assert(match.canCast(hero,3,target));
  match.advance(799);replay(match,1);assert.equal(hero.skillState.nativeIntegers[826],2);
  match.advance(800);assert.equal(hero.skillState.nativeIntegers[826],3);
  hero.inventory[0]=null;match.syncInventory(hero);assert.equal(match.rank(hero,3).nativeAbility,"A1SA");
 }
 {
  const {match,hero,target}=fixture(3);target.nativeBuffs=["B0BI"];
  cast(match,hero,3,target);replay(match,100);assert.equal(events(match,"spellBlock").length,1);
  assert.equal(events(match,"shadowDemonPurgeHit").length,0);
 }
 {
  const {match,hero,target}=fixture(3),creep=summon(match,target,145,50);
  cast(match,hero,3,creep);assert(isPaused(match,creep));
  replay(match,59);assert(isPaused(match,creep));replay(match,1);assert(!isPaused(match,creep));
 }
 report.cases.push("Aprg-ME5-MD5-zero-then-five-pulses-dispel-slow-pause-XEI-three-charges-MH5-refill");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","shadowDemon","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4),ally=match.hero(0);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   const delta=unit===hero?0:unit===ally?200:2500+index*50;
   Object.assign(unit,worldPoint(origin[0]+delta,origin[1]),{points:1,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  send(match,4,"learn",{arg:0});match.advance();ally.disableHelp=true;assert(!match.canCast(hero,0,ally));
  ally.disableHelp=false;cast(match,hero,0,ally);replay(match,50);
  assert.equal(images(match).length,2);assert(images(match).every(image=>image.ownerActor===4&&image.team===0));
  const selected=events(match,"selectUnit");assert.equal(selected.filter(e=>e.audienceActor===4&&e.additive).length,2);
  assert(selected.some(e=>e.audienceActor===0&&e.target===ally.id&&!e.additive));
 }
 report.cases.push("ten-seats-disable-help-ally-owner-and-additive-selection");
 for(const slot of [0,1,2,3]){
  const {match,target}=fixture(slot);
  const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(12);assert(events(match,"cast").some(e=>e.skill===slot));
  target.invisible=true;match.vision.update(match,true);
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
 }
 assert.equal(report.ranks.length,18);assert(report.maxOperationBytes<=20);
 report.cases.push("all-AI-active-orders-use-visible-targets-and-compact-existing-operations");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
