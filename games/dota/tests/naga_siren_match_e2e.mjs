import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/naga-siren/",local);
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
   if(url===registry&&!/\bnagaSiren:\s*nagaSirenKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {nagaSirenKit}from "./naga-siren.mjs";\n'+source.replace("export const heroKeys=","kits.nagaSiren=nagaSirenKit;\nexport const heroKeys=");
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
 const {isRooted,isAttackDisabled,isPaused}=await import("../shared/status.mjs");
 assert(heroes.includes("nagaSiren"),"Naga Siren must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.nagaSiren=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.nagaSiren={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.nagaSiren.id,"HC49");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 const kit=heroKit("nagaSiren"),origin=[-880,960];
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
  for(const [actor,key]of ["nagaSiren","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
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
   if(hero.key==="nagaSiren"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function events(match,kind){return match.events.filter(event=>event.kind===kind);}
 function art(match,hero,path){return kit.visuals(match,hero).filter(row=>row.model===path);}
 function images(match){return [...match.units.values()].filter(unit=>unit.ability==="A063"&&unit.hp>0);}
 function summon(match,owner,x,y=0,properties={}){
  const unit=match.spawnSummoned(owner,data.creeps.scourge.melee,[origin[0]+x,origin[1]+y],{controllable:true});
  return Object.assign(unit,{idleAggro:false,nextAttack:10000,...properties});
 }
 function freeze(copies){
  for(const unit of copies){unit.idleAggro=false;unit.nextAttack=10000;unit.order={type:"hold"};}
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank),start=match.frame,gen=hero.disjointGeneration;
  const event=cast(match,hero,0);assert.equal(event.frame-start,14);
  assert.equal(hero.disjointGeneration,gen+1);assert.equal(hero.skillState.nativeIntegers[4422],1);
  assert(hero.hidden&&hero.invulnerable&&hero.pathingDisabled&&isPaused(match,hero));
  assert(!images(match).length);assert.equal(match.damage(target,hero,5000,"pure"),0);
  replay(match,4);assert.equal(hero.skillState.nativeIntegers[4422],2);assert(hero.hidden);
  replay(match,2);assert(!hero.hidden&&!hero.invulnerable&&!hero.pathingDisabled&&!isPaused(match,hero));
  const copies=images(match);assert.equal(copies.length,3);assert.equal(new Set(copies.map(unit=>[unit.x,unit.y].join(","))).size,3);
  for(const image of copies){
   assert(image.controllable&&image.illusion&&hasUnitAbility(match,image,"BOmi"));assert.equal(image.team,hero.team);assert.equal(image.ownerActor,0);
   assert.equal(match.blueprint(image).id,"HC49");assert.equal(image.expires,match.frame+600);
   assert.equal(match.stats(image).min,Math.floor(match.stats(hero).min*(15+5*rank)/100));
   assert.equal(match.damage(target,image,1000,"pure"),(7-rank)*1000);assert.equal(match.damage(target,image,1000,"magic"),(7-rank)*750);
   assert(!match.command({actor:1,type:"unitMove",unit:image.id,x:0,y:0}));
  }
  freeze(copies);send(match,0,"unitMove",{unit:copies[0].id,x:origin[0]+360,y:origin[1]+140});replay(match,2);
  assert.equal(copies[0].order.type,"move");
  replay(match,copies[0].expires-match.frame-1);assert.equal(images(match).length,3);
  replay(match,1);assert(!images(match).length);assert.equal(art(match,hero,data.abilities.A063.death.model).length,3);
  report.ranks.push({slot:0,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(0);
  cast(match,hero,0);match.killNoReward(target,hero,"split-death");replay(match,7);
  assert(!isPaused(match,hero)&&!hero.hidden&&!hero.invulnerable);assert(!images(match).length);
 }
 report.cases.push("AOmi-4422-disjoint-300ms-three-owned-images-ranks-and-death");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank),net=data.abilities.A24D;
  target.x=hero.x+225*256;target.magicImmune=true;
  assert(!match.canCast(hero,1,hero));assert(match.canCast(hero,1,target));
  const event=cast(match,hero,1,target),shot=art(match,hero,net.missile.model)[0];
  assert(shot&&shot.kind==="projectile");assert(!isRooted(match,target));
  replay(match,1);assert.equal(art(match,hero,net.missile.model)[0].x,hero.x+75*256);
  replay(match,1);assert(!isRooted(match,target));replay(match,1);
  assert(isRooted(match,target));assert(!isAttackDisabled(match,target));assert(hasUnitAbility(match,target,"Beng"));
  assert.equal(art(match,hero,net.ground.model)[0].target,target.id);
  const x=target.x;send(match,1,"move",{x:origin[0]+400,y:origin[1]});
  replay(match,ticks(1000+1000*rank)-1);assert.equal(target.x,x);
  replay(match,1);assert(!isRooted(match,target));assert(target.x>x);assert(!hasUnitAbility(match,target,"Beng"));
  report.ranks.push({slot:1,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(0);hero.skills[1]=1;
  cast(match,hero,0);replay(match,6);const copies=images(match);freeze(copies);
  for(const [i,copy]of copies.entries()){copy.x=hero.x-700*256-i;copy.y=hero.y;}
  const other=summon(match,hero,10,110,{illusion:true});
  send(match,0,"cast",{arg:1,target:target.id});match.advance();
  assert.equal(copies[0].animationOverride.sequence,"spell");assert(!copies[1].animationOverride&&!other.animationOverride);
  match.advance(13);hero.idleAggro=false;assert.equal(hero.skillState.nagaSiren.nets.length,2);
  replay(match,3);assert(isRooted(match,target));
  const first=target.skillState.roots[0].until;
  replay(match,10);assert.equal(events(match,"nagaSirenNetHit").length,2);
  assert(target.skillState.roots[0].until>first);
 }
 for(const mode of ["blocked","disjoint","death","air"]){
  const {match,hero,target}=fixture(1);
  const victim=mode==="air"?summon(match,target,150):target;
  if(mode==="blocked")target.nativeBuffs=["B0BI"];
  if(mode==="air")victim.definition.movementType="fly";
  cast(match,hero,1,victim);
  if(mode==="disjoint")match.disjoint(victim);
  if(mode==="death")match.killNoReward(hero,victim,"net-death");
  replay(match,6);
  assert.equal(isRooted(match,victim),mode==="air");
  if(mode==="air")assert(hasUnitAbility(match,victim,"Bena"));
  if(mode==="blocked")assert.equal(events(match,"spellBlock").length,1);
 }
 report.cases.push("KV3-700-radius-owned-HC49-only-independent-net-flights-reapplication-air-ground-NNI-and-disjoint");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank),base=match.stats(target).armor100,spell=data.abilities.A2KU;
  const event=cast(match,hero,2);
  assert.equal(target.maxHp-target.hp,(100+rank*30)*75);
  assert.equal(match.stats(target).armor100,base-100*(1+rank));
  assert.equal(art(match,hero,spell.effect.model).length,1);assert.equal(art(match,hero,spell.hit.model)[0].target,target.id);
  assert(hasUnitAbility(match,target,spell.levels[rank-1].book));
  replay(match,159);assert.equal(match.stats(target).armor100,base-100*(1+rank));
  replay(match,1);assert.equal(match.stats(target).armor100,base);assert(!hasUnitAbility(match,target,"A23Z"));
  report.ranks.push({slot:2,rank,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(0);hero.skills[2]=1;
  cast(match,hero,0);replay(match,6);freeze(images(match));
  const extra=summon(match,hero,1400,0,{illusion:true}),distant=summon(match,target,1745),outside=summon(match,target,1745),immune=summon(match,target,1600,0,{magicImmune:true});
  outside.x++;
  const excluded=summon(match,target,1450);excluded.definition.id=data.abilities.A2KU.armorExclusions[0];
  const hostileImage=summon(match,target,2600,0,{illusion:true}),stray=summon(match,target,2620);
  cast(match,hero,2);assert.equal(art(match,hero,data.abilities.A2KU.effect.model).length,5);
  const hits=events(match,"nagaSirenTideHit");
  for(const unit of [target,distant,excluded])assert.equal(hits.filter(e=>e.target===unit.id).length,1);
  for(const unit of [extra,outside,immune,hostileImage,stray])assert(!hits.some(e=>e.target===unit.id));
  assert(!hasUnitAbility(match,excluded,"A244"));assert(hasUnitAbility(match,distant,"A244"));replay(match,3);
 }
 report.cases.push("KC3-KA3-all-owned-illusions-DOI-no-duplicate-345-radius-AH1-BJ1-no-armor");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank),song=data.abilities.A07U;
  target.x=hero.x+1275*256;
  const event=cast(match,hero,3);
  assert(!match.isSleeping(target));assert(!abilityAvailable(match,hero,5));assert(!hero.skillState.channel);
  replay(match,1);assert(match.isSleeping(target)&&target.invulnerable);
  assert.equal(match.damage(hero,target,10000,"pure"),0);assert(!match.canAttack(hero,target,true));
  assert(song.buffs.every(id=>hasUnitAbility(match,target,id)));
  assert.equal(art(match,hero,song.effect.model).length,1);assert.equal(art(match,hero,song.sleep.model).length,1);
  assert.equal(kit.audioLoops(match,hero).length,1);
  target.x++;replay(match,1);assert(!match.isSleeping(target)&&!target.invulnerable);assert(!kit.audioLoops(match,hero).length);
  target.x--;replay(match,1);assert(match.isSleeping(target));
  replay(match,6);assert(!abilityAvailable(match,hero,5));replay(match,1);
  assert(abilityAvailable(match,hero,5)&&!abilityAvailable(match,hero,3));
  replay(match,130);assert(match.isSleeping(target));replay(match,1);
  assert(!match.isSleeping(target)&&!target.invulnerable);assert(!hero.skillState.nagaSiren.song);
  assert(abilityAvailable(match,hero,3)&&!abilityAvailable(match,hero,5));
  assert(!kit.audioLoops(match,hero).length);assert(!song.buffs.some(id=>hasUnitAbility(match,target,id)));
  report.ranks.push({slot:3,rank,castFrame:event.frame});
 }
 for(const mode of ["cancel","death","move","spell"]){
  const {match,hero,target}=fixture(3),ally=summon(match,hero,100),immune=summon(match,target,120,100,{magicImmune:true});
  const tower=match.structures.find(unit=>unit.team===1&&unit.role==="tower");
  Object.assign(tower,worldPoint(origin[0]+400,origin[1]),{invulnerable:true,idleAggro:false,hp:tower.maxHp});
  cast(match,hero,3);replay(match,10);
  assert(!match.isSleeping(ally)&&!match.isSleeping(immune));assert(match.isSleeping(tower));
  const cooldown=hero.cooldowns[3];
  if(mode==="cancel")cast(match,hero,5);
  if(mode==="death")match.damage(target,hero,hero.hp*2,"pure");
  if(mode==="move"){
   hero.x-=1100*256;replay(match,1);assert(!match.isSleeping(target));assert(!match.isSleeping(tower)&&tower.invulnerable);
   hero.x+=1100*256;replay(match,1);assert(match.isSleeping(target));
   target.magicImmune=true;replay(match,1);assert(!match.isSleeping(target));cast(match,hero,5);
  }
  if(mode==="spell"){
   hero.skills[2]=1;cast(match,hero,2);assert.equal(hero.skillState.nagaSiren.song.count,25);cast(match,hero,5);
  }
  assert(!match.isSleeping(target)&&!target.invulnerable&&!match.isSleeping(tower)&&tower.invulnerable);
  assert(!kit.audioLoops(match,hero).length);assert.equal(hero.cooldowns[3],cooldown);replay(match,3);
 }
 report.cases.push("K53-auto-count-10-141-cancel-other-spells-moving-C31-structures-and-invulnerability-restoration");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","nagaSiren","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4),ally=match.hero(0),enemy=match.hero(5);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   const dx=unit===hero?0:unit===ally?-220:unit===enemy?210:2500+index*50;
   Object.assign(unit,worldPoint(origin[0]+dx,origin[1]),{points:2,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  for(const slot of [0,3]){send(match,4,"learn",{arg:slot});match.advance();}
  cast(match,hero,0);replay(match,6);const copies=images(match);freeze(copies);
  assert(copies.every(copy=>copy.team===0&&copy.ownerActor===4&&copy.playerColor===hero.playerColor));
  cast(match,hero,3);replay(match,1);
  assert(match.isSleeping(enemy)&&!match.isSleeping(ally));
  assert.equal(events(match,"nagaSirenSleep").at(-1).proxyOwnerActor,5);
 }
 for(const slot of [0,1,2,3]){
  const {match,hero}=fixture(slot);if(slot===3)hero.hp=Math.floor(hero.maxHp/3);
  const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(16);assert(events(match,"cast").some(e=>e.skill===slot));
 }
 assert.equal(report.ranks.length,15);assert(report.maxOperationBytes<=20);
 report.cases.push("ten-seat-owner-and-enemy-actor-AI-ordinary-actions-compact-network");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
