import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {parseArgs}from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/veil-items/",base);
await mkdir(out,{recursive:true});
const {values}=parseArgs({options:{isolated:{type:"boolean"},sha256:{type:"string"}}});
const isolated=Boolean(values.isolated);
const report={passed:false,isolatedData:isolated,nativeRuntimeObserved:false,cases:[],replayFrames:0,maxOperationBytes:0,commands:0};
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {veilItems}=await import("../shared/veil-items.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {etherealAttackBlocked}=await import("../shared/ethereal.mjs");
 const {isDisarmed}=await import("../shared/disarm.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 if(values.sha256)assert.equal(report.combatSha256,values.sha256);
 report.ruleVersion=ruleVersion;
 if(isolated){
  const active=JSON.parse(await readFile(new URL("data.json",out)));
  for(const [id,value] of Object.entries(active))data.itemCatalog[id].active={...value,family:"veil"};
 }else{
  assert.deepEqual(heroes,Object.keys(data.heroes));
  for(const key of ["I09H","I0PB","I0PM","I0JI","I0HN","I0LT"]){
   const active=data.itemCatalog[key].active;
   assert(active?.managesVisuals,key);
   for(const path of active.effects){
    const a=manifest.assets[path];assert(a,path);
    assert.equal(createHash("sha256").update(await readFile(new URL("assets/"+a.file,base))).digest("hex"),a.sha256);
   }
  }
 }
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0]});
 function fixture(ids,source="sniper",gap=300){
  const match=create();
  function send(type,fields={}){
   const actor=fields.actor??0,packet=encodeOperation({type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
   assert(packet.byteLength<=20);report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
   assert(match.apply(decodeOperation(packet)));
   report.commands++;
   match.advance();
  }
  for(const [actor,key] of [source,"lina","lich"].entries())send("pick",{actor,arg:heroes.indexOf(key)});
  const hero=match.hero(0),target=match.hero(1),ally=match.hero(2);
  for(const u of match.units.values())if(u.kind!=="hero")u.hp=0;
  for(const [unit,x] of [[hero,-960],[target,-960+gap],[ally,-1100]]){
   Object.assign(unit,worldPoint(x,832),{level:16,points:15,order:{type:"hold"},idleAggro:false});
   match.updateVitals(unit);
   unit.hp=unit.maxHp=300000;
   unit.mana=unit.maxMana=200000;
  }
  ids.forEach((id,index)=>{hero.inventory[index]=match.itemRules.newEntry(id,0);});
  match.syncInventory(hero);
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  function use(slot=0,recipient=null){
   const before=match.eventId;
   if(recipient)send("useTarget",{arg:slot,target:recipient.id});
   else send("use",{arg:slot});
   const item=match.events.find(event=>event.kind==="item"&&event.n>before&&event.source===hero.id);
   assert(item,"missing item event for "+ids[slot]);
   assert.deepEqual(item.paths,[]);
   return item;
  }
  return {match,hero,target,ally,send,use};
 }
 function replay(match,count){
  const peer=create();
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let i=0;i<count;i++){
   match.advance();peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 const ether=(match,target)=>etherealAttackBlocked(match,target)&&isDisarmed(match,target);
 const events=(match,kind)=>match.events.filter(event=>event.kind===kind);
 const frames=(match,hero,id)=>Math.round(hero.itemCooldowns[data.itemCatalog[id].cooldownGroup]/50)+match.started;
 for(const [key,order] of [["sniper","attack"],["sven","attackMove"]]){
  const {match,hero,target,use,send}=fixture(["I09H"],key,160);
  const mana=hero.mana,speed=match.stats(hero).speed;
  const event=use();
  assert.equal(mana-hero.mana,7500);
  assert.equal(frames(match,hero,"I09H"),event.frame+560);
  assert.equal(match.stats(hero).speed,Math.round(speed*1.2));
  assert(hasUnitAbility(match,hero,"B07T"));
  replay(match,5);
  assert(!match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,undefined);
  replay(match,1);
  assert(match.isInvisible(hero)&&!match.visibleTo(target.team,hero));
  assert.equal(hero.skillState.nativeOpacityByte,127);
  assert(match.unitBodies.standable(hero,target.x,target.y));
  target.trueSightRadius=400;
  assert(match.isInvisible(hero)&&match.visibleTo(target.team,hero));
  replay(match,10);
  assert(!hero.windup&&!hero.target);
  send(order,order==="attack"?{target:target.id}:{x:-510,y:832});
  for(let i=0;i<10&&!hero.windup;i++)match.advance();
  assert(!match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,undefined);
  assert.equal(match.stats(hero).speed,speed);
  assert.equal(hero.windup.type,"attack");
  replay(match,hero.windup.at-match.frame);
  const strike=events(match,"lotharStrike")[0];
  assert.equal(strike.bonus,17500);
  assert.equal(strike.source,hero.id);
  if(key==="sniper"){
   assert(match.effects.some(hit=>hit.kind==="attack"&&hit.source===hero.id&&hit.amount>=17500));
   replay(match,12);
  }
  assert(target.hp<target.maxHp);
  replay(match,match.stats(hero).interval+1);
  assert.equal(events(match,"lotharStrike").length,1);
 }
 for(const reason of ["cancel","spell","expiry","death"]){
  const {match,hero,target,use,send}=fixture(["I09H","I0JI"]);
  const at=use().frame;replay(match,7);
  if(reason==="cancel"){
   send("attack",{target:target.id});send("stop");
   send("attack",{target:target.id});replay(match,35);
   assert(!events(match,"lotharStrike").length);
  }else if(reason==="spell")use(1);
  else if(reason==="death")match.damage(target,hero,hero.maxHp,"pure");
  else{
   match.advance(at+279-match.frame);
   assert(match.isInvisible(hero));replay(match,1);
  }
  assert(!match.isInvisible(hero));
  assert(!hasUnitAbility(match,hero,"B07T"));
 }
 report.cases.push("I09H 300ms fade, 20% speed, true sight, melee and ranged strike, cancellation, cast, death and expiry");
 for(const opacity of [undefined,0,75,255]){
  const {match,hero,target,use}=fixture(["I0JI","I09H"]);
  if(opacity!==undefined)hero.skillState.nativeOpacityByte=opacity;
  const until=use().frame+82;
  assert(!match.isInvisible(hero)&&match.visibleTo(target.team,hero));
  assert.equal(hero.skillState.nativeOpacityByte,opacity??127);
  assert(ether(match,hero));
  const wind=use(1).frame;
  replay(match,6);
  assert(ether(match,hero)&&match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,opacity??127);
  replay(match,until-match.frame);
  assert(!ether(match,hero)&&match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,opacity??127);
  match.advance(wind+279-match.frame);
  replay(match,1);
  assert(!ether(match,hero)&&!match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,opacity);
 }
 {
  const {match,hero,use,send}=fixture(["I0JI","I0PB"]);
  const until=use().frame+82;
  use(1);
  replay(match,30);
  assert(ether(match,hero)&&match.isInvisible(hero));
  send("move",{x:-510,y:832});
  replay(match,2);
  assert(ether(match,hero)&&!match.isInvisible(hero));
  assert.equal(hero.skillState.nativeOpacityByte,127);
  replay(match,until-match.frame);
  assert(!ether(match,hero));
  assert.equal(hero.skillState.nativeOpacityByte,undefined);
 }
 report.cases.push("Aetl opacity, both orderings of wind and ghost expiry, and preservation of 0, 75, 255 overrides");
 for(const item of ["I09H","I0PB","I0PM"]){
  const {match,hero,target,use,send}=fixture([item]);
  const phase=match.frame+910;
  hero.skillState.unitCollisionPhasingUntil=phase;
  hero.idleAggro=true;
  use();
  replay(match,32);
  assert(match.isInvisible(hero));
  for(const command of ["stop","hold"]){
   send(command);replay(match,10);
   assert(!hero.target&&!hero.windup);
   assert(match.isInvisible(hero));
  }
  send("attack",{target:target.id});
  replay(match,2);
  assert(!match.isInvisible(hero));
  assert.equal(hero.skillState.unitCollisionPhasingUntil,phase);
 }
 report.cases.push("Idle hold and stop preserve cover, explicit attack breaks cover, prior long phase survives");
 for(const [item,fade,buff,gate] of [["I0PB",30,"B0G8",4330],["I0PM",6,"B0GM",4337]]){
  const {match,hero,target,use,send}=fixture([item]);
  const at=use().frame;
  const effects=veilItems.visuals(match);
  assert.equal(effects.filter(entry=>entry.audienceActor===0&&entry.model.endsWith("deathanddecaytarget.mdx")).length,3);
  assert.equal(hero.skillState.nativeIntegers[gate],1);
  replay(match,fade-1);
  assert(!match.isInvisible(hero));
  replay(match,1);
  assert(match.isInvisible(hero)&&hasUnitAbility(match,hero,buff));
  assert(!match.visibleTo(1,hero));
  assert.equal(hero.skillState.nativeIntegers[gate],2);
  assert(veilItems.visuals(match).some(entry=>entry.model.endsWith("invisibilitytarget.mdx")));
  match.damage(target,hero,1000,"physical");
  assert(match.isInvisible(hero));
  const before=hero.x;
  send("move",{x:-510,y:832});
  replay(match,2);
  assert.notEqual(hero.x,before);
  assert(!match.isInvisible(hero)&&!hasUnitAbility(match,hero,buff));
  if(item==="I0PM")assert.equal(frames(match,hero,item),at+200);
 }
 {
  const {match,hero,target,use}=fixture(["I0PM"]);
  assert.equal(match.damage(target,hero,10000,"magic"),6375);
  const at=use().frame;
  assert.equal(match.damage(target,hero,10000,"magic"),2550);
  replay(match,20);
  assert.equal(match.damage(target,hero,10000,"magic"),2550);
  match.advance(at+80-match.frame);
  assert(match.isInvisible(hero));
  replay(match,1);
  assert(!match.isInvisible(hero));
  assert.equal(match.damage(target,hero,10000,"magic"),6375);
 }
 report.cases.push("Amulet and Glimmer initial local effects, real Aivs fade, movement exit and 15% versus 66% spell resistance");
 {
  const {match,hero,target,use}=fixture(["I0PM","I0PM"]);
  const damage=()=>match.damage(target,hero,10000,"magic");
  assert.equal(damage(),6375);
  hero.illusion=true;
  assert.equal(damage(),7500);
  hero.illusion=false;
  use();
  assert.equal(damage(),2550);
  hero.isIllusion=true;
  assert.equal(damage(),7500);
  hero.isIllusion=false;
  hero.inventory[0]=hero.inventory[1]=null;match.syncInventory(hero);
  assert.equal(damage(),2550);
  replay(match,81);
  assert.equal(damage(),7500);
 }
 report.cases.push("AIsr duplicate passive, active while removed from inventory, and illusion exclusions");
 for(const [item,fade,buff] of [["I0PB",30,"B0G8"],["I0PM",6,"B0GM"]]){
  for(const cause of ["moving","attacking","dispel","spell","afterSpell"]){
   const {match,hero,target,use,send}=fixture([item,"I0JI"]);
   use();
   replay(match,2);
   if(item==="I0PB")assert(!match.command({actor:0,type:"use",arg:0}));
   if(cause==="moving")send("move",{x:-510,y:832});
   if(cause==="attacking"){send("attack",{target:target.id});send("stop");}
   if(cause==="spell")use(1);
   if(cause==="dispel"||cause==="afterSpell"){
    replay(match,fade-2);
    assert(match.isInvisible(hero));
    if(cause==="dispel")hero.skillState.buffs=hero.skillState.buffs.filter(value=>value!==buff);
    else use(1);
   }
   replay(match,fade+2);
   if(cause==="attacking"||cause==="spell"){
    assert(match.isInvisible(hero)&&hasUnitAbility(match,hero,buff));
    send("move",{x:-510,y:832});replay(match,2);
   }
   assert(!match.isInvisible(hero)&&!hasUnitAbility(match,hero,buff));
   assert(!hero.skillState.veilItems?.wind);
   assert.equal(hero.skillState.nativeOpacityByte,cause==="spell"||cause==="afterSpell"?127:undefined);
   if(item==="I0PB")use();
  }
 }
 report.cases.push("MVO/LTO keep stationary pre-fade timers, movement, post-fade casts and dispels release the activation gate");
 {
  const {match,hero,target,use}=fixture(["I0JI","I0HN","I0LT"]);
  const at=use(1).frame;
  assert(ether(match,hero));
  assert.equal(hero.inventory[1].charges,1);
  assert.equal(frames(match,hero,"I0HN"),at+600);
  assert(!match.canAttack(target,hero,true));
  assert(!match.attack(hero,target,match.stats(hero)));
  assert(!match.command({actor:0,type:"use",arg:0}));
  assert(!match.command({actor:0,type:"useTarget",target:target.id,arg:2}));
  assert.equal(match.damage(target,hero,9000,"physical"),0);
  assert.equal(match.damage(target,hero,10000,"magic"),10500);
  assert.equal(match.damage(target,hero,2500,"pure"),2500);
  replay(match,80);assert(ether(match,hero));
  replay(match,2);assert(!ether(match,hero)&&!hasUnitAbility(match,hero,"Aetl"));
  match.advance(at+600-match.frame);
  use(1);assert(!hero.inventory[1]&&ether(match,hero));
 }
 for(const reason of ["magicImmune","death","marker"]){
  const {match,hero,target,use}=fixture(["I0JI"]);
  use();
  assert(ether(match,hero));
  if(reason==="magicImmune")hero.magicImmune=true;
  else if(reason==="death")match.damage(target,hero,hero.maxHp,"pure");
  else hero.skillState.nativeIntegers={4256:1};
  replay(match,2);
  assert(!ether(match,hero)&&!hasUnitAbility(match,hero,"Aetl"));
  assert.equal(hero.skillState.nativeOpacityByte,undefined);
 }
 {
  const {match,hero}=fixture(["I0JI"]);
  hero.magicImmune=true;
  assert(!match.command({actor:0,type:"use",arg:0}));
  assert(!hero.itemCooldowns.A1AC&&!hasUnitAbility(match,hero,"Aetl"));
 }
 report.cases.push("I0JI/I0HN shared cooldown and finite charges, physical immunity, magic amplification and KEO cleanup");
 for(const key of ["sniper","sven","lion"]){
  const {match,hero,target,use}=fixture(["I0LT"],key);
  const primary=match.stats(hero)[match.blueprint(hero).primary],mana=hero.mana,life=target.hp;
  const at=use(0,target).frame;
  assert.equal(mana-hero.mana,15000);
  assert.equal(frames(match,hero,"I0LT"),at+600);
  assert.equal(target.hp,life);assert(!ether(match,hero));
  const shot=()=>veilItems.visuals(match).find(v=>v.kind==="projectile"&&v.model.endsWith("ancientswrath.mdx"));
  assert(shot());
  hero.inventory[0]=null;match.syncInventory(hero);
  replay(match,1);
  assert.equal(shot().x,hero.x+30*fixed);
  target.x+=60*fixed;
  replay(match,5);
  assert.equal(target.hp,life);
  replay(match,1);
  assert(!shot());
  const hit=events(match,"etherBlast")[0];
  const rawDamage=(75+primary*2)*100;
  assert.equal(hit.raw,rawDamage);
  assert.equal(life-target.hp,Math.floor(Math.round(rawDamage*1.4)*0.75));
  assert(ether(match,target)&&!ether(match,hero));
  assert.equal(target.skillState.nativeOpacityByte,127);
  assert.equal(match.stats(target).speed,100);
  assert(hasUnitAbility(match,target,"A1QC"));
  replay(match,60);assert(ether(match,target));
  replay(match,2);
  assert(!ether(match,target)&&!hasUnitAbility(match,target,"B0CY"));
  assert.equal(target.skillState.nativeOpacityByte,undefined);
 }
 for(const recipient of ["ally","self","block","dead"]){
  const {match,hero,target,ally,use}=fixture(["I0LT"]);
  const victim=recipient==="ally"?ally:recipient==="self"?hero:target;
  if(recipient==="block")target.skillState.buffs=[data.spellProtection.spellBlock.indicators[0]];
  const life=victim.hp;
  use(0,victim);
  if(recipient==="dead")match.killNoReward(null,victim,"interrupted");
  replay(match,8);
  assert(!events(match,"etherBlast").length);
  if(recipient==="block"||recipient==="dead"){
   assert(!ether(match,target));
   assert(!veilItems.visuals(match).some(v=>v.kind==="projectile"));
  }else{
   assert.equal(life,victim.hp);
   assert(ether(match,victim));
   if(recipient==="ally")assert(!ether(match,hero));
   assert(!hasUnitAbility(match,victim,"A1QC"));
   replay(match,78);assert(!ether(match,victim));
  }
 }
 {
  const {match,hero,target}=fixture(["I0LT"]);
  const mana=hero.mana;
  for(const flag of ["magicImmune","invulnerable","invisible"]){
   target[flag]=true;
   assert(!match.command({actor:0,type:"useTarget",target:target.id,arg:0}));
   target[flag]=false;
  }
  assert.equal(mana,hero.mana);
  assert(!hero.itemCooldowns.A1AC);
 }
 report.cases.push("Ethereal Blade captured STR, AGI, INT, homing, NNI, death and three distinct self, allied and enemy branches");
 {
  const {match,hero,target,send}=fixture(["I0LT"],"sniper",850);
  const mana=hero.mana;
  send("useTarget",{arg:0,target:target.id});
  assert.equal(hero.order.type,"useItem");
  assert.equal(mana,hero.mana);
  assert(!hero.itemCooldowns.A1AC);
  for(let i=0;i<60&&!hero.itemCooldowns.A1AC;i++)match.advance();
  assert(hero.itemCooldowns.A1AC);
  assert(veilItems.visuals(match).some(entry=>entry.kind==="projectile"));
  match.killNoReward(null,hero,"interrupted");
  replay(match,20);
  assert.equal(events(match,"etherBlast").length,1);
  assert(ether(match,target));
 }
 report.cases.push("Out-of-range inventory order chases before spending mana and fired Ether Blast survives caster death");
 for(const reason of ["expiry","immunity"]){
  const {match,hero,ally,send,use}=fixture(["I0JI"]);
  ally.inventory[0]=match.itemRules.newEntry("I0LT",0);match.syncInventory(ally);
  const until=use().frame+82;
  replay(match,60);
  send("useTarget",{actor:2,target:hero.id,arg:0});
  replay(match,5);
  assert(ether(match,hero));
  if(reason==="immunity")hero.magicImmune=true;
  else replay(match,until-match.frame-2);
  assert(ether(match,hero));
  replay(match,2);
  assert(!ether(match,hero)&&!hasUnitAbility(match,hero,"Aetl"));
  assert.equal(hero.skillState.nativeOpacityByte,undefined);
 }
 report.cases.push("Two Aetl timers share the marker, first removal wins and KEO immunity cannot be reset by a second K6O");
 {
  const {match,target,use}=fixture(["I0LT"]);
  const victim=match.spawnSummoned(target,data.summonedUnits.n006,[-680,780]);
  victim.idleAggro=false;
  match.vision.update(match,true);
  use(0,victim);
  match.disjoint(victim);
  victim.nativeIntegers={4422:1};
  replay(match,8);
  assert(ether(match,victim)&&hasUnitAbility(match,victim,"B0CY"));
  assert.equal(events(match,"etherBlast").length,1);
  victim.magicImmune=true;
  replay(match,4);assert(ether(match,victim));
  replay(match,60);
  assert(!ether(match,victim)&&!hasUnitAbility(match,victim,"B0CY"));
  assert.equal(victim.skillState.nativeOpacityByte,undefined);
 }
 report.cases.push("Nonhero IJ1 target disjoint and 4422 ignored, K6O independent from magic immunity and K5O cleanup");
 for(const first of ["ghost","banish"]){
  const {match,hero,use,send}=fixture(["I0JI"],"pugna");
  send("learn",{arg:1});
  if(first==="ghost")use();
  send("cast",{arg:1,target:hero.id});
  for(let i=0;i<18&&!hasUnitAbility(match,hero,"B01N");i++)match.advance();
  assert(hasUnitAbility(match,hero,"B01N"));
  if(first==="banish")use();
  replay(match,4);
  assert(ether(match,hero)&&hasUnitAbility(match,hero,"B01N")&&hasUnitAbility(match,hero,"Aetl"));
  replay(match,38);
  assert(ether(match,hero)&&!hasUnitAbility(match,hero,"B01N")&&hasUnitAbility(match,hero,"Aetl"));
  replay(match,44);
  assert(!ether(match,hero)&&!hasUnitAbility(match,hero,"Aetl"));
 }
 report.cases.push("Decrepify and Ghost Form keep independent disarm, expiration and marker ownership in both cast orders");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
