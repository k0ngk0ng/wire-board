import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/timbersaw/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English E032 rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\btimbersaw:\s*timbersawKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {timbersawKit}from "./timbersaw.mjs";\n'+source.replace("export const heroKeys=","kits.timbersaw=timbersawKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 assert(heroes.includes("timbersaw"),"Timbersaw must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.timbersaw=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.timbersaw=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.timbersaw;
 assert.equal(blueprint?.id,"E032");
 const {canIssueAbilityOrder}=await import("../shared/ability-orders.mjs");
 const {isDisarmed}=await import("../shared/disarm.mjs");
 const {changeNativeAttributes,nativeAttributeAdjustments}=await import("../shared/native-attributes.mjs");
 assert.equal(blueprint.model,"units\\creeps\\irongolem\\irongolem.mdx");
 assert.deepEqual(blueprint.abilities,["A2FK","A2E3","A2E4","A2E5"]);
 const [spin,chain,armor,disk]=blueprint.abilities.map(id=>data.abilities[id]);
 if(!isolated){
  const kit=data.heroKits.timbersaw;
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
 function fixture(skills=[0,0,0,0],team=false,last="sven"){
  const playerTeams=team?[0,1,0,1]:[0,1];
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of (team?["timbersaw","sniper",last==="sven"?"lina":"sven",last]:["timbersaw","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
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
  if(slot===1||slot===3||slot===6)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 function locateHero(match,unit){
  assert(match.transport(unit,unit.x,unit.y));
  match.vision.update(match,true);
 }
 function findUnit(match,kind,team){
  return [...match.units.values()].find(unit=>unit.kind===kind&&unit.team===team);
 }
 const events=(match,name)=>match.events.filter(event=>event.kind===name);
 const units=(match,key)=>[...match.units.values()].filter(value=>value.key===key);
 const visuals=(match,model)=>heroVisuals(match).filter(value=>value.model===model);
 const arm=(hero)=>hero.skillState.timbersaw.armor;
 const active=(hero)=>hero.skillState.timbersaw.blades;
 function removeTrees(match,point,radius=450){match.destructibles.killSquare(point.x,point.y,radius);}
 function plant(match,hero,x,y){
  const tree=data.abilities.A21E.tree;
  return match.destructibles.createTemporary(tree,{source:hero.id,...worldPoint(x,y),facingMilliDegrees:0,variation:tree.variation,scaleBasisPoints:tree.scaleBasisPoints,durationMs:60000});
 }
 function equip(match,hero,scepter=true){
  hero.inventory[0]=scepter?match.itemRules.newEntry("I0R0",0):null;match.syncInventory(hero);
 }
 for(let rank=1;rank<=4;rank++)for(const tree of [false,true]){
  const {match,hero,target}=fixture([rank,0,0,0],true),other=match.hero(3);
  removeTrees(match,hero);
  const wood=plant(match,hero,-660+(tree?0:1/256),1132);
  position(match,target,-635,832);position(match,other,-635+1/256,832);
  const mana=hero.mana,agi=match.stats(target).AGI,before=target.hp;
  const event=cast(match,0);
  assert.equal(mana-hero.mana,(60+rank*10)*100);assert.equal(hero.cooldowns[0]-event.frame,160);
  assert.equal(match.destructibles.alive(wood),!tree);assert.equal(before-target.hp,(rank+1)*50*(tree?100:75));assert.equal(other.hp,other.maxHp);
  const delta=Math.floor(agi*15/100)-1;
  assert.equal(match.stats(target).AGI,agi-delta);
  assert(visuals(match,spin.effect.model).some(v=>v.target===hero.id&&v.attachment==="origin"));
  assert(visuals(match,spin.impact.model).some(v=>v.target===target.id&&v.attachment==="chest"));
  assert(changeNativeAttributes(target,{AGI:3}));
  replay(match,139);assert.equal(match.stats(target).AGI,agi-delta+3);
  replay(match,1);assert.equal(match.stats(target).AGI,agi+3);
  report.ranks.push({spin:rank,tree});
 }
 report.cases.push("eight spins with square tree and circular enemy boundaries, pure versus magic, captured amount and exact restoration");
 for(const attribute of ["INT","STR"]){
  const {match,hero}=fixture([1,0,0,0],true,attribute==="INT"?"lina":"sven"),victim=match.hero(3);
  const definition=match.blueprint(victim);assert.equal(definition.primary,attribute);
  position(match,victim,-750,832);removeTrees(match,hero);
  victim.attributeRank=7;
  const before=match.stats(victim)[attribute],base=before-14,delta=Math.trunc(base*0.15)-1;
  const life=victim.maxHp,mana=victim.maxMana;
  cast(match,0);assert.equal(match.stats(victim)[attribute],before-delta);
  assert.equal(victim.maxHp,life-(attribute==="STR"?delta*1900:0));
  assert.equal(victim.maxMana,mana-(attribute==="INT"?delta*1300:0));
  match.damage(hero,victim,victim.hp+1,"pure");
  assert.equal(victim.hp,0);assert.equal(victim.maxHp,life);assert.equal(victim.maxMana,mana);
  assert.equal(nativeAttributeAdjustments(victim)[attribute],0);replay(match,141);assert.equal(victim.hp,0);
 }
 report.cases.push("base intelligence and strength, attribute bonus exclusion, derived HP and mana, death restore does not revive");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),other=match.hero(3);
  removeTrees(match,hero,1600);
  const wood=plant(match,hero,-370,832);
  position(match,target,-460,1082);position(match,other,-460,1082+1/256);
  const mana=hero.mana,event=cast(match,1,worldPoint(-200,832));
  assert.equal(mana-hero.mana,(50+rank*10)*100);assert.equal(hero.cooldowns[1]-event.frame,80);
  const maximum=12+4*rank;
  replay(match,1);assert(units(match,"u01Q").length>0);
  const latch=until(match,()=>events(match,"timberLatch")[0]);
  assert.equal(latch.step,10);assert.equal(latch.sourceAtUs-event.frame*50000,Math.ceil(5000000/maximum));assert(latch.attached);
  assert.equal(units(match,"u01P").length,1);assert.equal(match.stats(hero).speed,maximum*100);
  replay(match,event.frame+Math.ceil(200/maximum)-match.frame);
  assert.equal(hero.x,-460*256);assert.equal(hero.y,832*256);assert(!match.destructibles.alive(wood));
  assert.equal(target.maxHp-target.hp,(60+rank*40)*100);assert.equal(other.hp,other.maxHp);
  assert.equal(events(match,"timberChainHit").length,1);
  assert(!units(match,"u01Q").length&&!units(match,"u01P").length);
  report.ranks.push({chain:rank});
 }
 report.cases.push("four chain ranks, first tree at square boundary, original segments and exact 250 collateral radius");
 for(const reason of ["miss","interrupt","live","removed","move","marker","nativeTree"]){
  const {match,hero,target}=fixture([0,1,0,0]);
  let wood;
  if(reason==="nativeTree"){
   const tree=match.destructibles.livingTrees().find(e=>Math.abs(e.x)<6000*256&&Math.abs(e.y)<6000*256);
   assert(tree);wood=tree.id;
   position(match,hero,tree.x/256-100,tree.y/256);
  }else{
   removeTrees(match,hero,1200);
   if(reason!=="miss")wood=plant(match,hero,-370,832);
  }
  const start=hero.x;
  if(reason==="marker")target.nativeAbilities=["A1RB"];
  const event=cast(match,1,{x:start+700*256,y:hero.y});
  if(reason==="removed")assert(match.destructibles.killTree(wood));
  if(reason==="move")position(match,hero,-800,1000);
  if(reason==="live")send(match,"learn",{arg:1});
  if(reason==="interrupt"){hero.skillState.nativeIntegers={4293:1};}
  replay(match,event.frame+22-match.frame);
  const latch=events(match,"timberLatch")[0];
  if(reason==="miss"||reason==="removed"){
   assert(!latch.attached&&latch.step===17);assert.equal(hero.x,start);assert.equal(target.hp,target.maxHp);
  }else if(reason==="interrupt"){assert.equal(hero.x,start);assert(match.destructibles.alive(wood));}
  else if(reason==="nativeTree")assert(!match.destructibles.alive(wood));
  else{assert.equal(hero.x,-460*256);assert.equal(hero.y,832*256);}
  if(reason==="live")assert.equal(events(match,"timberChainHit")[0].raw,14000);
  if(reason==="marker")assert.equal(target.hp,target.maxHp);
  assert(!hero.skillState.timbersaw.chains.length);
 }
 report.cases.push("native map tree, deleted destination, early miss, saved cast origin, live level, BG1 and A1RB");
 function incoming(match,hero,target){
  target.nextAttack=0;
  send(match,"attack",{target:hero.id},target.actor);assert(target.windup);
  const frame=match.frame;
  send(match,"stop",{},target.actor);target.idleAggro=false;target.nextAttack=100000;
  return frame;
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]),base=match.stats(hero);
  const cap=rank*4;assert(!match.canCast(hero,2));
  let first=0;
  for(let i=1;i<=cap+2;i++){
   const frame=incoming(match,hero,target);first||=frame;
   const stacks=Math.min(cap,i),book=armor.books[stacks-1];
   assert.equal(hero.skillState.nativeIntegers[728],i);assert.equal(arm(hero).stacks,stacks);
   assert.equal(match.stats(hero).armor100-base.armor100,100*stacks);
   assert.equal(match.stats(hero).hpRegen-base.hpRegen,100*stacks);
   assert(hasUnitAbility(match,hero,book.book));
   assert.equal(visuals(match,armor.effect.model).filter(v=>v.sequence==="stand").length,Math.min(9,stacks));
  }
  assert.equal(hero.hp,hero.maxHp);hero.hp-=20000;
  const before=hero.hp;
  replay(match,20);
  assert.equal(hero.hp-before,base.hpRegen+cap*100);
  replay(match,first+320-match.frame);
  assert.equal(hero.skillState.nativeIntegers[728],cap+1);assert.equal(arm(hero).stacks,cap);
  replay(match,4);assert.equal(arm(hero).stacks,cap-1);
  replay(match,2*cap);assert.equal(arm(hero).stacks,0);assert.equal(match.stats(hero).armor100,base.armor100);
  assert.equal(visuals(match,armor.effect.model).length,0);
  report.ranks.push({armor:rank});
 }
 report.cases.push("independent 16 s armor timers at enemy attack start, 20 books, overflow, health regeneration and cleanup");
 {
  const {match,hero,target}=fixture([0,0,1,0]);match.damage(target,hero,1000,"pure");assert.equal(arm(hero).stacks,0);
  for(let i=0;i<6;i++)incoming(match,hero,target);
  send(match,"learn",{arg:2});assert.equal(arm(hero).stacks,4);
  incoming(match,hero,target);assert.equal(arm(hero).stacks,7);
  match.damage(target,hero,hero.hp+1,"pure");assert.equal(arm(hero).stacks,0);assert.equal(hero.skillState.nativeIntegers[728],0);
  replay(match,321);assert.equal(hero.hp,0);
  report.cases.push("damage alone cannot grant armor, cap recalculated by OH6, death flushes all older timers");
 }
 for(const second of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);
  if(second)equip(match,hero);
  const slot=second?6:3,recall=second?7:5;
  assert.equal(abilityAvailable(match,hero,6),second);assert(!abilityAvailable(match,hero,recall));
  const origin=worldPoint(-780,832),mana=hero.mana;
  const raw=(60+rank*40)*100;target.hp=500000+raw;
  const event=cast(match,slot,origin);assert.equal(mana-hero.mana,5000+rank*5000);
  assert.equal(hero.cooldowns[slot]-event.frame,160);assert(isDisarmed(match,hero)&&hasUnitAbility(match,hero,"Abun"));
  assert(!abilityAvailable(match,hero,slot)&&abilityAvailable(match,hero,recall));
  const [saw]=units(match,"h0DS");assert.equal(saw.x,hero.x);assert.equal(match.stats(saw).speed,900);
  replay(match,1);assert.equal(saw.x,hero.x+36*256);
  assert.equal(target.hp,500000);assert.deepEqual(slowModifiers(target,match.frame).movement,[5000]);assert(hasUnitAbility(match,target,"B0G0"));
  assert(units(match,"e00E").some(e=>e.ownerHeroId===target.id&&e.ability==="A2DV"&&e.skillState.nativeAbilityLevels.A2DV===10));
  replay(match,3);assert.equal(saw.x,origin.x);assert.equal(match.stats(saw).speed,900);
  const parked=events(match,"timberPark")[0];assert.equal(parked.sourceAtUs-event.frame*50000,160000);
  replay(match,7);assert(!hasUnitAbility(match,target,"B0G0"));assert.equal(match.stats(saw).speed,0);
  replay(match,2);const before=hero.mana;replay(match,1);
  const pulse=events(match,"timberPulse")[0];assert.equal(pulse.sourceAtUs-event.frame*50000,660000);
  assert.equal(pulse.raw,(rank+1)*1250);assert.equal(before-hero.mana,[1000,1200,1500][rank-1]);
  if(second)cast(match,recall);else{assert(canIssueAbilityOrder(match,hero,recall));send(match,"abilityOrder",{arg:recall});}
  assert.equal(match.stats(saw).speed,800);assert(!abilityAvailable(match,hero,recall));
  replay(match,6);
  assert(!isDisarmed(match,hero));assert(!hasUnitAbility(match,hero,"Abun"));assert.equal(hero.skillState.nativeIntegers[790],0);
  assert.equal(saw.hp,0);assert(abilityAvailable(match,hero,slot));assert(!match.canCast(hero,slot));
  assert.deepEqual(events(match,"timberTravel").map(e=>e.raw),[raw,raw]);
  report.ranks.push({chakram:rank,second});
 }
 report.cases.push("six launch and return combinations, 20 ms movement, life after hit, slow proxy, integer half-second mana, travel groups and original cooldown");
 {
  const {match,hero,target}=fixture([0,0,0,1]);equip(match,hero,true);
  const point=worldPoint(-780,832);
  const first=cast(match,3,point),second=cast(match,6,point);
  assert.equal(hero.skillState.nativeIntegers[790],2);
  assert.equal(active(hero).length,2);assert.equal(hero.cooldowns[6]-hero.cooldowns[3],second.frame-first.frame);
  send(match,"learn",{arg:3});assert.equal(hero.skillState.nativeAbilityLevels.A2YO,2);
  replay(match,first.frame+33-match.frame);
  const pulses=events(match,"timberPulse");
  assert(pulses.length>=2&&pulses.every(e=>e.skill===3&&e.raw===3750));
  assert(events(match,"timberMana").some(e=>e.skill===6&&e.drain===1200));
  assert(events(match,"timberTravel").some(e=>e.skill===3)&&events(match,"timberTravel").some(e=>e.skill===6));
  send(match,"abilityOrder",{arg:5});replay(match,5);
  assert.equal(active(hero).length,1);assert(isDisarmed(match,hero));assert.equal(hero.skillState.nativeIntegers[790],1);
  replay(match,20);assert(events(match,"timberPulse").some(e=>e.skill===6));
  cast(match,7);replay(match,6);assert(!isDisarmed(match,hero));assert(!active(hero).length);
  assert.equal(target.skillState.nativeIntegers[4348],2);
  report.cases.push("independent simultaneous Chakrams, shared stationary damage exclusion, live upgrade, independent drain and counted return");
 }
 for(const cause of ["short","exact","far","distance","manual","death","locked","movingTree","strict"]){
  const {match,hero,target}=fixture([0,0,0,1]);
  removeTrees(match,hero,1400);
  const tree=cause==="movingTree"?plant(match,hero,-450,1007):null;
  const point=worldPoint(cause==="manual"||cause==="movingTree"?10:cause==="strict"?-902:-780,832);
  const event=cast(match,3,point);
  if(cause==="strict"){
   replay(match,1);assert.equal(events(match,"timberPark")[0].sourceAtUs-event.frame*50000,40000);continue;
  }
  if(cause==="death"){match.damage(target,hero,hero.hp+1,"pure");assert.equal(hero.hp,0);assert(!active(hero).length);continue;}
  if(cause==="manual"){replay(match,5);send(match,"abilityOrder",{arg:5});replay(match,9);assert(!events(match,"timberPark").length);assert(!active(hero).length);continue;}
  if(cause==="movingTree"){replay(match,12);assert(!match.destructibles.alive(tree));continue;}
  if(cause==="locked"){hero.skillState.nativeIntegers[704]=-1;replay(match,1);assert(!active(hero).length&&!isDisarmed(match,hero));continue;}
  replay(match,13);
  if(cause==="short"||cause==="exact")hero.mana=cause==="short"?999:1000;
  if(cause==="far"||cause==="distance")position(match,hero,-2780-(cause==="far"?1/256:0),832);
  replay(match,1);
  assert.equal(events(match,"timberPulse").length,1);
  assert.equal(active(hero)[0].phase,cause==="short"||cause==="far"?"back":"spin");
  if(cause==="exact")assert.equal(hero.mana,0);
  if(cause==="short")assert.equal(hero.mana,999);
 }
 report.cases.push("strict 40 approach, exact mana and 2000 range, moving tree, early recall, death and 704 termination");
 {
  const {match,hero}=fixture([0,0,0,1]);equip(match,hero,true);
  hero.skillState.nativeIntegers={704:1093813557};
  assert(abilityAvailable(match,hero,3)&&!abilityAvailable(match,hero,6));
  hero.skillState.nativeIntegers[704]=1093818703;
  assert(!abilityAvailable(match,hero,3)&&abilityAvailable(match,hero,6));
  report.cases.push("native 704 rawcode lock restores only its own blade");
 }
 {
  const {match,hero,target}=fixture([1,1,1,1]);
  hero.points=0;hero.gold=0;removeTrees(match,hero,1600);plant(match,hero,-430,832);
  for(const slot of [3,0,1]){
   const action=computerOrder(match,0);assert.equal(action.arg,slot);assert.equal(action.type,slot===0?"cast":"groundCast");
   send(match,action.type,action);until(match,()=>events(match,"cast").some(e=>e.skill===slot));
  }
  replay(match,20);assert(events(match,"timberLatch").some(e=>e.attached));
  position(match,target,3500,3500);
  const recall=computerOrder(match,0);assert.equal(recall.type,"abilityOrder");assert.equal(recall.arg,5);
  send(match,recall.type,recall);replay(match,24);assert(!isDisarmed(match,hero));
  report.cases.push("computer uses valid visible enemies and live trees, then recalls a vacant blade");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
