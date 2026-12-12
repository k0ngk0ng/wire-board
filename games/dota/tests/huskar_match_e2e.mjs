import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createRequire,registerHooks} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/huskar/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English H00Q rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\bhuskar:\s*huskarKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {huskarKit}from "./huskar.mjs";\n'+source.replace("export const heroKeys=","kits.huskar=huskarKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint,ticks}=await import("../shared/combat-rules.mjs");
 const {isMagicImmune,hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {autocastState}=await import("../shared/ability-commands.mjs");
 assert(heroes.includes("huskar"),"Huskar must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.huskar=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.huskar=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.huskar;
 assert.equal(blueprint?.id,"H00Q");
 assert.equal(blueprint.model,"units\\orc\\headhunter\\headhunter_v1.mdx");
 assert(blueprint.animationProperties.includes("alternate"));
 assert.deepEqual(blueprint.abilities,["A0QP","A0QN","A0QQ","A0QR"]);
 const [heal,spear,blood,leap]=blueprint.abilities.map(id=>data.abilities[id]);
 const root=fileURLToPath(new URL("../../../",import.meta.url));
 const require=createRequire(new URL("../../../web/package.json",import.meta.url));
 const bundle=await require("esbuild").build({
  stdin:{contents:'export{NativeModels,NativeInstance}from "./games/dota/web/model.mjs";',resolveDir:root},
  bundle:true,platform:"node",format:"esm",write:false,minify:true,legalComments:"none",nodePaths:[root+"web/node_modules"],
 });
 const modelRuntime=new URL("tmp/model.mjs",out);
 await mkdir(new URL("tmp/",out),{recursive:true});
 await writeFile(modelRuntime,bundle.outputFiles[0].contents);
 const {NativeModels,NativeInstance}=await import(modelRuntime);
 const modelBytes=await readFile(isolated?new URL("hero.mdx",out):new URL("assets/"+manifest.assets[blueprint.model].file,base));
 const factory=new NativeModels({bytes:new Map([[blueprint.model,modelBytes.buffer.slice(modelBytes.byteOffset,modelBytes.byteOffset+modelBytes.byteLength)]])});
 const model=factory.load(blueprint.model);
 assert.equal(model.model.sequences[17].name.trim(),"Walk Alternate - 1");
 const anchors=model.model.attachments.map(node=>node.name.toLowerCase().split(/[,\s-]+/).filter(Boolean));
 for(const words of ["chest alternate","hand right alternate","hand left alternate","left weapon alternate","right weapon alternate"]){
  assert(anchors.some(parts=>words.split(" ").every(value=>parts.includes(value))));
 }
 report.modelSha256=sha(modelBytes);
 function send(match,type,fields={},actor=0){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function fixture(skills=[0,0,0,0],team=false){
  const playerTeams=team?[0,1,0,1]:[0,1];
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of (team?["huskar","sniper","lina","sven"]:["huskar","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.players){
   match.clearOrder(unit);
   Object.assign(unit,worldPoint(-960+unit.actor*100,832),{level:25,points:25,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:100000});
   match.updateVitals(unit);
   unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=100000;
  }
  for(const [slot,rank]of skills.entries())for(let n=1;n<=rank;n++){send(match,"learn",{arg:slot});assert.equal(hero.skills[slot],n);}
  match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,target};
 }
 function until(match,ready,limit=70){
  for(let i=0;i<=limit;i++){const value=ready();if(value)return value;match.advance();}
  assert.fail("Expected state transition did not occur by the bounded frame limit");
 }
 function cast(match,slot,target){
  const prior=match.eventId;
  send(match,"cast",{arg:slot,target:target.id});
  return until(match,()=>match.events.find(e=>e.n>prior&&e.kind==="cast"&&e.skill===slot&&e.source===match.hero(0).id));
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.frames++;}
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],true),ally=match.hero(2);
  assert(!match.canCast(hero,0,target));assert(match.canCast(hero,0,hero));assert(match.canCast(hero,0,ally));
  const mana=hero.mana,event=cast(match,0,ally);
  assert.equal(mana-hero.mana,17000);assert.equal(hero.cooldowns[0]-event.frame,ticks((28-3*rank)*1000));
  assert(hasUnitAbility(match,ally,"A0QO"));assert(heroVisuals(match).some(v=>v.model===heal.effect.model&&v.target===ally.id));
  ally.hp=400000;const intelligence=match.stats(ally).INT;
  replay(match,2);assert.equal(ally.hp,400000);replay(match,1);
  const amount=Math.floor((1000+20*rank*intelligence)/8);
  assert.equal(ally.hp,400000+amount);
  ally.hp=400001;ally.level=17;const lower=match.stats(ally).INT;
  replay(match,2);assert.equal(ally.hp-400001,Math.floor(((1000+20*rank*intelligence)%8+1000+5*rank*lower)/8));
  ally.hp=399999;
  replay(match,3);
  assert.equal(match.events.filter(e=>e.kind==="huskarHeal").at(-1).lowLife,true);
  report.ranks.push({heal:rank});
 }
 report.cases.push("four vitality ranks, visible ally and self, 40% inclusive threshold, live primary attribute, exact 125 ms ticks");
 {
  const {match,hero}=fixture([1,0,0,0]);cast(match,0,hero);hero.hp=500000;
  assert(heroVisuals(match).some(v=>v.target===hero.id&&v.attachment==="chest alternate"));
  replay(match,320);
  assert.equal(hero.skillState.huskar.heals[0].evaluations,128);
  assert(hasUnitAbility(match,hero,"A0QO"));replay(match,3);
  assert.equal(hero.skillState.huskar.heals.length,0);assert(!hasUnitAbility(match,hero,"A0QO"));
  report.cases.push("vitality marker and effect release after exactly 128 heals");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);hero.nextAttack=0;
  assert(!match.canCast(hero,1,hero));assert(!autocastState(match,hero,1).enabled);
  const hp=hero.hp,mana=hero.mana,event=cast(match,1,target);
  const shot=match.effects.find(h=>h.kind==="attack"&&h.source===hero.id);
  assert(shot&&event.attackAbility);assert.equal(shot.projectile.speed,1050);assert.equal(shot.projectile.model,spear.projectile.model);
  assert.equal(hero.hp,hp);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],event.frame);
  replay(match,shot.at-match.frame);assert.equal(hero.hp,hp-1500);assert(!hasUnitAbility(match,target,"B081"));
  assert.equal(hero.skillState.huskar.spears.length,1);
  send(match,"hold");hero.idleAggro=false;hero.nextAttack=100000;
  replay(match,19);const first=match.events.filter(e=>e.kind==="huskarBurn");assert.equal(first.length,1);assert.equal(first[0].raw,500*rank);
  assert.equal(first[0].amount,375*rank);
  replay(match,140);assert.equal(hero.skillState.huskar.spears[0].evaluations,8);
  replay(match,20);assert.equal(hero.skillState.huskar.spears.length,0);
  report.ranks.push({spear:rank});
 }
 report.cases.push("four manual Burning Spear ranks, flaming projectile, impact payment and eight timed damage events");
 {
  const {match,hero,target}=fixture([0,1,0,0]);hero.nextAttack=0;hero.hp=1200;
  send(match,"autocastOn",{arg:1});assert(autocastState(match,hero,1).enabled);
  send(match,"attack",{target:target.id});
  const first=until(match,()=>match.effects.find(item=>item.huskarSpear));
  first.miss=true;replay(match,first.at-match.frame);assert.equal(hero.hp,1200);assert(!hero.skillState.huskar.spears.length);
  const second=until(match,()=>match.effects.find(item=>item.huskarSpear));
  target.disjointGeneration++;const charged=match.events.filter(e=>e.kind==="huskarSpearHit").length;
  replay(match,second.at-match.frame);assert.equal(match.events.filter(e=>e.kind==="huskarSpearHit").length,charged);
  const third=until(match,()=>match.effects.find(item=>item.huskarSpear));hero.hp=500;
  replay(match,third.at-match.frame);assert.equal(hero.hp,100);
  const fourth=until(match,()=>match.effects.find(item=>item.huskarSpear));
  replay(match,fourth.at-match.frame);assert.equal(hero.skillState.huskar.spears.length,2);
  send(match,"autocastOff",{arg:1});assert(!autocastState(match,hero,1).enabled);
  send(match,"learn",{arg:1});send(match,"stop");hero.idleAggro=false;
  const burn=until(match,()=>match.events.find(e=>e.kind==="huskarBurn"&&e.rank===2));assert.equal(burn.raw,1000);
  match.damage(hero,target,target.hp+1,"pure");replay(match,20);assert(!hero.skillState.huskar.spears.length);
  report.cases.push("real autoplay orb toggles, miss and disjoint, one HP floor, overlapping stacks, live upgrade, dead target cleanup");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);
  const initial=match.stats(hero).interval;
  replay(match,10);
  assert.equal(hero.skillState.huskar.blood.stacks,1);
  assert(match.stats(hero).interval<initial);
  for(const [life,stacks] of [[870001,1],[870000,1],[869999,2],[400001,8],[400000,8],[399999,8],[1,14]]){
   if((match.frame+1-match.started)%20===0)replay(match,1);
   hero.hp=life;hero.skillState.huskar.blood.nextUs=(match.frame+1)*50000;replay(match,1);
   const bonus=hero.skillState.huskar.blood;
   assert.equal(bonus.stacks,stacks);assert.equal(speedModifiers(hero,match.frame).attack,(12+rank*2)*stacks*100);
   const index=Math.floor((3+rank)*stacks/4);
   assert.equal(bonus.book,index);assert(hasUnitAbility(match,hero,blood.books[index-1].id));
   assert.equal(heroVisuals(match).filter(v=>v.skill===2&&v.sequence!=="death").length,life<400000?2:0);
   const before=hero.hp;hero.hp=hero.maxHp;
   assert.equal(match.damage(target,hero,10000,"magic"),Math.floor(7500*(100-4*index)/100));
   hero.hp=before;
  }
  hero.hp=500000;hero.skillState.buffs??=[];hero.skillState.buffs.push("BNdo");replay(match,10);
  assert.equal(hero.skillState.huskar.blood.stacks,0);assert.equal(speedModifiers(hero,match.frame).attack,0);
  assert.equal(match.damage(target,hero,10000,"magic"),7500);
  report.ranks.push({blood:rank});
 }
 report.cases.push("four Berserk ranks, integer and adjacent boundaries, visible hand effects, attack speed, literal spellbook resistance and Doom");
 for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);
  if(upgraded){
   hero.inventory[0]=match.itemRules.newEntry(leap.scepter.itemIds[0],0);match.syncInventory(hero);match.updateVitals(hero);
  }
  Object.assign(target,worldPoint(-460,832));match.unitBodies.invalidate();match.vision.update(match,true);
  const mana=hero.mana,event=cast(match,3,target);
  assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[3]-event.frame,upgraded?80:240);
  assert(isMagicImmune(match,hero));assert(hero.pathingDisabled);assert.equal(leap.chargeAnimation,"walk alternate - 1");
  const instance={alternate:blueprint.animationProperties.includes("alternate"),source:model,sequenceIndex:10};
  NativeInstance.prototype.sequence.call(instance,new RegExp("\\b"+hero.animationOverride.sequence+"\\b","i"));
  assert.equal(instance.sequenceIndex,17);
  assert.equal(hero.skillState.nativeTimeScaleMilli,3000);
  assert.equal(match.damage(target,hero,10000,"magic"),0);
  const x=hero.x;replay(match,1);assert.equal(hero.x-x,45*256);
  assert(heroVisuals(match).some(v=>v.model===leap.chargeEffects[0].model&&v.target===hero.id));
  hero.hp=800000;target.hp=700000;
  replay(match,7);assert(hero.skillState.huskar.charge);replay(match,1);
  const impact=match.events.find(e=>e.kind==="huskarImpact");assert(impact);
  assert(!isMagicImmune(match,hero));assert(!hero.pathingDisabled);assert.equal(hero.skillState.nativeTimeScaleMilli,1000);
  assert(!hero.animationOverride);
  assert.equal(impact.selfRaw,280000);assert.equal(impact.targetRaw,upgraded?455000:245000);
  assert.equal(impact.selfDamage,210000);assert.equal(impact.targetDamage,upgraded?341250:183750);
  assert.deepEqual(slowModifiers(target,match.frame).movement,[(3+rank)*1000]);
  assert(hasUnitAbility(match,target,"B083"));assert.equal(hero.order.type,"attack");
  const proxy=[...match.units.values()].find(unit=>unit.key==="e00E"&&unit.ability==="A0QU");assert(proxy&&proxy.hidden);
  const untilFrame=impact.frame+(rank+3)*20;replay(match,untilFrame-match.frame);
  assert(!hasUnitAbility(match,target,"B083"));assert.equal(slowModifiers(target,match.frame).movement.length,0);
  report.ranks.push({leap:rank,upgraded});
 }
 report.cases.push("six Life Break ranks, actual charge path, transient immunity, current life damage, upgraded cooldown, proxy slow and restoration");
 for(const cause of ["block","buff","death","teleport","exact"]){
  const {match,hero,target}=fixture([0,0,0,1]);Object.assign(target,worldPoint(-620,832));match.vision.update(match,true);
  if(cause==="block")target.buffs=["B0BI"];
  cast(match,3,target);
  if(cause==="block"){assert(!isMagicImmune(match,hero));assert(!hero.skillState?.huskar?.charge);continue;}
  if(cause==="death")match.damage(target,hero,hero.hp+1,"pure");
  if(cause==="buff")hero.buffs=[leap.interruptBuffs[0]];
  if(cause==="teleport"||cause==="exact")target.x+=1400*256+(cause==="teleport"?1:0);
  replay(match,1);
  assert.equal(isMagicImmune(match,hero),cause==="exact");
  assert.equal(Boolean(hero.skillState.huskar.charge),cause==="exact");
  assert(!match.events.some(event=>event.kind==="huskarImpact"));
 }
 report.cases.push("NNI, BG1, caster death and last target displacement strict 1400 boundary");
 for(const offset of [-1,0,1]){
  const {match,hero,target}=fixture([0,0,0,1]);
  target.x=hero.x+125*256+offset;const event=cast(match,3,target);replay(match,1);
  const impact=match.events.find(e=>e.kind==="huskarImpact");
  assert.equal(impact.sourceAtUs-event.frame*50000,offset<0?15000:30000);
 }
 report.cases.push("125 distance impact uses strict comparison and 15 ms target sampling");
 {
  const {match,hero,target}=fixture([1,1,1,1]);hero.points=0;hero.gold=0;hero.hp=400000;
  const order=computerOrder(match,0);assert.equal(order.type,"cast");assert.equal(order.arg,0);assert.equal(order.target,hero.id);
  send(match,order.type,order);until(match,()=>hasUnitAbility(match,hero,"A0QO"));
  hero.hp=hero.maxHp;target.hp=target.maxHp;
  const leapOrder=computerOrder(match,0);assert.equal(leapOrder.type,"cast");assert.equal(leapOrder.arg,3);assert.equal(leapOrder.target,target.id);
  send(match,leapOrder.type,leapOrder);until(match,()=>match.events.find(e=>e.kind==="huskarImpact"));
  const toggle=computerOrder(match,0);assert.equal(toggle.type,"autocastOn");assert.equal(toggle.arg,1);
  send(match,toggle.type,toggle);assert(autocastState(match,hero,1).enabled);
  report.cases.push("player-legal computer self-heal, leap and Burning Spear toggle");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
