import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/doom/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="doom",actor=2,playerTeams=[0,1,0,1,1];
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,playerTeams,actor,replayFrames:0,maxOperationBytes:0,commands:0,cases:[],failures:[]};
function run(name,fn){
 try{fn();report.cases.push(name);}
 catch(error){report.failures.push({name,stack:error.stack});}
}
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bdoom\s*:\s*doomKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {doomKit}from "./doom.mjs";\n'+source.replace("export const heroKeys=","kits.doom=doomKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {isSilenced}=await import("../shared/silence.mjs");
 const {isRooted}=await import("../shared/status.mjs");
 const {abilityAvailable,abilityCommand,spellCommands}=await import("../shared/ability-commands.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),heroCount:Object.keys(data.heroes).length});
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes[key]=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }
 assert(heroes.includes(key)&&data.heroes[key]?.id==="UC42","UC42 missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/doom.mjs")).doomKit);
 function send(match,type,fields={}){
  const seat=fields.actor??actor;
  const bytes=encodeOperation({actor:seat,type,...fields,frame:match.frame+1,sequence:match.sequences[seat]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  report.commands++;
  match.advance();
 }
 function replay(match,frames){
  assert(Number.isSafeInteger(frames)&&frames>=0);
  const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let n=0;n<frames;n++){
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function cast(match,hero,slot,target){
  const prior=match.eventId;
  send(match,Array.isArray(target)?"groundCast":"cast",Array.isArray(target)?{arg:slot,x:target[0],y:target[1]}:{arg:slot,target:target?.id??0});
  for(let i=0;i<30;i++){
   const event=match.events.find(value=>value.n>prior&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
   if(event){hero.idleAggro=false;hero.target=0;return event;}
   match.advance();
  }
  assert.fail("cast did not reach effect: "+slot);
 }
 function place(unit,x,y=832){
  Object.assign(unit,worldPoint(x,y),{order:{type:"hold"},nextAttack:100000,route:[],cursor:0,target:0,idleAggro:false});
 }
 function refresh(match){match.unitBodies.invalidate();match.vision.update(match,true);}
 function fixture(ranks){
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [seat,name]of ["sven","sniper",key,"lina","zeus"].entries())send(match,"pick",{actor:seat,arg:heroes.indexOf(name)});
  const hero=match.hero(actor),target=match.hero(1),ally=match.hero(0),far=match.hero(3),side=match.hero(4);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [unit,x,y]of [[hero,-960,832],[target,-840,832],[far,-520,1320],[side,-650,460],[ally,-1300,832]]){
   place(unit,x,y);Object.assign(unit,{level:16,points:15,facing:0});
   match.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  refresh(match);
  for(const [slot,count]of ranks.entries())for(let i=0;i<count;i++)send(match,"learn",{arg:slot});
  assert.deepEqual(hero.skills,ranks);
  match.advance(21-match.frame+match.started);
  return {match,hero,ally,target,far,side};
 }
 function until(match,frame){replay(match,frame-match.frame);}
 function ownEvents(match,hero,kind){return match.events.filter(entry=>entry.kind===kind&&entry.source===hero.id);}
 function state(hero){return hero.skillState.doom;}
 const kit=heroKit(key),eat=data.abilities.A10R;
 function cmd(id){
  const row=data.heroes[key].auxiliaryAbilities.find(entry=>entry.abilityId===id);
  assert(row,"missing command for "+id);
  return row.command;
 }
 function neutral(match,type,life=850){
  const data=match.neutrals.camps;
  const entity=match.neutrals.unit(type,[-950,990],"camp",data.camps[0].id,(match.frame-match.started)*50);
  match.neutralEvents([{type:"neutral-spawn",units:[entity]}]);
  const unit=[...match.units.values()].find(value=>value.token===entity.token);
  assert(unit?.team===-1);
  place(unit,-950,990);unit.hp=life;refresh(match);
  return unit;
 }
 function obtain(type,ranks=[1,0,0,0]){
  const fixtureData=fixture(ranks),{match,hero}=fixtureData;
  const victim=neutral(match,type),start=cast(match,hero,0,victim);
  assert.deepEqual(state(hero).granted,eat.grants[type]??[]);
  assert.equal(victim.hp,0);assert(victim.hidden);
  return {...fixtureData,victim,start};
 }
 function acquireScepter(match,hero){
  const item={id:match.nextId++,itemId:"I0AY",charges:0,x:hero.x,y:hero.y};
  match.drops.push(item);send(match,"pickup",{target:item.id});replay(match,2);
  assert(hero.inventory.some(entry=>entry?.id==="I003"));
 }
 function hit(match,hero,target){
  hero.nextAttack=0;send(match,"attack",{target:target.id});
  assert.equal(hero.windup?.type,"attack");until(match,hero.windup.at);
  send(match,"stop");hero.nextAttack=100000;hero.idleAggro=false;hero.target=0;
 }
 run("Lucifer third seat skills, hidden attributes, initial command gates and AI",()=>{
  const {match,hero,target,ally}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert.equal(hero.properName,"Lucifer");assert.equal(match.stats(hero).range,150);
  assert(!match.canCast(hero,0,target)&&!match.canCast(hero,0,ally));
  assert(!match.canCast(hero,cmd("A1OQ"),target));
  for(const item of data.heroes[key].auxiliaryAbilities)assert(!abilityAvailable(match,hero,item.command));
  const check=match.checksum(),op=kit.aiOrder(match,hero,target);
  assert(op);assert.equal(check,match.checksum());
  const action=computerOrder(match,actor);assert.equal(action.type,"cast");assert.equal(action.actor,actor);
  send(match,"cast",action);replay(match,12);assert(ownEvents(match,hero,"cast").length);
 });
 run("15 real neutral blueprints, all original helper combinations, captured ordinary gold and digestive marker",()=>{
  for(const [type,ids]of Object.entries(eat.grants)){
   const {match,hero,victim,start}=obtain(type);
   assert.equal(victim.hp,0);assert(victim.hidden);
   assert(!match.neutrals.state.units.find(record=>record.token===victim.token).alive);
   assert.equal(hero.lastHits,1);
   assert.equal(hero.cooldowns[0],start.frame+1400);
   assert(!abilityAvailable(match,hero,0)&&abilityAvailable(match,hero,cmd("A10S")));
   assert.equal(state(hero).digest.until,start.frame+9);
   assert(heroVisuals(match).some(value=>value.model?.endsWith("devoureffectart.mdx")));
   assert(heroVisuals(match).some(value=>value.type==="SPLK"&&value.target===victim.id));
   for(const id of eat.removeIds){
    assert.equal(hasUnitAbility(match,hero,id),ids.includes(id));
    assert.equal(abilityAvailable(match,hero,cmd(id)),ids.includes(id)&&id!=="A1P7");
   }
   replay(match,8);assert(!ownEvents(match,hero,"doomDevourGold").length);
   const balance=hero.gold;
   replay(match,1);
   assert.equal(hero.gold,balance+25);assert.equal(ownEvents(match,hero,"doomDevourGold").length,1);
   assert(abilityAvailable(match,hero,0)&&!abilityAvailable(match,hero,cmd("A10S")));
   assert(!state(hero).digest&&!hasUnitAbility(match,hero,"A10S"));
  }
 });
 run("Devour level and health boundaries, cancellation, legal replacement and a victim with no abilities",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([rank,0,0,0]),food=neutral(match,"nsth",1001);
   food.mechanical=true;assert(!match.canCast(hero,0,food));food.mechanical=false;
   food.ancient=true;assert(!match.canCast(hero,0,food));food.ancient=false;
   assert(match.canCast(hero,0,food));
   const event=cast(match,hero,0,food);
   assert.equal(hero.cooldowns[0]-event.frame,[1400,1200,1000,800][rank-1]);
   assert.equal(state(hero).digest.until,event.frame+11);
   if(rank===1)match.damage(target,hero,hero.maxHp*3,"pure");
   replay(match,11);
   assert.equal(ownEvents(match,hero,"doomDevourGold").at(-1)?.gold??0,rank===1?0:25*rank);
   assert(!state(hero).digest);
  }
  const {match,hero,target}=obtain("n00S",[4,0,0,0]);
  for(const type of ["ncen","nomg"]){
   match.advance(hero.cooldowns[0]-match.frame);
   place(hero,-960);place(target,-840);
   cast(match,hero,0,neutral(match,type));
   assert.deepEqual(state(hero).granted,type==="ncen"?["A1OX","A1OY"]:["A1OR"]);
  }
  assert(!hasUnitAbility(match,hero,"A1OY")&&!abilityAvailable(match,hero,cmd("A1OX")));
  assert(hasUnitAbility(match,hero,"A1OR"));replay(match,4);
 });
 run("Scorched Earth all four ranks, owner radius, moving center and strict 600 edge",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side,ally}=fixture([0,rank,0,0]);
   place(target,-360);place(far,-360);far.x++;place(side,-560);side.magicImmune=true;refresh(match);
   hero.hp-=90000;
   const before=match.stats(hero),event=cast(match,hero,1),damage=600+600*rank;
   assert.equal(hero.cooldowns[1],event.frame+[1200,1100,1000,900][rank-1]);
   assert.equal(match.stats(hero).speed,Math.round(before.speed*116/100));
   assert.equal(match.stats(hero).hpRegen-before.hpRegen,damage);
   assert.equal(speedModifiers(ally,match.frame).move,0);
   assert(heroVisuals(match).some(value=>value.model?.endsWith("aura_luci.mdx")&&value.target===hero.id));
   replay(match,19);assert.equal(target.hp,target.maxHp);replay(match,1);
   assert.equal(target.maxHp-target.hp,Math.floor(damage*75/100));assert.equal(far.hp,far.maxHp);assert.equal(side.hp,side.maxHp);
   place(hero,-1800);refresh(match);replay(match,20);
   assert(!ownEvents(match,hero,"doomScorchPulse").at(-1).targets.includes(target.id));
   until(match,event.frame+(8+2*rank)*20);
   assert.equal(ownEvents(match,hero,"doomScorchPulse").length,8+2*rank);
   assert(!state(hero).earth);assert.equal(match.stats(hero).speed,before.speed);
  }
 });
 run("LVL Death divisors and 25 exception, direct max-life extra, missile hit and target rejection",()=>{
  for(let rank=1;rank<=4;rank++)for(const level of [7-rank,8-rank,25]){
   const {match,hero,target,ally}=fixture([0,0,rank,0]);target.level=level;
   match.updateVitals(target);target.hp=target.maxHp;
   assert(!match.canCast(hero,2,ally));target.magicImmune=true;assert(!match.canCast(hero,2,target));target.magicImmune=false;
   const event=cast(match,hero,2,target),extra=level===25||level===7-rank;
   assert.equal(hero.cooldowns[2],event.frame+160);
   assert.equal(target.maxHp-target.hp,extra?Math.floor(target.maxHp*15/100):0);
   const bolt=match.effects.find(entry=>entry.ability==="A094");
   assert.equal(bolt.projectile.model,null);assert.equal(bolt.speed,1500);
   const hp=target.hp;until(match,bolt.at);
   assert.equal(hp-target.hp,(75+50*rank)*75);assert.equal(target.stunUntil,match.frame+1);
   assert(heroVisuals(match).some(value=>value.model?.endsWith("markofchaosdone.mdx")));replay(match,2);
  }
 });
 run("Doom spell block, immediate silence and item mute, magic immune admission and 15 one-second damage polls",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,target}=fixture([0,0,0,rank]);target.magicImmune=true;
   const before=match.frame,castEvent=cast(match,hero,3,target);
   assert.equal(castEvent.frame-before,11);assert.equal(hero.cooldowns[3],castEvent.frame+2000);
   assert(isSilenced(match,target)&&hasUnitAbility(match,target,"B0HM"));assert(target.skillState.itemMuteUntil>match.frame);
   assert(heroVisuals(match).some(value=>value.model?.endsWith("doomtarget.mdx")));
   replay(match,19);assert.equal(target.hp,target.maxHp);replay(match,1);
   assert.equal(target.maxHp-target.hp,(5+15*rank)*100);
   until(match,castEvent.frame+299);assert(isSilenced(match,target));
   replay(match,1);
   assert.equal(ownEvents(match,hero,"doomPulse").length,15);
   assert(!isSilenced(match,target)&&!hasUnitAbility(match,target,"B0HM")&&!(target.skillState.itemMuteUntil>match.frame));
  }
  const {match,hero,target}=fixture([0,0,0,1]);target.skillState??={};target.skillState.buffs=["BNss"];
  cast(match,hero,3,target);replay(match,25);
  assert(!isSilenced(match,target));assert(!ownEvents(match,hero,"doomPulse").length);
 });
 run("Scepter Doom counts only 161 strict outside samples, removes positive buffs and keeps counting when caster dies",()=>{
  for(const dead of [false,true]){
   const {match,hero,target}=fixture([0,0,0,1]);acquireScepter(match,hero);
   assert.equal(match.rank(hero,3).nativeAbility,"A0A2");
   target.skillState??={};target.skillState.buffs=["B0C9","B08M"];
   target.skillState.speedBonuses=[{source:target.id,buff:"B0C9",moveBasisPoints:3000,until:match.frame+1000}];
   target.skillState.slows=[{source:hero.id,buff:"B08M",moveBasisPoints:3500,until:match.frame+1000}];
   const event=cast(match,hero,3,target);
   assert(hasUnitAbility(match,target,"BNdo")&&!hasUnitAbility(match,target,"B0C9")&&hasUnitAbility(match,target,"B08M"));
   place(target,-60);replay(match,40);
   assert.equal(state(hero).curses[0].outside,0);
   assert.equal(ownEvents(match,hero,"doomPulse")[0].amount,4000);
   if(dead)match.damage(target,hero,hero.maxHp*4,"pure");else target.x++;
   until(match,event.frame+360);assert.equal(state(hero).curses[0].outside,160);
   replay(match,1);assert(isSilenced(match,target));replay(match,1);
   assert(!isSilenced(match,target)&&!hasUnitAbility(match,target,"BNdo"));
  }
 });
 run("clap, stomp, Mana Burn and Purge obey transferred costs, damage and debuff durations",()=>{
  for(const [type,id]of [["nfpu","A1OS"],["ncnk","A1P0"],["nstl","A1OT"],["nsat","A1OU"]]){
   const {match,hero,target}=obtain(type),slot=cmd(id),rank=match.rank(hero,slot),mana=hero.mana;
   const recipient=["nstl","nsat"].includes(type)?target:null;
   const event=cast(match,hero,slot,recipient);
   assert.equal(hero.cooldowns[abilityCommand(match,hero,slot).cooldownSlot],event.frame+Math.ceil(rank.cooldownMs/50));
   assert.equal(mana-hero.mana,rank.mana*100);
   if(type==="nfpu"){
    assert.equal(target.maxHp-target.hp,11250);assert.deepEqual(slowModifiers(target,match.frame),{movement:[2500],attack:2500});
    assert.equal(speedModifiers(hero,match.frame).attack,1500);replay(match,60);assert.equal(slowModifiers(target,match.frame).attack,0);
   }
   if(type==="ncnk"){assert.equal(target.maxHp-target.hp,1875);assert.equal(target.stunUntil,event.frame+40);replay(match,40);}
   if(type==="nstl"){assert.equal(target.maxMana-target.mana,10000);assert.equal(target.maxHp-target.hp,7500);assert(heroVisuals(match).some(row=>row.type==="MBUR"));}
   if(type==="nsat"){
    assert.deepEqual(slowModifiers(target,match.frame).movement,[8000]);
    replay(match,50);const speed=slowModifiers(target,match.frame).movement[0];assert(speed>0&&speed<8000);
    replay(match,50);assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
   }
  }
 });
 run("Chain Lightning visits up to four unique nearby targets, Shockwave hits a line only once",()=>{
  const {match,hero,target,far,side}=obtain("n0HX");
  place(far,-625);place(side,-460);refresh(match);
  const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1);
  place(creep,-300);creep.hp=creep.maxHp;creep.nextPath=100000;
  cast(match,hero,cmd("A1OQ"),target);
  replay(match,5);
  assert(heroVisuals(match).some(value=>value.type==="CLPB"));
  replay(match,17);
  const arcs=ownEvents(match,hero,"doomArc");
  assert.deepEqual(arcs.map(hit=>hit.target),[target.id,far.id,side.id,creep.id]);
  assert.deepEqual(arcs.map(hit=>hit.raw),[14000,10500,7875,5906]);
  const wave=obtain("nsth");
  place(wave.far,-440);place(wave.side,-540,1040);refresh(wave.match);
  cast(wave.match,wave.hero,cmd("A1OV"),[-500,832]);
  replay(wave.match,2);assert(heroVisuals(wave.match).some(value=>value.model?.endsWith("shockwavemissile.mdx")));
  replay(wave.match,16);
  assert.deepEqual(ownEvents(wave.match,wave.hero,"doomShock").map(hit=>hit.target),[wave.target.id,wave.far.id]);
  assert.equal(wave.match.stats(wave.hero).hpRegen,data.heroes[key].hpRegenHundredths+wave.match.stats(wave.hero).STR*3+400);
 });
 run("healing, Frost Armor, relevant autocasts, auras and acquired attack passives",()=>{
  for(const [type,id]of [["nfsh","A1OZ"],["nomg","A1OR"]]){
   const {match,hero,ally}=obtain(type),slot=cmd(id);
   assert.deepEqual(kit.autocastState(match,hero,slot),{enabled:false});
   ally.hp-=12000;
   const before=ally.hp,armor=match.stats(ally).armor100;
   cast(match,hero,slot,ally);
   if(type==="nfsh"){
    assert.equal(ally.hp-before,1500);assert.equal(match.stats(ally).manaRegen-data.heroes.sven.manaRegenHundredths-match.stats(ally).INT*4,200);
   }else{
    assert.equal(match.stats(ally).armor100-armor,800);assert(hasUnitAbility(match,ally,"BUfa"));
   }
   send(match,"autocastOn",{arg:slot});assert(kit.autocastState(match,hero,slot).enabled);
   send(match,"autocastOff",{arg:slot});replay(match,2);
  }
  {
   const {match,hero,ally}=obtain("nkol");assert.equal(speedModifiers(ally,match.frame).move,1200);
   place(ally,-2100);replay(match,1);assert.equal(speedModifiers(ally,match.frame).move,0);
   assert.equal(speedModifiers(hero,match.frame).move,1200);
  }
  {
   const {match,hero,target,ally}=obtain("n00S");assert(hasUnitAbility(match,ally,"BOac"));
   for(let n=0;n<32&&!ownEvents(match,hero,"critical").length;n++){
    target.hp=target.maxHp;hit(match,hero,target);
   }
   assert.equal(ownEvents(match,hero,"critical").at(-1)?.multiplierBasisPoints,20000);
   assert.equal(ownEvents(match,hero,"criticalStrike").at(-1)?.textTarget,hero.id);
  }
  {
   const {match,hero,target}=obtain("ngns");hit(match,hero,target);assert(hasUnitAbility(match,target,"Bpoi"));
   replay(match,20);assert(ownEvents(match,hero,"doomPoison").length===1);
  }
  {
   const {match,hero,target}=obtain("ngh1");hit(match,hero,target);
   assert.deepEqual(slowModifiers(target,match.frame),{movement:[3000],attack:2000});
   replay(match,40);assert.equal(slowModifiers(target,match.frame).attack,0);
  }
 });
 run("Tornado is commanded separately and ends on interruption, Wildkin aura grants three armor",()=>{
  const {match,hero,ally,target}=obtain("nowe");
  assert(hasUnitAbility(match,ally,"B00D"));
  const event=cast(match,hero,cmd("A1P4"),[-850,832]);
  const storm=[...match.units.values()].find(unit=>unit.key==="ntor"&&unit.hp>0);
  assert(storm?.controllable&&storm.ownerHeroId===hero.id&&storm.ownerActor===actor);
  assert.equal(storm.expires-event.frame,800);assert.equal(match.stats(storm).speed,125);
  assert(hero.skillState.channel);
  assert(kit.audioLoops(match,hero).some(row=>row.key==="doomTornado"&&row.source===storm.id));
  const before=storm.x;send(match,"unitMove",{unit:storm.id,x:-700,y:832});replay(match,20);
  assert(storm.x>before);assert.equal(slowModifiers(target,match.frame).attack,1500);
  assert(target.hp<target.maxHp);send(match,"stop");replay(match,1);
  assert(!hero.skillState.channel&&!storm.hp);assert.equal(slowModifiers(target,match.frame).attack,0);
 });
 run("Ensnare roots without disabling attacks, Raise Dead consumes one original corpse for two controllable skeletons",()=>{
  const {match,hero,target}=obtain("ndtw");
  const net=cmd("A1P6"),raise=cmd("A1P5");
  assert(!match.canCast(hero,raise));
  cast(match,hero,net,target);
  const shot=match.effects.find(entry=>entry.ability==="A1P6");
  assert(shot?.projectile.model.endsWith("ensnaremissile.mdx"));
  until(match,shot.at);
  assert(isRooted(match,target)&&hasUnitAbility(match,target,"Beng"));assert(!target.skillState.roots[0].disableAttack);
  replay(match,35);assert(!isRooted(match,target));
  const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1&&unit.role==="melee");
  place(creep,-730);creep.hp=creep.maxHp;match.damage(hero,creep,creep.hp,"pure");
  assert(match.canCast(hero,raise));
  const event=cast(match,hero,raise);
  const raised=[...match.units.values()].filter(unit=>unit.key==="uske"&&unit.ownerActor===actor);
  assert.equal(raised.length,2);assert(raised.every(unit=>unit.controllable&&unit.expires===event.frame+800));
  assert(!match.corpses.some(row=>row.source===creep.id));
  send(match,"unitAttack",{unit:raised[0].id,target:target.id});replay(match,8);
 });
 run("unowned commands are absent from the live card and cannot be accepted through a stale slot",()=>{
  const {match,hero,target}=fixture([4,0,0,0]);
  const allowed=()=>spellCommands(match,hero).map(entry=>entry.abilityId);
  const forged=id=>match.apply(decodeOperation(encodeOperation({actor,type:"cast",arg:cmd(id),target:target.id,frame:match.frame+1,sequence:match.sequences[actor]+1})));
  assert.equal(hero.cooldowns.length,26);
  assert.deepEqual(allowed(),data.heroes[key].abilities);
  assert(!forged("A1OQ"));
  cast(match,hero,0,neutral(match,"ndtw"));
  assert.deepEqual(allowed().slice(4).sort(),["A10S","A1P5","A1P6"]);
  replay(match,10);
  assert.deepEqual(allowed().slice(4).sort(),["A1P5","A1P6"]);
  match.advance(hero.cooldowns[0]-match.frame);place(hero,-960);place(target,-840);
  cast(match,hero,0,neutral(match,"ngh1"));replay(match,10);
  assert.deepEqual(allowed().slice(4),["A1PA"]);
  assert(!forged("A1P6"));replay(match,3);
 });
 run("Frost Armor reflects melee chills and Purge strips a summoned victim",()=>{
  const frost=obtain("nomg"),melee=neutral(frost.match,"ncnk",30000);
  cast(frost.match,frost.hero,cmd("A1OR"),frost.hero);
  place(melee,-850);melee.nextAttack=0;melee.order={type:"attack",target:frost.hero.id};
  assert(frost.match.attack(melee,frost.hero,frost.match.stats(melee)));
  until(frost.match,melee.windup.at);
  assert.deepEqual(slowModifiers(melee,frost.match.frame),{movement:[3000],attack:2000});
  place(melee,-1720);replay(frost.match,80);assert.deepEqual(slowModifiers(melee,frost.match.frame).movement,[]);
  const {match,hero,target}=obtain("nsat");
  const image=match.spawnSummoned(target,match.blueprint(target),[-860,832],{ability:"image"});
  place(image,-860);image.hp=image.maxHp=100000;
  const armor=match.stats(image).armor100;
  image.skillState??={};image.skillState.buffs=["BUfa"];image.skillState.armorBonuses=[{source:target.id,ability:"A1OR",buff:"BUfa",armorHundredths:800,until:match.frame+100}];
  cast(match,hero,cmd("A1OU"),image);
  assert.equal(match.stats(image).armor100,armor);assert.equal(image.maxHp-image.hp,40000);
 });
 run("an Ensnare already in flight survives source skill replacement",()=>{
  const {match,hero,target}=obtain("ndtw",[4,0,0,0]);
  match.advance(hero.cooldowns[0]-match.frame);place(hero,-960);place(target,-410);refresh(match);
  const food=neutral(match,"nomg");
  cast(match,hero,cmd("A1P6"),target);
  const shot=match.effects.find(row=>row.ability==="A1P6");
  assert(shot&&shot.at===match.frame+8);
  cast(match,hero,0,food);
  assert(!abilityCommand(match,hero,cmd("A1P6")));
  until(match,shot.at);
  assert(isRooted(match,target));assert.equal(target.skillState.roots.at(-1).until,shot.at+35);
  replay(match,35);assert(!isRooted(match,target));
 });
 run("muted inventory orders are rejected until Doom expires and Scorched Earth clears on death",()=>{
  const {match,hero,target}=fixture([0,1,0,1]);
  target.inventory[0]=match.itemRules.newEntry("I05D",0);match.syncInventory(target);target.mana=0;
  const event=cast(match,hero,3,target);
  const use={actor:target.actor,type:"useTarget",arg:0,target:target.id};
  assert(!match.executeCommand(use));
  cast(match,hero,1);
  assert(hasUnitAbility(match,hero,"B04J"));
  match.damage(target,hero,hero.maxHp*3,"pure");
  assert(!state(hero).earth&&!hasUnitAbility(match,hero,"B04J"));
  until(match,event.frame+300);
  assert(!isSilenced(match,target));
  assert(match.executeCommand(use));
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);
