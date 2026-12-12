import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/dark-seer/",local);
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
   if(url===registry&&!/\bdarkSeer:\s*darkSeerKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {darkSeerKit}from "./dark-seer.mjs";\n'+source.replace("export const heroKeys=","kits.darkSeer=darkSeerKit;\nexport const heroKeys=");
   }
   return {...result,source};
  }});
 }
 const {heroIllusionDefinition,heroIllusionDamage}=await import("../shared/hero-illusions.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {applyStun}=await import("../shared/status.mjs");
 assert(heroes.includes("darkSeer"),"Dark Seer must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.darkSeer=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.darkSeer={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.darkSeer.id,"H00N");
 const kit=heroKit("darkSeer"),origin=[-880,960];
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
  for(const [actor,key]of ["darkSeer","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(origin[0]+(unit===target?200:0),origin[1]),{points:0,level:16,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp=300000;
  }
  if(enhanced){
   hero.inventory[0]=match.itemRules.newEntry(data.abilities.A0QK.scepter.itemIds[0],0);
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
   if(hero.key==="darkSeer"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function activeReplicas(match){return [...match.units.values()].filter(unit=>unit.hp>0&&unit.ability==="A0QL");}
 function releases(match,skill){return match.events.filter(e=>e.kind==="cast"&&e.skill===skill);}
 function at(match,hero,delta,dy=0){return [Math.round(hero.x/256)+delta,Math.round(hero.y/256)+dy];}
 function position(match,unit,x,y){
  Object.assign(unit,worldPoint(x,y));match.unitBodies.invalidate();match.vision.update(match,true);
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank);
  position(match,target,...at(match,hero,120));
  const start=match.frame,event=cast(match,hero,0,null,origin);
  assert.equal(event.frame-start,1+ticks(400));
  assert(kit.visuals(match,hero).some(v=>v.model===data.abilities.A0QE.effect.model));
  assert.equal(target.hp,target.maxHp);assert.equal(target.x,hero.x+120*256);
  replay(match,1);assert.equal(target.x,hero.x+100*256);
  replay(match,8);assert.equal(target.x,hero.x-60*256);assert.equal(target.hp,target.maxHp);
  replay(match,1);assert.equal(target.x,hero.x-80*256);assert.equal(target.maxHp-target.hp,3000*rank);
  const hit=match.events.find(e=>e.kind==="darkSeerVacuumHit");
  assert.equal(hit.frame,event.frame+10);assert.equal(hit.steps,20);assert.equal(hit.target,target.id);
  assert.equal(hero.skillState.darkSeer.pulls.length,0);
  report.ranks.push({rank,slot:0,castFrame:event.frame});
 }
 for(const dx of [-1,0,1]){
  const {match,hero,target}=fixture(0);
  target.x=hero.x+275*256+dx;
  cast(match,hero,0,null,origin);
  assert.equal(hero.skillState.darkSeer.pulls.length,dx<=0?1:0);
 }
 for(const excluded of ["B02J","BUsp","Bust","Bcyc","Bcy2","A04R","A0S6","ancient"]){
  const {match,hero,target}=fixture(0);
  if(excluded==="ancient")target.ancient=true;else target.nativeBuffs=[excluded];
  cast(match,hero,0,null,origin);
  assert.equal(hero.skillState.darkSeer.pulls.length,0,excluded);
 }
 {
  const {match,hero,target}=fixture(0);
  cast(match,hero,0,null,origin);
  match.killNoReward(hero,target,"vacuum-death");replay(match,10);
  assert.equal(hero.skillState.darkSeer.pulls.length,0);
  assert(!match.events.some(e=>e.kind==="darkSeerVacuumHit"));
 }
 for(const kind of ["stun","blocked","region"]){
  const {match,hero}=fixture(0),mana=hero.mana;
  let [x,y]=origin;
  if(kind==="blocked"){x=-1100;y=832;assert(!match.nav.walkable(x,y));}
  if(kind==="region"){
   const [x1,y1,x2,y2]=data.abilities.A0QE.excludedRegions.find(([a,b,c,d])=>match.nav.walkable(Math.round((a+c)/512),Math.round((b+d)/512)));
   x=Math.round((x1+x2)/512);y=Math.round((y1+y2)/512);position(match,hero,x,y);
  }
  send(match,0,"groundCast",{arg:0,x,y});match.advance();
  if(kind==="stun")applyStun(match,hero,500,"BPSE");
  else assert(match.events.some(e=>e.kind==="interfaceError"&&e.audienceActor===0&&e.text==="Cannot use Vacuum here"));
  match.advance(12);assert.equal(releases(match,0).length,0);assert.equal(hero.mana,mana);assert(hero.cooldowns[0]<=match.frame);
 }
 {
  const {match,hero}=fixture(0),trees=match.destructibles.livingTrees();
  const site=trees.flatMap(tree=>[[128,0],[-128,0],[0,128],[0,-128]].map(([dx,dy])=>({x:Math.round(tree.x/256)+dx,y:Math.round(tree.y/256)+dy,tree}))).find(({x,y})=>match.nav.walkable(x,y)&&!data.abilities.A0QE.excludedRegions.some(([a,b,c,d])=>x*256>=a&&x*256<=c&&y*256>=b&&y*256<=d));
  assert(site);position(match,hero,site.x,site.y);cast(match,hero,0,null,[site.x,site.y]);
  assert(!match.destructibles.alive(site.tree.id));replay(match,2);
 }
 report.cases.push("Z84-ZA4-regions-walkability-sound-trees-radius-CE1-Z54-death-and-twenty-25ms-steps");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank);
  assert(match.canCast(hero,1,target));target.ancient=true;assert(!match.canCast(hero,1,target));target.ancient=false;
  const event=cast(match,hero,1,hero);
  const visual=kit.visuals(match,hero).find(v=>v.model===data.abilities.A0QG.effect.model);
  assert.equal(visual.attachment,"chest");assert.equal(visual.target,hero.id);
  replay(match,1);assert.equal(target.hp,target.maxHp);
  replay(match,1);assert.equal(target.maxHp-target.hp,(1+2*rank)*75);
  target.x=hero.x+275*256+1;const before=target.hp;
  replay(match,2);assert.equal(target.hp,before);
  target.x--;replay(match,2);assert.equal(before-target.hp,(1+2*rank)*75);
  report.ranks.push({rank,slot:1,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(1);
  cast(match,hero,1,target);replay(match,4);assert.equal(target.hp,target.maxHp);
  match.killNoReward(hero,target,"shell-death");
  assert(!kit.visuals(match,hero).some(v=>v.model===data.abilities.A0QG.effect.model));
  replay(match,2);
 }
 {
  const {match,hero}=fixture(1);
  cast(match,hero,1,hero);
  replay(match,400);assert.equal(hero.skillState.darkSeer.shells[0].count,200);
  replay(match,2);assert.equal(hero.skillState.darkSeer.shells.length,0);
 }
 {
  const {match,hero,target}=fixture(1);
  cast(match,hero,1,hero);hero.skills[1]=2;replay(match,2);
  assert.equal(target.maxHp-target.hp,375);
  hero.skills[2]=1;
  const event=cast(match,hero,2,hero);
  assert(match.events.some(e=>e.kind==="darkSeerShellTick"&&e.frame===event.frame&&e.cause==="spell"&&e.rank===2));
  const first=hero.skillState.darkSeer.shells[0].serial;
  hero.cooldowns[1]=0;cast(match,hero,1,hero);
  assert.equal(hero.skillState.darkSeer.shells.length,1);assert.notEqual(hero.skillState.darkSeer.shells[0].serial,first);
  hero.cooldowns[1]=0;cast(match,hero,1,target);assert.equal(hero.skillState.darkSeer.shells.length,2);replay(match,4);
 }
 report.cases.push("Z24-live-rank-radius-self-hostile-host-exclusion-spell-event-recast-death-and-200-ticks");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank),baseSpeed=match.stats(hero).speed;
  assert(!match.canCast(hero,2,target));assert(match.canCast(hero,2,hero));
  hero.skillState??={};hero.skillState.buffs=["Bblo","B062","B065","Bcrs","B016","B05R","B999"];
  const event=cast(match,hero,2,hero);
  assert(hasUnitAbility(match,hero,"B07W"));assert.equal(match.stats(hero).speed,522);
  assert(kit.visuals(match,hero).some(v=>v.target===hero.id&&v.model===data.abilities.A0R7.effect.model));
  const duration=ticks(1500+1500*rank);
  match.advance(duration-2);replay(match,1);assert.equal(match.stats(hero).speed,522);
  replay(match,1);assert.equal(match.stats(hero).speed,baseSpeed);assert.deepEqual(hero.skillState.buffs,["B999"]);
  report.ranks.push({rank,slot:2,castFrame:event.frame});
 }
 {
  const {match,hero}=fixture(2);
  send(match,0,"autocastOn",{arg:2});match.advance();assert(kit.autocastState(match,hero,2).enabled);
  send(match,0,"autocastOff",{arg:2});match.advance();assert(!kit.autocastState(match,hero,2).enabled);
  match.clearOrder(hero);send(match,0,"autocastOn",{arg:2});replay(match,12);
  assert(releases(match,2).length===1);assert.equal(match.stats(hero).speed,522);
  hero.skillState.buffs=[];match.advance();assert.equal(match.stats(hero).speed,300);
 }
 report.cases.push("Ablo-autocast-switch-self-target-deadline-dispel-and-ZC4-buff-list");
 for(const enhanced of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank,enhanced),point=at(match,hero,300);
  const event=cast(match,hero,3,null,point),wall=hero.skillState.darkSeer.walls[0];
  assert.equal(wall.until-event.frame,300*rank);assert.equal(wall.detectors.length,40);
  assert.deepEqual(wall.detectors[0],worldPoint(point[0],point[1]-500));
  assert.deepEqual(wall.detectors.at(-1),worldPoint(point[0],point[1]+475));
  const visual=kit.visuals(match,hero).find(v=>v.model===data.summonedUnits.h00O.model);
  assert.equal(visual.scale,1.3);assert.equal(visual.facingMilliRadians,-785);
  assert(!activeReplicas(match).length);
  position(match,target,point[0]-17,point[1]);target.x--;replay(match,1);assert(!activeReplicas(match).length);
  target.x++;replay(match,1);
  assert.equal(target.maxHp-target.hp,11250);assert.equal(activeReplicas(match).length,1);
  const image=activeReplicas(match)[0],outgoing=(enhanced?[10000,12000,14000]:[7000,8000,9000])[rank-1];
  assert.equal(image.ownerActor,0);assert.equal(image.team,hero.team);assert.equal(image.ownerHeroId,hero.id);
  assert.equal(image.x,target.x);assert.equal(image.y,target.y);assert(image.controllable&&image.illusion);
  assert.equal(image.skillState.nativeOpacityByte,100);assert.equal(match.blueprint(image).model,match.blueprint(target).model);
  assert.equal(match.stats(image).min,Math.floor(match.stats(target).min*outgoing/10000));
  const copied=heroIllusionDefinition(match,target,{outgoingBasisPoints:outgoing});
  assert.equal(copied.attackMin,match.stats(image).min);assert.equal(copied.experience,0);assert.equal(copied.bountyMax,0);
  assert(copied.unitTypes.includes("hero"));assert.notEqual(copied.unitTypes,match.blueprint(target).unitTypes);
  assert.equal(heroIllusionDamage(1000,"magic",30000),2250);
  assert.equal(match.damage(target,image,1000,"pure"),3000);
  assert.equal(match.damage(target,image,1000,"magic"),2250);
  assert(!match.command({actor:1,type:"unitMove",unit:image.id,x:point[0],y:point[1]+200}));
  send(match,0,"unitMove",{unit:image.id,x:point[0],y:point[1]+200});replay(match,2);
  assert(image.y>target.y);
  position(match,target,point[0]-120,point[1]);replay(match,1);
  position(match,target,...point);replay(match,1);
  assert.equal(activeReplicas(match).length,1);assert.equal(activeReplicas(match)[0].id,image.id);
  match.killNoReward(target,image,"first-replica");replay(match,1);assert(!activeReplicas(match).length);
  position(match,target,point[0]+120,point[1]);replay(match,1);position(match,target,...point);replay(match,1);
  assert.equal(activeReplicas(match).length,1);assert.notEqual(activeReplicas(match)[0].id,image.id);
  const last=activeReplicas(match)[0];
  last.nextAttack=wall.until+1;
  replay(match,wall.until-match.frame-1);assert.equal(activeReplicas(match)[0].id,last.id);
  replay(match,1);assert.equal(hero.skillState.darkSeer.walls.length,0);assert(!activeReplicas(match).length);
  assert(!match.units.has(last.id));assert(!kit.visuals(match,hero).some(v=>v.model===data.summonedUnits.h00O.model));
  report.ranks.push({rank,slot:3,enhanced,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(3),point=at(match,hero,256,256);
  cast(match,hero,3,null,point);
  const wall=hero.skillState.darkSeer.walls[0],first=wall.detectors[0],center=worldPoint(...point);
  assert.equal(wall.facingMilliRadians,0);
  assert.equal(first.x-center.x,Math.round(500*256/Math.sqrt(2)));
  assert.equal(first.y-center.y,-Math.round(500*256/Math.sqrt(2)));
  for(const key of ["H00J","N0MM","ugho"]){
   const unit=match.spawnSummoned(target,{...data.creeps.scourge.melee,id:key},point,{controllable:true});
   unit.idleAggro=false;unit.illusion=key!=="ugho";
  }
  replay(match,1);assert(!activeReplicas(match).length);
  position(match,target,...point);
  replay(match,1);assert.equal(activeReplicas(match).length,1);
 }
 for(const sign of [-1,1]){
  const {match,hero,target}=fixture(3),point=at(match,hero,240);
  position(match,target,point[0]+100*sign,point[1]);
  cast(match,hero,3,null,point);
  send(match,1,"move",{x:point[0]-100*sign,y:point[1]});
  replay(match,12);assert.equal(activeReplicas(match).length,1);
 }
 report.cases.push("ZP4-ZF4-ZX4-ZW4-ZK4-40-detectors-radius-expiry-six-image-levels-death-control-reentry");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","darkSeer","sniper","ursa","lina","lion","bane"].entries()){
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
  for(const slot of [2,3]){send(match,4,"learn",{arg:slot});match.advance();}
  cast(match,hero,2,ally);assert.equal(match.stats(ally).speed,522);
  const point=at(match,hero,300);cast(match,hero,3,null,point);
  position(match,ally,...point);replay(match,1);assert(!activeReplicas(match).length);
  position(match,enemy,...point);replay(match,1);
  const replica=activeReplicas(match)[0];assert.equal(replica.ownerActor,4);assert.equal(replica.playerColor,hero.playerColor);assert.equal(replica.team,0);
 }
 report.cases.push("actor-four-team-zero-ally-surge-enemy-only-replica-color-and-ownership");
 for(const slot of [0,1,2,3]){
  const {match,target}=fixture(slot);
  const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(18);assert(releases(match,slot).length);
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
