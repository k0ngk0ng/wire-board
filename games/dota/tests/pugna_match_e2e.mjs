import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/pugna/",local);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,scope:"Encoded DotaMatch orders, all ranks, timers, owner attribution and JSON replay",registration:isolated?"private-process":"repository",nativeRuntimeObserved:false,releaseReady:false,cases:[],ranks:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  const engine=new URL("../shared/match.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry&&url!==engine)return result;
   let source=Buffer.from(result.source).toString();
   if(url===registry&&!/\bpugna:\s*pugnaKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {pugnaKit}from "./pugna.mjs";\n'+source.replace("export const heroKeys=","kits.pugna=pugnaKit;\nexport const heroKeys=");
   }
   if(url===engine&&!source.includes("etherealAttackBlocked")){
    report.privateSharedAdapter=true;
    source='import {etherealAttackBlocked,etherealDamage,fixedHitDamage}from "./ethereal.mjs";\n'+source
      .replace("target.id === source.id ||","target.id === source.id || etherealAttackBlocked(this,target) ||")
      .replace("let amount = raw;",'let amount=etherealDamage(this,target,raw,type);if(type==="physical"&&raw>0&&!amount)return 0;')
      .replace("const lifeContext=Object.freeze(","amount=fixedHitDamage(this,source,target,amount);const lifeContext=Object.freeze(");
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
 const {isDisarmed}=await import("../shared/disarm.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {applyStun}=await import("../shared/status.mjs");
 assert(heroes.includes("pugna"),"Pugna must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.pugna=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.pugna={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.pugna.id,"H00H");
 const kit=heroKit("pugna"),origin=[-960,832];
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
  for(const [actor,key]of ["pugna","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(origin[0]+(unit===target?200:0),origin[1]),{points:0,level:16,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp=300000;
  }
  if(enhanced){
   hero.inventory[0]=match.itemRules.newEntry(data.abilities.A0CC.scepter.itemIds[0],0);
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
   if(hero.key==="pugna"){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank);
  const before=match.frame,event=cast(match,hero,0,null,origin);
  assert.equal(event.frame-before,1+ticks(200+500));
  assert.equal(target.maxHp-target.hp,Math.floor([100,175,250,325][rank-1]*75));
  assert(kit.visuals(match,hero).some(v=>v.model===data.abilities.A0MT.effect.model));
  report.ranks.push({slot:0,rank,castFrame:event.frame});
  replay(match,20);
 }
 for(const dx of [-1,0,1]){
  const {match,hero,target}=fixture(0);
  target.x=hero.x+400*256+dx;
  cast(match,hero,0,null,origin);
  assert.equal(target.maxHp-target.hp,dx<=0?7500:0);
 }
 {
  const {match,hero}=fixture(0),tower=match.structures.find(u=>u.team!==hero.team&&u.role==="tower");
  Object.assign(tower,{hp:50000,maxHp:50000,invulnerable:false,...worldPoint(origin[0]+100,origin[1])});
  cast(match,hero,0,null,origin);
  assert.equal(tower.hp,45000);
 }
 {
  const {match,hero}=fixture(0),before=hero.mana;
  send(match,0,"groundCast",{arg:0,x:origin[0],y:origin[1]});match.advance(3);
  assert(kit.audioLoops(match,hero).some(value=>value.key==="pugnaBlast"));
  replay(match,1);assert.equal(kit.audioLoops(match,hero).length,1);
  send(match,0,"stop");replay(match,12);
  assert.equal(kit.audioLoops(match,hero).length,0);
  assert.equal(hero.mana,before);assert(!match.events.some(e=>e.kind==="cast"&&e.source===hero.id));
 }
 report.cases.push("AHbz-cost-cast-windup-400-radius-adjacent-fixed-coordinates-building-half-damage-and-interruption");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank);
  target.magicImmune=true;assert(!match.canCast(hero,1,target));target.magicImmune=false;
  const speed=match.stats(target).speed;
  const event=cast(match,hero,1,target);
  assert(isDisarmed(match,target));assert(!match.canAttack(hero,target,true));
  assert.equal(match.stats(target).speed,Math.floor(speed*7500/10000));
  assert.equal(match.damage(hero,target,10000,"physical"),0);
  const hp=target.hp;
  assert.equal(match.damage(hero,target,10000,"magic"),10500);
  const correction=match.events.filter(e=>e.kind==="pugnaBanishCorrection");
  assert.equal(correction.length,1);assert.equal(correction[0].raw,533);
  assert.equal(hp-target.hp,10500+Math.floor(Math.round(533*14000/10000)*75/100));
  replay(match,ticks(1500+500*rank)-1);assert(isDisarmed(match,target));
  replay(match,1);assert(!isDisarmed(match,target));assert(match.canAttack(hero,target,true));assert(!hasUnitAbility(match,target,"B01N"));
  report.ranks.push({slot:1,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(1);
  cast(match,hero,1,hero);
  assert(isDisarmed(match,hero));const before=hero.hp;
  match.damage(target,hero,10000,"magic");
  assert.equal(before-hero.hp,10500);
  replay(match,1);assert.equal(before-hero.hp,10500-Math.round(10500*107/1000));
 }
 report.cases.push("AW5-enemy-and-self-AV5-owner-branch-AH5-correction-QGI-defer-and-end-frame");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank),prior=match.stats(target).manaRegen;
  const event=cast(match,hero,2),ward=[...match.units.values()].find(unit=>unit.ability==="A09D");
  assert(ward);assert.equal(ward.hp,400);assert.equal(ward.ownerActor,hero.actor);
  assert.equal(ward.key,["o00M","o00L","o00O","o00N"][rank-1]);assert.equal(ward.expires,event.frame+600);
  assert.equal(match.stats(target).manaRegen,prior-rank*150);
  const original=target.x;
  for(const dx of [-1,0,1]){target.x=ward.x+1600*256+dx;target.y=ward.y;assert.equal(match.stats(target).manaRegen,prior-(dx<=0?rank*150:0));}
  target.x=original;target.y=hero.y;target.skills[0]=1;
  const before=target.hp;
  cast(match,target,0,null,[origin[0]+400,origin[1]]);
  const hit=match.events.find(e=>e.kind==="pugnaManaFlare"&&e.source===ward.id);
  assert(hit);assert.equal(hit.target,target.id);assert.equal(hit.raw,5000+(rank-1)*1250);
  assert.equal(before-target.hp,Math.floor(hit.raw*75/100));
  assert(kit.visuals(match,hero).some(v=>v.kind==="lightning"&&v.type==="MFPB"));
  const bolt=kit.visuals(match,hero).find(v=>v.kind==="projectile"&&v.model===data.abilities.A09D.missile.model);
  assert(bolt);assert.equal(bolt.x,ward.x);replay(match,1);
  assert(kit.visuals(match,hero).find(v=>v.key===bolt.key).x>bolt.x);
  replay(match,12);
  if(rank===1){
   for(const hp of [300,200,100,0]){assert.equal(match.damage(target,ward,10000,"physical"),100);assert.equal(ward.hp,hp);}
   assert.equal(match.stats(target).manaRegen,prior);
  }else if(rank===2){
   const creep=[...match.units.values()].find(u=>u.kind==="creep")??match.structures[0];
   for(let i=1;i<=16;i++){assert.equal(match.damage(creep,ward,7500,"physical"),25);assert.equal(ward.hp,400-i*25);}
  }else if(rank===4){
   replay(match,ward.expires-match.frame-1);assert(ward.hp>0);replay(match,1);assert.equal(ward.hp,0);
   assert.equal(kit.audioLoops(match,hero).length,0);
  }
  report.ranks.push({slot:2,rank,castFrame:event.frame});
 }
 report.cases.push("four-nether-wards-source-owner-aura-radius-actual-caster-mana-flare-fixed-HP-death-expiry-and-replay");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","pugna","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4),enemy=match.hero(5),ally=match.hero(0);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   const delta=unit===hero?0:unit===enemy?200:unit===ally?-200:2500+index*50;
   Object.assign(unit,worldPoint(origin[0]+delta,origin[1]),{points:2,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  send(match,4,"learn",{arg:2});match.advance();
  const regular=match.stats(enemy).manaRegen,sameTeam=match.stats(ally).manaRegen;
  cast(match,hero,2);
  const ward=[...match.units.values()].find(unit=>unit.ability==="A09D");
  assert.equal(ward.ownerActor,4);assert.equal(ward.team,0);assert.equal(ward.playerColor,hero.playerColor);
  replay(match,1);
  assert.equal(match.stats(enemy).manaRegen,regular-150);
  assert.equal(match.stats(ally).manaRegen,sameTeam);
  assert(hasUnitAbility(match,enemy,"B01O"));assert(!hasUnitAbility(match,ally,"B01O"));
  assert(kit.visuals(match,hero).some(v=>v.target===enemy.id&&v.model===data.abilities.A09D.auraBuff.model));
  match.killNoReward(hero,ward,"test-ward-cleanup");
  assert.equal(match.stats(enemy).manaRegen,regular);
  assert(!hasUnitAbility(match,enemy,"B01O"));replay(match,2);
 }
 report.cases.push("actor-four-faction-zero-owned-ward-ten-seats-aura-target-and-visual-cleanup");
 for(const enhanced of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank,enhanced),before=target.hp;
  const event=cast(match,hero,3,target),mana=hero.mana;
  assert.equal(hero.skillState.channel.ability,enhanced?"A02Z":"A0CC");
  assert(kit.visuals(match,hero).some(v=>v.kind==="lightning"&&v.type==="DRAL"));
  assert.equal(kit.audioLoops(match,hero).length,1);
  replay(match,4);assert.equal(target.hp,before);replay(match,1);
  const raw=(enhanced?[4500,6000,7500]:[3000,4000,5000])[rank-1];
  assert.equal(target.hp,before-Math.floor(raw*75/100));
  assert.equal(hero.mana,mana+raw);
  const range=enhanced?1150:1100;
  target.x=hero.x+range*256;replay(match,1);assert(hero.skillState.channel);
  target.x++;replay(match,1);assert(!hero.skillState.channel);
  assert.equal(kit.audioLoops(match,hero).length,0);assert(!hasUnitAbility(match,hero,"Bdcl"));
  report.ranks.push({slot:3,rank,enhanced,castFrame:event.frame});
 }
 for(const interrupt of ["stop","stun","death","timeout"]){
  const {match,hero,target}=fixture(3);
  hero.hp-=20000;const before=hero.hp;
  cast(match,hero,3,target);
  replay(match,5);
  assert.equal(hero.hp,before+2250);
  if(interrupt==="stop")send(match,0,"stop");
  if(interrupt==="stun")applyStun(match,hero,500,"BPSE");
  if(interrupt==="death")match.damage(hero,target,target.hp*2,"pure");
  replay(match,interrupt==="timeout"?195:3);
  assert(!hero.skillState.channel);assert.equal(kit.audioLoops(match,hero).length,0);
  assert.equal(match.events.filter(e=>e.kind==="spellEndCast"&&e.slot===3).length,1);
 }
 report.cases.push("six-AHdr-ranks-Scepter-alias-quarter-second-mana-life-transfer-stop-stun-death-maximum-and-distance");
 for(const slot of [0,1,2,3]){
  const {match,target}=fixture(slot);
  const operation=computerOrder(match,0);
  assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(18);assert(match.events.some(e=>e.kind==="cast"&&e.skill===slot));
  target.invisible=true;match.vision.update(match,true);
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
 }
 assert.equal(report.ranks.length,18);assert(report.maxOperationBytes<=20);
 report.cases.push("four-AI-orders-legal-visible-compact");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
