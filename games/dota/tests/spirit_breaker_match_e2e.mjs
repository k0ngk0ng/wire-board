import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";
import {applyStun}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/spirit-breaker/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayFrames:0,cases:[]};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const loaded=next(url,context);
   if(url!==registry)return loaded;
   const source=String(loaded.source);
   if(/\bspiritBreaker\s*:\s*spiritBreakerKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {spiritBreakerKit} from "./spirit-breaker.mjs";\nkits.spiritBreaker=spiritBreakerKit;\nexport const heroKeys=')};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 report.ruleVersion=ruleVersion;
 const raw=await readFile(process.argv[2]&&!process.argv[2].startsWith("--")?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated){
  const prepared=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.spiritBreaker=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);
  data.heroKits.spiritBreaker=prepared;
 }
 assert(heroes.includes("spiritBreaker")&&data.heroes.spiritBreaker,"Spirit Breaker absent from actual registered hero data");
 assert.equal(data.heroes.spiritBreaker.id,"O00J");
 const kit=heroKit("spiritBreaker");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","spiritBreaker","sniper","axe"].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of game.units.values())if(unit.kind!=="hero")unit.hp=0;
  const [ally,hero,target,secondary]=game.players;
  for(const [actor,unit]of game.players.entries()){
   const point=worldPoint(...[[-100,180],[0,0],[distance,0],[2800,0]][actor]);
   Object.assign(unit,point,{level:16,points:16,idleAggro:false,order:{type:"hold"}});
   game.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=1000000;
  }
  game.unitBodies.invalidate();game.vision.update(game,true);
  for(const [slot,rank]of ranks.entries())for(let level=1;level<=rank;level++){
   send(game,1,"learn",{arg:slot});
   assert.equal(hero.skills[slot],level);
  }
  return {game,hero,ally,target,secondary};
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   assert.equal(game.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function until(game,predicate,limit=100){
  for(let n=0;n<limit&&!predicate();n++)game.advance();
  assert(predicate(),"Expected original spell phase missing");
 }
 function cast(game,slot,target){
  const previous=game.eventId;
  send(game,1,"cast",{arg:slot,target:target?.id??0});
  const event=()=>game.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===game.hero(1).id&&value.skill===slot);
  until(game,event);
  return event();
 }
 function speed(game,unit){return speedModifiers(unit,game.frame).move;}
 function records(game,kind){return game.events.filter(event=>event.kind===kind);}
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target}=fixture([rank,0,0,0]);
  const mana=hero.mana;
  const used=cast(game,0,target);
  assert.equal(mana-hero.mana,10000);
  assert(hero.pathingDisabled&&hero.skillState.spiritBreaker.charge);
  assert.equal(kit.presentation(game,hero).opacityByte,100);
  assert.equal(kit.presentation(game,hero).timeScaleMilli,2500);
  assert.equal(kit.abilityPresentation(game,hero,0).icon,data.abilities.A1P8.placeholder.icon);
  const draw=heroVisuals(game);
  assert(draw.some(item=>item.model===data.abilities.A1P8.trail.model));
  const markers=draw.filter(item=>item.model===data.abilities.A1P8.marker.model);
  assert.equal(markers.length,2);assert(markers.every(item=>item.audienceTeams.includes(hero.team)&&!item.audienceTeams.includes(target.team)));
  assert(game.reveals.some(value=>value.ability==="A1P8"&&value.radius===400&&value.x===target.x));
  replay(game,2);
  assert.equal(hero.x,(550+50*rank)*256/10);
  until(game,()=>!hero.skillState.spiritBreaker.charge);
  const end=records(game,"spiritBreakerChargeEnd").at(-1);
  assert.equal(end.reason,"impact");assert(end.frame>used.frame);
  assert.equal(hero.cooldowns[0]-end.frame,240);
  assert.equal(target.stunUntil-end.frame,[24,32,40,48][rank-1]);
  assert(!hero.pathingDisabled&&!game.reveals.some(value=>value.ability==="A1P8"));
  assert.equal(hero.order.type,"attack");assert.equal(hero.order.target,target.id);
  assert(!game.canCast(hero,0,target));
  report.cases.push("Charge-fixed-20ms-source-speed-marker-arrival-attack-and-cooldown-"+rank);
 }
 for(const cause of ["stop","stun","death"]){
  const {game,hero,target}=fixture([1,0,0,0],900);
  cast(game,0,target);game.advance(2);
  if(cause==="stop")send(game,1,"stop");
  if(cause==="stun"){applyStun(game,hero,1500);game.advance();}
  if(cause==="death"){game.damage(target,hero,hero.hp,"pure");game.advance();}
  assert(!hero.skillState.spiritBreaker.charge&&!hero.pathingDisabled);
  assert.equal(kit.presentation(game,hero).opacityByte,255);
  if(cause==="death")assert(hero.cooldowns[0]<=game.frame);
  else assert(hero.cooldowns[0]>game.frame);
  replay(game,8);
  report.cases.push("Charge-cancel-"+cause);
 }
 {
  const {game,hero,target,secondary}=fixture([1,0,0,0]);
  Object.assign(secondary,worldPoint(750,0));game.vision.update(game,true);
  cast(game,0,target);game.advance(2);
  game.damage(hero,target,target.hp,"pure");
  assert.equal(hero.skillState.spiritBreaker.charge.target,secondary.id);
  assert.equal(records(game,"spiritBreakerRetarget").length,1);
  replay(game,3);
  game.damage(hero,secondary,secondary.hp,"pure");
  assert(!hero.skillState.spiritBreaker.charge);
  assert.equal(records(game,"spiritBreakerChargeEnd").at(-1).reason,"no-target");
  report.cases.push("DU5-nearest-visible-retarget-and-terminal-cleanup");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,ally,target}=fixture([0,rank,0,0]);
  const base=[600,1000,1400,1800][rank-1];
  assert.equal(speed(game,hero),base);assert.equal(speed(game,ally),base);assert.equal(speed(game,target),0);
  Object.assign(ally,worldPoint(900,0));game.advance();assert.equal(speed(game,ally),base);
  ally.x++;replay(game,2);assert.equal(speed(game,ally),0);
  Object.assign(ally,worldPoint(150,0));
  const activated=cast(game,1);
  assert.equal(speed(game,hero),base*3/2);assert.equal(speed(game,ally),base*3/2);
  assert.equal(hero.cooldowns[1],activated.frame+320);
  replay(game,119);assert.equal(speed(game,hero),base*3/2);
  replay(game,1);assert.equal(speed(game,hero),base/2);
  replay(game,199);assert.equal(speed(game,hero),base/2);
  replay(game,1);assert.equal(speed(game,hero),base);
  report.cases.push("Empowering-Haste-radius-linger-boost-weak-recovery-"+rank);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([4,0,rank,0],1000);
  Object.assign(secondary,worldPoint(300,0));game.vision.update(game,true);
  cast(game,0,target);replay(game,1);
  const first=records(game,"spiritBreakerBash").find(event=>event.target===secondary.id);
  assert(first&&first.origin==="charge");
  assert.equal(first.rawHundredths,290*(16+6*rank));
  assert.equal(first.amount,Math.floor(first.rawHundredths*75/100));
  assert.equal(speed(game,hero),1500);
  assert.equal(secondary.stunUntil-first.frame,[20,24,28,32][rank-1]);
  const x=secondary.x;
  replay(game,5);assert(secondary.x>x);
  assert.equal(records(game,"spiritBreakerBash").filter(event=>event.target===secondary.id).length,1);
  until(game,()=>!hero.skillState.spiritBreaker.charge);
  assert.equal(records(game,"spiritBreakerBash").filter(event=>event.target===target.id&&event.origin==="charge").length,1);
  send(game,1,"stop");replay(game,65);assert.equal(speed(game,hero),0);
  assert.equal(hero.skillState.spiritBreaker.knockbacks.length,0);
  report.cases.push("Greater-Bash-live-speed-and-once-per-charge-target-"+rank);
 }
 {
  const {game,hero,target}=fixture([0,0,4,0],100);
  send(game,1,"attack",{target:target.id});
  until(game,()=>records(game,"spiritBreakerBash").some(value=>value.origin==="attack"),1800);
  const proc=records(game,"spiritBreakerBash").at(-1);
  assert(proc.roll>=1&&proc.roll<=17);assert.equal(hero.skillState.nativeIntegers[4276],1);
  send(game,1,"stop");replay(game,30);assert.equal(hero.skillState.nativeIntegers[4276],2);
  report.cases.push("Greater-Bash-natural-attack-proc-and-SCI-gate");
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {game,hero,target,secondary}=fixture([0,0,4,rank],500);
  Object.assign(secondary,worldPoint(800,0));game.vision.update(game,true);
  if(scepter){hero.inventory[0]={id:"I016",charges:0,acquiredAtMs:0};game.syncInventory(hero);}
  const spell=game.rank(hero,3);
  assert.equal(spell.castRange,scepter?850:700);
  const at=game.frame;
  const event=cast(game,3,target);
  assert.equal(event.frame-at,25);
  assert.equal(hero.cooldowns[3]-event.frame,scepter?400:[1600,1400,1200][rank-1]);
  assert(hero.skillState.spiritBreaker.strike);
  replay(game,1);assert.equal(records(game,"spiritBreakerNetherStrike").length,0);
  replay(game,1);
  const impact=records(game,"spiritBreakerNetherStrike").at(-1);
  assert.equal(impact.rawHundredths,(50+100*rank)*100);
  assert.equal(impact.amount,(50+100*rank)*75);
  assert.equal(impact.x,580*256);
  const bashes=records(game,"spiritBreakerBash").filter(value=>value.origin==="strike");
  assert.equal(bashes.length,scepter?2:1);
  assert.equal(bashes.some(value=>value.target===secondary.id),scepter);
  replay(game,2);assert(!hero.skillState.spiritBreaker.strike);
  assert.equal(kit.presentation(game,hero).opacityByte,255);
  report.cases.push("Nether-Strike-original-delay-offset-bash-and-bonus-"+(scepter?"upgraded":"normal")+"-"+rank);
 }
 {
  const {game,hero,target}=fixture([0,0,1,1]);
  cast(game,3,target);target.x+=1800*256+1;game.advance();
  assert(!hero.skillState.spiritBreaker.strike);assert.equal(records(game,"spiritBreakerNetherStrike").length,0);
  assert.equal(kit.presentation(game,hero).opacityByte,255);
  report.cases.push("Nether-Strike-target-jump-cancels-without-release");
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],950);
  hero.points=0;hero.gold=0;
  const order=computerOrder(game,1);
  assert.equal(order.type,"cast");assert.equal(order.actor,1);assert.equal(order.arg,0);
  target.invisible=true;
  assert.equal(kit.aiOrder(game,hero,target),null);
  assert(!game.canCast(hero,0,target));assert(!game.canCast(hero,3,target));
  report.cases.push("AI-shared-actor-control-and-hidden-target-rejection");
 }
 for(const slot of [0,3]){
  const {game,hero,target}=fixture([1,0,1,1]);
  target.skillState.buffs=["B0BI"];
  cast(game,slot,target);replay(game,8);
  assert.equal(records(game,"spellBlock").length,1);
  assert(!hero.skillState.spiritBreaker.charge&&!hero.skillState.spiritBreaker.strike);
  assert(!game.reveals.some(value=>value.spiritBreaker));
  report.cases.push("spell-block-at-check-and-effect-with-single-feedback-"+slot);
 }
 {
  const {game,hero,target}=fixture([0,0,1,1]);
  send(game,1,"cast",{arg:3,target:target.id});
  const lease=()=>game.reveals.find(value=>value.source===hero.id&&value.spiritBreaker==="strike");
  assert.equal(lease().x,target.x);
  target.x-=50*256;replay(game,2);
  assert.equal(lease().x,target.x);
  send(game,1,"stop");replay(game,18);
  assert(!lease());
  assert.equal(records(game,"spiritBreakerNetherStrike").length,0);
  report.cases.push("E95-moving-vision-target-during-channel-and-cancellation-expiry");
 }
 {
  const {game,hero,target}=fixture([0,0,0,1]);
  cast(game,3,target);
  target.x-=1800*256;
  replay(game,1);
  assert(hero.skillState.spiritBreaker.strike);
  assert.equal(game.reveals.find(value=>value.spiritBreaker==="strike").x,target.x);
  replay(game,1);
  assert.equal(records(game,"spiritBreakerNetherStrike").length,1);
  report.cases.push("E45-exact-1800-boundary-with-following-vision");
 }
 for(const [distance,contact]of [[100-1/256,false],[100,true],[100+1/256,true]]){
  const {game,hero,target}=fixture([1,0,1,0],distance);
  cast(game,0,target);replay(game,1);
  assert.equal(records(game,"spiritBreakerBash").some(entry=>entry.origin==="charge"),contact);
  assert(!hero.skillState.spiritBreaker.charge);
  report.cases.push("E05-strict-arrival-contact-"+distance*256);
 }
 {
  const {game,hero,target}=fixture([1,1,0,0],1400);
  cast(game,0,target);
  send(game,1,"learn",{arg:1});assert(hero.skillState.spiritBreaker.charge);
  cast(game,1);assert(hero.skillState.spiritBreaker.charge);
  replay(game,2);
  assert(hero.pathingDisabled&&hero.skillState.spiritBreaker.charge);
  send(game,1,"move",{x:-100,y:0});
  assert(!hero.pathingDisabled&&!hero.skillState.spiritBreaker.charge);
  assert.equal(hero.order.type,"move");assert.equal(hero.order.x,-100);
  report.cases.push("DP5-ability-and-learn-continue-then-move-cancels-charge");
 }
 for(const protectedState of ["magicImmune","invulnerable"]){
  const {game,hero,target}=fixture([1,0,2,0],300);
  cast(game,0,target);
  target[protectedState]=true;
  const start=target.x,hp=target.hp;
  replay(game,2);
  const proc=records(game,"spiritBreakerBolt").find(event=>event.ability==="A1WQ");
  const allowed=protectedState==="magicImmune";
  assert.equal(proc.applied,allowed);
  assert.equal(target.x>start,allowed);
  assert.equal(target.stunUntil>game.frame,allowed);
  assert.equal(target.hp,hp);
  until(game,()=>!hero.skillState.spiritBreaker.charge);
  const arrival=records(game,"spiritBreakerBolt").find(event=>event.ability==="A0GS");
  assert.equal(arrival.applied,false);
  assert.equal(target.hp,hp);
  report.cases.push("AHtb-greater-bash-and-charge-control-"+protectedState);
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
