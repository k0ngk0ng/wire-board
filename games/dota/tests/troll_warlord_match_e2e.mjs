import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/troll-warlord/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English N016 rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\btrollWarlord:\s*trollWarlordKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {trollWarlordKit}from "./troll-warlord.mjs";\n'+source.replace("export const heroKeys=","kits.trollWarlord=trollWarlordKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 assert(heroes.includes("trollWarlord"),"Troll Warlord must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.trollWarlord=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.trollWarlord=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.trollWarlord;
 assert.equal(blueprint?.id,"N016");
 const {applyBlind,blindMissBasisPoints}=await import("../shared/blind.mjs");
 const {spellCommands}=await import("../shared/ability-commands.mjs");
 const {abilityCooldownWindow}=await import("../shared/cooldowns.mjs");
 assert.equal(blueprint.model,"units\\creeps\\foresttrolltrapper\\foresttrolltrapper.mdx");
 assert.deepEqual(blueprint.abilities,["A0BE","A21L","A0O0","A1EJ"]);
 const [rage,axes,fervor,trance]=blueprint.abilities.map(id=>data.abilities[id]);
 const ranged=data.abilities.A21M,melee=data.abilities.A21N;
 if(!isolated){
  const kit=data.heroKits.trollWarlord;
  for(const path of kit.resources)assert(manifest.assets[path],path);
  report.packedResources=kit.resources.length;
 }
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
  for(const [actor,key]of (team?["trollWarlord","sniper","lina","sven"]:["trollWarlord","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.players){
   match.clearOrder(unit);
   Object.assign(unit,worldPoint(-960+unit.actor*100,832),{level:25,points:25,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:100000});
   match.updateVitals(unit);
   if(unit!==hero)unit.hp=unit.maxHp=1000000;
   unit.mana=unit.maxMana;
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
  if(slot===5)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(match,"cast",{arg:slot,target:target?.id??0});
  const event=until(match,()=>match.events.find(e=>e.n>prior&&e.kind==="cast"&&e.skill===slot&&e.source===match.hero(0).id));
  match.hero(0).idleAggro=false;
  return event;
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.frames++;}
 }
 function position(match,unit,x,y){
  assert(match.forcePosition(unit,Math.round(x*256),Math.round(y*256)));
 }
 const events=(match,name)=>match.events.filter(e=>e.kind===name);
 const available=(match,hero)=>spellCommands(match,hero).filter(row=>abilityAvailable(match,hero,row.command)&&hero.skills[row.rankSlot]).map(row=>row.command);
 const axeUnits=(match,key)=>[...match.units.values()].filter(unit=>unit.key===key);
 function attack(match,hero,target){
  hero.nextAttack=0;
  send(match,"attack",{target:target.id});
  assert(hero.windup&&hero.windup.type==="attack");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,1,0,0]);
  assert(!match.canCast(hero,1));assert(!match.canCast(hero,7));
  assert.deepEqual(available(match,hero),[0]);replay(match,1);
  assert.deepEqual(available(match,hero),[0,5]);
  assert.equal(hero.skillState.nativeIntegers[4417],1);assert.equal(hero.skillState.nativeIntegers[4416],2);
  const base=match.stats(hero),hp=hero.hp,mana=hero.mana;
  hero.skillState.buffs=["B09Y"];
  const event=cast(match,0);
  assert.equal(hero.cooldowns[0],event.frame);assert.equal(hero.mana,mana);
  const form=match.blueprint(hero),stats=match.stats(hero);
  assert.equal(form.id,rank===4?"N02B":"N017");assert.equal(form.range,128);assert.equal(stats.projectile,0);
  assert.equal(stats.min-base.min,15);assert.equal(stats.max-base.max,15);assert.equal(stats.armor100-base.armor100,300);
  assert.equal(stats.speed,rank===4?330:320);assert(stats.interval<base.interval);
  assert.equal(hero.hp-hp,10000);assert.equal(hero.maxHp-base.hp,10000);
  assert.equal(hero.skillState.nativeAbilityLevels.A09E,rank);assert(hasUnitAbility(match,hero,"A09E"));assert(!hasUnitAbility(match,hero,"B09Y"));
  assert.equal(heroKit(hero.key).abilityPresentation(match,hero,0).icon,rage.rangedIcon);
  replay(match,1);assert.deepEqual(available(match,hero),[0,6,7]);
  assert.equal(hero.skillState.nativeIntegers[4416],1);assert.equal(hero.skillState.nativeIntegers[4417],2);
  assert(!match.canCast(hero,5)&&match.canCast(hero,6));
  assert(!match.canCast(hero,0,target));
  cast(match,0);replay(match,1);
  assert.deepEqual(available(match,hero),[0,5]);assert.equal(match.blueprint(hero).id,"N016");
  assert.equal(hero.hp,hp);assert.equal(hero.maxHp,base.hp);assert.equal(match.stats(hero).min,base.min);
  assert(!hasUnitAbility(match,hero,"A09E"));
  cast(match,0);hero.hp=100;cast(match,0);assert.equal(hero.hp,100);
  report.ranks.push({rage:rank});
 }
 report.cases.push("four Abrf levels, 50 ms mode poll, original buttons, isolated cooldown slots, full stat transition and low-life floor");
 {
  const {match,hero,target}=fixture([1,0,0,0]);
  position(match,target,-580,832);attack(match,hero,target);
  const shot=until(match,()=>match.effects.find(value=>value.kind==="attack"));
  assert.equal(shot.projectile.speed,1200);assert.equal(shot.projectile.model,blueprint.projectile);
  cast(match,0);assert.equal(match.stats(hero).range,128);
  replay(match,shot.at-match.frame);assert(target.hp<target.maxHp);
  assert(!events(match,"bashImpact").length);
  for(let i=2;i<=4;i++)send(match,"learn",{arg:0});
  assert.equal(hero.skillState.nativeAbilityLevels.A09E,4);assert.equal(match.stats(hero).speed,330);
  report.cases.push("captured ranged projectile survives switch to melee and Bash follows live skill level");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);
  cast(match,0);attack(match,hero,target);
  const event=until(match,()=>events(match,"bashImpact")[0],1250);
  assert.equal(event.ability,"A09E");assert.equal(event.rank,rank);
  assert.equal(event.damageTypeId,17);assert.equal(event.attackTypeIndex,0);
  assert.equal(event.amount,(rank+1)*750);assert.equal(target.stunBuff,"BPSE");
  assert.equal(target.stunUntil-event.frame,(rank+1)*8);
  assert.equal(hero.skillState.nativeBashPrd.A09E.counter,1);assert(hasUnitAbility(match,target,"BPSE"));
  send(match,"stop");hero.idleAggro=false;
  replay(match,target.stunUntil-match.frame);
  assert(!hasUnitAbility(match,target,"BPSE"));assert(!target.skillState.nativeBashStunAlias);
  cast(match,0);assert(!hero.skillState.nativeBashPrd.A09E);
  report.ranks.push({bash:rank});
 }
 report.cases.push("four AHbh pseudo-random rolls, separate FORCE event, stun lease and reversion");
 {
  const {match,hero,target}=fixture([1,0,0,0]);cast(match,0);
  assert(applyBlind(match,hero,1000));hero.skillState.nativeBashPrd.A09E.counter=69;
  attack(match,hero,target);replay(match,hero.windup.at-match.frame);
  assert.equal(target.hp,target.maxHp);assert(!target.stunUntil);assert(!events(match,"bashImpact").length);
  assert(events(match,"miss").length);
  report.cases.push("guaranteed Bash roll followed by a genuine blind miss has no stun or damage");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),outside=match.hero(3);
  position(match,target,110,832);position(match,outside,110+1/256,832);
  replay(match,1);assert(match.canCast(hero,5));assert(!match.canCast(hero,6));
  const point=worldPoint(-160,832),mana=hero.mana,start=match.frame,event=cast(match,5,point);
  assert.equal(event.frame-start,6);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[5]-event.frame,(21-rank)*20);
  const axes=axeUnits(match,"e02Z");assert.equal(axes.length,5);
  assert.deepEqual(axes.map(unit=>unit.facing),[-218,-109,0,109,218]);
  assert(axes.every(unit=>!unit.controllable&&match.stats(unit).speed===1500&&match.blueprint(unit).defaultFlyHeightFixed===150*256));
  const proxy=axeUnits(match,"e00E").find(unit=>unit.ability==="A21P");assert(proxy&&proxy.hidden);
  replay(match,1);
  assert.equal(axes[2].x,-915*256);assert.equal(axes[2].y,832*256);
  position(match,hero,-800,932);
  replay(match,11);assert.equal(axes[2].x,-60*256);assert.equal(axes[2].y,832*256);assert.equal(target.hp,target.maxHp);
  replay(match,1);assert.equal(axes[2].x,-15*256);assert(axes.every(unit=>unit.hp===0));
  assert.equal(target.maxHp-target.hp,5625);assert.equal(outside.hp,outside.maxHp);
  assert.equal(events(match,"trollAxeHit").length,1);
  assert.equal(events(match,"trollAxeHit")[0].sourceAtUs-event.frame*50000,630000);
  assert.equal(proxy.team,target.team);assert.equal(proxy.hp,0);
  assert.deepEqual(slowModifiers(target,match.frame).movement,[3000]);assert(hasUnitAbility(match,target,"B0ET"));
  assert(heroVisuals(match).some(e=>e.model===ranged.impact.model&&e.target===target.id));
  const duration=60+15*(rank-1);
  replay(match,duration-1);assert(hasUnitAbility(match,target,"B0ET"));
  replay(match,1);assert(!hasUnitAbility(match,target,"B0ET"));assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  report.ranks.push({ranged:rank});
 }
 report.cases.push("five real ranged axes, four ranks, 21 movement steps, 125 edge, 1500 display speed and original slow duration");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([1,rank,0,0],true);
  cast(match,0);replay(match,1);
  const mana=hero.mana,event=cast(match,6);
  assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[6]-event.frame,240);
  const blades=axeUnits(match,"e02Y");assert.equal(blades.length,2);
  replay(match,1);
  const hit=events(match,"trollAxeHit").find(e=>e.target===target.id);
  assert.equal(hit.raw,(25+rank*50)*100);assert.equal(hit.amount,(25+rank*50)*75);
  assert.equal(hit.sourceAtUs-event.frame*50000,30000);
  assert.equal(blindMissBasisPoints(match,target),6000);assert(hasUnitAbility(match,target,"B00C"));
  assert(heroVisuals(match).some(e=>e.model===melee.debuff.buff.model&&e.target===target.id));
  position(match,hero,-560,972);replay(match,29);
  assert.equal(blades[0].x+blades[1].x,2*hero.x);assert.equal(blades[0].y+blades[1].y,2*hero.y);
  assert(Math.abs(Math.hypot(blades[0].x-hero.x,blades[0].y-hero.y)-350*256)<1);
  assert(match.stats(blades[0]).speed>3900);
  replay(match,30);assert(blades.every(unit=>unit.hp>0&&unit.x===hero.x&&unit.y===hero.y));
  replay(match,1);assert(blades.every(unit=>unit.hp===0));assert(!hero.skillState.trollWarlord.axes.length);
  assert.equal(events(match,"trollAxeHit").filter(e=>e.target===target.id).length,1);
  replay(match,hit.frame+(rank+3)*20-match.frame-1);assert(hasUnitAbility(match,target,"B00C"));
  replay(match,1);assert.equal(blindMissBasisPoints(match,target),0);assert(!hasUnitAbility(match,target,"B00C"));
  report.ranks.push({melee:rank});
 }
 report.cases.push("four whirling ranks, 100 steps and final cleanup, follows caster, one hit per victim and original blind timing");
 for(const cause of ["overlap","casterDeath","victimDeath","magicImmune","marker","ancient","boundary"]){
  const {match,hero,target}=fixture([1,2,0,0],true),ally=match.hero(2);
  if(cause==="magicImmune"||cause==="ancient")target[cause]=true;
  if(cause==="marker")target.nativeAbilities=["A04R"];
  if(cause==="boundary"){position(match,hero,7380,0);position(match,target,7490,0);}
  replay(match,1);const event=cast(match,5,target);
  if(cause==="casterDeath")match.damage(target,hero,hero.hp+1,"pure");
  if(cause==="overlap"){
   cast(match,0);replay(match,1);
   const second=cast(match,6);replay(match,1);
   assert.equal(hero.skillState.trollWarlord.axes.length,2);
   assert.equal(abilityCooldownWindow(hero,5).untilFrame,event.frame+380);
   assert.equal(abilityCooldownWindow(hero,6).untilFrame,second.frame+240);
   assert(hasUnitAbility(match,target,"B00C")&&hasUnitAbility(match,target,"B0ET"));
   cast(match,0);replay(match,1);assert(abilityAvailable(match,hero,5)&&!match.canCast(hero,5));
  }
  if(cause==="victimDeath"){replay(match,2);match.damage(hero,target,target.hp+1,"pure");assert(!hasUnitAbility(match,target,"B0ET"));}
  replay(match,70);
  assert(!hero.skillState.trollWarlord.axes.length);assert.equal(ally.hp,ally.maxHp);
  const hits=events(match,"trollAxeHit").filter(value=>value.target===target.id);
  if(cause==="magicImmune"){assert.equal(target.hp,target.maxHp);assert(!hasUnitAbility(match,target,"B0ET"));continue;}
  if(cause==="boundary")assert(axeUnits(match,"e02Z").every(unit=>unit.x<=data.globalEntry.rect.boundsFixed256[2]-50*256));
  assert.equal(hits.length,cause==="overlap"?2:["marker","ancient"].includes(cause)?0:1);
 }
 report.cases.push("two available modes with independent cooldown, captured groups, deaths, markers, immunity, ancient and map boundary");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0],true),other=match.hero(3);
  const base=match.stats(hero).interval;
  assert(!match.canCast(hero,2));
  for(let n=0;n<=5;n++){
   attack(match,hero,target);
   const stack=Math.min(4,n);
   assert.equal(speedModifiers(hero,match.frame).attack,stack*(10+6*rank)*100);
   assert.equal(hero.skillState.nativeIntegers[4271],1);
   assert.equal(hero.skillState.nativeAbilityLevels.A0NZ,stack?1+stack+4*(rank-1):1);
   assert.equal(hero.skillState.trollWarlord.fervor.target,target.id);
   send(match,"stop");hero.idleAggro=false;replay(match,6);
   assert.equal(hero.skillState.nativeIntegers[4271],1);
  }
  assert(match.stats(hero).interval<base);assert.equal(target.hp,target.maxHp);
  attack(match,hero,other);assert.equal(speedModifiers(hero,match.frame).attack,0);
  assert(match.scriptUnitReferences.some(value=>value.unitId===other.id));assert(!match.scriptUnitReferences.some(value=>value.unitId===target.id));
  send(match,"stop");hero.idleAggro=false;
  attack(match,hero,target);assert.equal(hero.skillState.trollWarlord.fervor.target,other.id);
  send(match,"stop");hero.idleAggro=false;replay(match,5);assert.equal(hero.skillState.nativeIntegers[4271],2);
  report.ranks.push({fervor:rank});
 }
 report.cases.push("four Fervor levels, first swing, 400 ms suppression, interrupted starts, four stack cap and reference release");
 {
  const {match,hero,target}=fixture([1,0,1,1]);
  attack(match,hero,target);send(match,"stop");hero.idleAggro=false;replay(match,6);
  attack(match,hero,target);send(match,"stop");hero.idleAggro=false;
  assert.equal(speedModifiers(hero,match.frame).attack,1600);
  cast(match,0);assert.equal(speedModifiers(hero,match.frame).attack,1600);
  send(match,"learn",{arg:2});cast(match,3);assert.equal(speedModifiers(hero,match.frame).attack,7600);
  replay(match,3);attack(match,hero,target);assert.equal(speedModifiers(hero,match.frame).attack,10400);
  send(match,"stop");hero.idleAggro=false;replay(match,140);assert.equal(speedModifiers(hero,match.frame).attack,4400);
  report.cases.push("form change preserves Fervor, live skill level at next attack and independent Trance expiry");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank],true),ally=match.hero(2);
  position(match,ally,6900,-7100);
  const mana=hero.mana,event=cast(match,3);
  assert.equal(mana-hero.mana,7500);assert.equal(hero.cooldowns[3]-event.frame,600);
  for(const unit of [hero,ally]){
   assert.equal(speedModifiers(unit,match.frame).attack,6000*rank);
   assert(hasUnitAbility(match,unit,"A0XE"));assert(hasUnitAbility(match,unit,"B00B"));
   assert(hasUnitAbility(match,unit,["A0XF","A0XG","A0XH"][rank-1]));
   const hands=heroVisuals(match).filter(e=>e.target===unit.id&&e.model===trance.buff.model);
   assert.deepEqual(hands.map(e=>e.attachment).sort(),["hand left","hand right"]);
  }
  assert(!hasUnitAbility(match,target,"B00B"));
  replay(match,139);assert(hasUnitAbility(match,ally,"B00B"));replay(match,1);
  assert.equal(speedModifiers(ally,match.frame).attack,0);
  assert(!hasUnitAbility(match,hero,"A0XE")&&!hasUnitAbility(match,ally,"B00B"));
  report.ranks.push({trance:rank});
 }
 report.cases.push("three Battle Trance ranks, caster and distant ally, both hands, exact seven second removal");
 for(const cause of ["illusion","marker","ancient","casterDeath","allyDeath","immune","outside"]){
  const {match,hero,target}=fixture([0,0,0,2],true),ally=match.hero(2);
  if(cause==="illusion"||cause==="ancient")ally[cause]=true;
  if(cause==="marker")ally.nativeAbilities=["A04R"];
  if(cause==="outside")position(match,ally,-7300,-7300);
  if(cause==="immune")ally.magicImmune=true;
  const extra=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-960,832]);extra.idleAggro=false;
  cast(match,3);assert(!hasUnitAbility(match,extra,"B00B"));
  assert.equal(hasUnitAbility(match,ally,"B00B"),["casterDeath","allyDeath","immune"].includes(cause));
  if(cause==="allyDeath"||cause==="casterDeath"){
   const victim=cause==="allyDeath"?ally:hero,other=victim===ally?hero:ally;
   match.damage(target,victim,victim.hp+1,"pure");
   assert(!hasUnitAbility(match,victim,"B00B"));assert(hasUnitAbility(match,other,"B00B"));
   replay(match,140);assert(!hasUnitAbility(match,other,"B00B"));
  }
 }
 report.cases.push("CQ1 ally, immunity, illusion, nonhero, origin range, ancient, marker and individual death handling");
 {
  const {match,hero,target}=fixture([1,1,1,1]);hero.points=0;hero.gold=0;
  for(const slot of [3,5,0,6]){
   const action=computerOrder(match,0);assert.equal(action.type,slot===5?"groundCast":"cast");assert.equal(action.arg,slot);
   if(slot===5){assert.equal(action.x,target.x/256);assert.equal(action.y,target.y/256);}
   send(match,action.type,action);until(match,()=>events(match,"cast").some(e=>e.skill===slot));replay(match,1);
  }
  assert.equal(match.blueprint(hero).id,"N017");
  position(match,target,-540,832);const back=computerOrder(match,0);assert.equal(back.type,"cast");assert.equal(back.arg,0);
  send(match,back.type,back);until(match,()=>match.blueprint(hero).id==="N016");
  replay(match,80);assert.equal(hero.skillState.trollWarlord.axes.length,0);
  report.cases.push("legal computer order chain through both Whirling Axes commands and return to ranged stance");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
