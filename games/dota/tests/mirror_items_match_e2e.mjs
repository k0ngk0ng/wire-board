import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/mirror-items/",local);
const isolated=process.argv.includes("--isolated");
await mkdir(new URL("isolated/",out),{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,frames:0,maxBytes:0,cases:[]};
try{
 if(isolated){
  const events=new URL("../shared/item-events.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==events)return result;
   const source=Buffer.from(result.source).toString();
   if(source.includes("mirrorItems"))return result;
   assert(source.includes("const modules={"));report.privateRegistration=true;
   return {...result,source:'import {mirrorItems}from "./mirror-items.mjs";\n'+source.replace("const modules={","const modules={mirror:mirrorItems,")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isPaused}=await import("../shared/status.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {itemFamily}=await import("../shared/item-events.mjs");
 const {mirrorItems}=await import("../shared/mirror-items.mjs");
 const {itemTarget}=await import("../shared/item-effects.mjs");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 Object.assign(report,{combatSha256:createHash("sha256").update(body).digest("hex"),ruleVersion,heroCount:Object.keys(data.heroes).length});
 if(isolated){
  const profiles=JSON.parse(await readFile(new URL("data.json",out)));
  for(const [key,profile]of Object.entries(profiles))data.itemCatalog[key].active={...profile,family:"mirror"};
 }
 for(const id of ["I09F","I0MU","I0KS"]){
  const item=data.itemCatalog[id];assert.equal(itemFamily(item.active),mirrorItems);
  assert(item.active.managesVisuals);
  if(!isolated)for(const path of item.active.effects){
   const object=manifest.assets[path];assert(object,path);
   assert.equal(createHash("sha256").update(await readFile(new URL("assets/"+object.file,local))).digest("hex"),object.sha256);
  }
 }
 const center=[-880,960],playerTeams=[0,0,0,0,0,1,1,1,1,1];
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams});
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  assert(match.apply(decodeOperation(bytes)));report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);
  return bytes.byteLength;
 }
 function replay(match,count){
  const peer=create();peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(peer.checksum(),match.checksum());report.frames++;}
 }
 function place(unit,delta,dy=0){Object.assign(unit,worldPoint(center[0]+delta,center[1]+dy),{idleAggro:false,order:{type:"hold"},nextAttack:10000});}
 function fixture(key="sven"){
  const match=create();
  const names=["lich","lina","zeus","pugna",key,"shadowDemon","ursa","axe","bane","lion"];
  for(const [actor,name]of names.entries())send(match,actor,"pick",{arg:heroes.indexOf(name)});
  match.advance();const hero=match.hero(4),enemy=match.hero(5),ally=match.hero(0);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of match.players){
   place(unit,unit===hero?0:unit===enemy?200:unit===ally?-160:2300+unit.id*60);
   unit.level=16;unit.points=0;unit.gold=0;match.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,enemy,ally};
 }
 function equip(match,hero,id,slot=0){
  hero.inventory[slot]=id?match.itemRules.newEntry(id,(match.frame-match.started)*50):null;
  match.syncInventory(hero);match.updateVitals(hero);
 }
 function images(match){return [...match.units.values()].filter(unit=>unit.hp>0&&unit.skillState?.mirrorItemImage);}
 function art(match,path){return mirrorItems.visuals(match).filter(entry=>entry.model===path);}
 function events(match,kind){return match.events.filter(event=>event.kind===kind);}
 function controls(match,unit,hero){
  assert(unit.illusion&&unit.controllable&&!unit.inventory);
  assert.equal(unit.ownerActor,hero.actor);assert.equal(unit.team,hero.team);assert.equal(unit.ownerHeroId,hero.id);
  assert.equal(unit.playerColor,hero.playerColor);assert.equal(match.blueprint(unit).experience,0);assert.equal(match.blueprint(unit).bountyMax,0);
  assert(!match.command({actor:5,type:"unitMove",unit:unit.id,x:center[0],y:center[1]}));
 }
 for(const [key,id,other]of [["sven","I09F","I0MU"],["sniper","I0MU","I09F"],["terrorblade","I0MU","I09F"]]){
  const {match,hero,enemy}=fixture(key),initial=match.stats(hero),active=data.itemCatalog[id].active;
  equip(match,hero,other);assert.equal(hero.inventory[0].id,id);
  assert.equal(hero.bag[0],match.itemIds.indexOf(id));assert.equal(hero.inventory[0].acquiredAtMs,0);
  const stats=match.stats(hero);
  assert.equal(stats.AGI,initial.AGI+26);assert.equal(stats.STR,initial.STR+10);assert.equal(stats.INT,initial.INT+10);
  assert.equal(stats.speed,Math.round(initial.speed*1.1));
  equip(match,hero,other,1);assert.equal(match.stats(hero).speed,stats.speed);
  equip(match,hero,null,1);
  const snapshot=match.checksum();match.stats(hero);match.stats(hero);assert.equal(snapshot,match.checksum());
  hero.mana=hero.maxMana;hero.hp=Math.floor(hero.maxHp*0.8);const mana=hero.mana,hp=hero.hp,disjoint=hero.disjointGeneration;
  const length=send(match,4,"use",{arg:0});assert.equal(length,12);replay(match,1);
  const used=events(match,"item").at(-1);
  assert.equal(used.itemId,id);assert.equal(mana-hero.mana,16500);
  assert.equal(hero.itemCooldowns.A0B8,(match.frame-match.started)*50+active.cooldownMs);
  assert(hero.hidden&&hero.invulnerable&&hero.pathingDisabled&&isPaused(match,hero));assert.equal(hero.disjointGeneration,disjoint+1);
  assert.equal(hero.skillState.nativeIntegers[4422],1);assert(!images(match).length);
  assert.equal(art(match,active.caster.model).length,1);
  replay(match,1);assert(hero.hidden);replay(match,1);
  assert(!hero.hidden&&!hero.invulnerable&&!hero.pathingDisabled&&!isPaused(match,hero));
  const copies=images(match);assert.equal(copies.length,2);assert.equal(art(match,active.targetArt.model).length,2);
  for(const copy of copies){
   controls(match,copy,hero);assert.equal(copy.ability,active.abilityId);assert(hasUnitAbility(match,copy,"BOmi"));
   assert.equal(copy.hp,hp);assert.equal(copy.maxHp,hero.maxHp);assert.equal(copy.expires,match.frame+400);
   assert.equal(match.blueprint(copy).model,match.blueprint(hero).model);assert.equal(match.stats(copy).min,Math.floor(stats.min*active.outgoingBasisPoints/10000));
   assert.equal(match.damage(enemy,copy,1000,"pure"),active.incomingBasisPoints/10);
   assert.equal(match.damage(enemy,copy,1000,"magic"),Math.floor(750*active.incomingBasisPoints/10000));
   copy.nextAttack=10000;copy.idleAggro=false;
  }
  send(match,4,"unitMove",{unit:copies[0].id,x:center[0]+380,y:center[1]+170});replay(match,2);
  assert.equal(copies[0].order.type,"move");assert.equal(hero.skillState.nativeIntegers[4422],2);
  assert(!match.command({actor:4,type:"use",arg:0}));
  equip(match,hero,null);assert.equal(match.stats(hero).speed,initial.speed);
  equip(match,hero,other);assert(!match.command({actor:4,type:"use",arg:0}));
  replay(match,copies[0].expires-match.frame-1);assert.equal(images(match).length,2);replay(match,1);
  assert.equal(images(match).length,0);assert.equal(art(match,active.death.model).length,2);
 }
 report.cases.push("VM0-VN0-Terrorblade-AIae-165-mana-35-50-shared-cooldown-100ms-split-200ms-marker-control-expiry-and-damage");
 for(const cause of ["mana","death","ineligible","shield"]){
  const {match,hero,enemy}=fixture();equip(match,hero,"I09F");
  if(cause==="mana")hero.mana=16499;
  if(cause==="shield")hero.skillState.buffs=["B0BI"];
  const before=hero.mana;send(match,4,cause==="ineligible"?"useTarget":"use",{arg:0,target:cause==="ineligible"?enemy.id:0});
  match.advance();
  if(cause==="death"){
   match.killNoReward(enemy,hero,"split-interrupted");replay(match,5);
   assert(!isPaused(match,hero)&&!hero.invulnerable&&!hero.hidden);assert(!images(match).length);
  }else if(cause==="shield"){
   assert.equal(hero.skillState.nativeBooleans[129],true);hero.skillState.buffs=[];
   replay(match,8);assert.equal(hero.skillState.nativeBooleans[129],true);replay(match,1);
   assert.equal(hero.skillState.nativeBooleans[129],false);assert(hasUnitAbility(match,hero,"B0BI"));
  }else{
   assert.equal(hero.mana,before);assert.equal(events(match,"item").length,0);assert(!hero.itemCooldowns.A0B8);
  }
 }
 report.cases.push("Manta-mana-target-failure-interrupted-split-and-410ms-Linkens-restoration");
 {
  const {match,hero}=fixture("trollWarlord");
  equip(match,hero,"I09F");assert.equal(hero.inventory[0].id,"I0MU");
  const acquired=hero.inventory[0].acquiredAtMs;
  send(match,4,"use",{arg:0});replay(match,4);
  const cooldown=hero.itemCooldowns.A0B8;assert.equal(cooldown,50050);
  hero.points=1;send(match,4,"learn",{arg:0});replay(match,1);
  send(match,4,"cast",{arg:0});replay(match,20);
  assert.equal(match.blueprint(hero).weaponType,"normal");assert.equal(hero.inventory[0].id,"I09F");
  assert.equal(hero.bag[0],match.itemIds.indexOf("I09F"));assert.equal(hero.inventory[0].acquiredAtMs,acquired);
  assert.equal(hero.itemCooldowns.A0B8,cooldown);assert(!match.command({actor:4,type:"use",arg:0}));
  assert(images(match).every(copy=>copy.ability==="A1WE"&&match.blueprint(copy).weaponType==="missile"));
 }
 report.cases.push("Troll-native-weapon-change-preserves-Manta-cooldown-inventory-acquisition-and-existing-ranged-images");
 {
  const {match,hero,enemy,ally}=fixture();equip(match,hero,"I0KS");const active=data.itemCatalog.I0KS.active;
  assert.equal(hero.inventory[0].charges,2);
  const targeting=target=>itemTarget(match,hero,active,{actor:4,type:"useTarget",arg:0,target:target.id}).valid;
  assert(!targeting(ally)&&!targeting(hero));assert(targeting(enemy));
  for(const field of ["hidden","invulnerable","ancient"]){enemy[field]=true;assert(!targeting(enemy));delete enemy[field];}
  enemy.nativeBuffs=["Aloc"];assert(!targeting(enemy));enemy.nativeBuffs=[];
  const mana=hero.mana;assert.equal(send(match,4,"useTarget",{arg:0,target:enemy.id}),16);replay(match,1);
  assert.equal(mana-hero.mana,5000);assert.equal(hero.inventory[0].charges,1);assert.equal(hero.itemCooldowns.A1ML,80050);
  const copy=images(match)[0];controls(match,copy,hero);assert.equal(copy.ability,"A1ML");assert(hasUnitAbility(match,copy,"BIil"));
  assert.equal(copy.expires,match.frame+500);assert.equal(match.blueprint(copy).model,match.blueprint(enemy).model);
  assert.equal(match.stats(copy).min,Math.floor(match.stats(enemy).min*4000/10000));assert.equal(match.damage(enemy,copy,1000,"pure"),2000);
  assert(art(match,active.targetArt.model).length);copy.idleAggro=false;copy.nextAttack=10000;
  assert(!match.command({actor:4,type:"useTarget",arg:0,target:enemy.id}));
  replay(match,499);assert(copy.hp>0);replay(match,1);assert(!copy.hp);assert(art(match,active.death.model).length);
  match.advance(1100);send(match,4,"useTarget",{arg:0,target:enemy.id});match.advance();assert.equal(hero.inventory[0],null);
 }
 {
  const {match,hero,enemy}=fixture();equip(match,hero,"I0KS");
  const target=match.spawnSummoned(enemy,data.creeps.scourge.melee,[center[0]+550,center[1]],{controllable:true});
  place(target,550);match.vision.update(match,true);
  send(match,4,"useTarget",{arg:0,target:target.id});match.advance();assert.equal(hero.order.type,"useItem");assert.equal(hero.inventory[0].charges,2);
  replay(match,8);const copy=images(match)[0];assert(copy&&!match.blueprint(copy).unitTypes.includes("hero"));assert.equal(copy.ability,"A1ML");
  assert.equal(match.damage(enemy,copy,1000,"magic"),2000);
  const unrelated=match.spawnSummoned(hero,data.creeps.sentinel.melee,center,{controllable:true});
  assert.equal(match.damage(enemy,unrelated,1000,"pure"),1000);assert.equal(match.damage(enemy,hero,1000,"pure"),1000);
 }
 report.cases.push("Wand-native-enemy-mask-80s-cooldown-two-charges-approach-hero-and-unit-illusions");
 for(const [key,ability,incoming]of [["sven","A2XN",20000],["sniper","A0GR",30000]]){
  const {match,hero,enemy}=fixture(key),before=hero.mana;
  assert(!mirrorItems.illusionRune(match,hero,{id:"I00K"}));
  assert(mirrorItems.illusionRune(match,hero,{id:"I007"}));assert.equal(hero.mana,before);
  const copies=images(match);assert.equal(copies.length,2);assert(!hero.inventory.some(Boolean));
  for(const copy of copies){
   controls(match,copy,hero);assert.equal(copy.ability,ability);assert.equal(copy.expires-match.frame,1500);
   assert.equal(match.stats(copy).min,Math.floor(match.stats(hero).min*3500/10000));
   assert.equal(match.damage(enemy,copy,1000,"pure"),incoming/10);
   assert(!mirrorItems.illusionRune(match,copy,{id:"I007"}));
   copy.idleAggro=false;copy.nextAttack=10000;
  }
  replay(match,4);match.advance(1495);assert.equal(images(match).length,2);replay(match,1);assert.equal(images(match).length,0);
 }
 report.cases.push("GOO-G1O-I007-two-ordered-A2XN-A0GR-75-second-images-and-recursion-prevention");
 report.registeredRunePickup=false;
 if(data.powerups.items.I007.implemented){
  for(const key of ["sven","sniper"]){
   const {match,hero}=fixture(key),drop={id:match.nextId++,itemId:"I007",charges:1,x:hero.x,y:hero.y};
   match.drops.push(drop);
   send(match,hero.actor,"pickup",{target:drop.id});replay(match,4);
   assert(!match.drops.some(value=>value.id===drop.id));assert.equal(images(match).length,2);
   assert(images(match).every(copy=>copy.ability===(key==="sven"?"A2XN":"A0GR")));
  }
  report.registeredRunePickup=true;report.cases.push("actual-pickup-I007-using-powerup-consumption-and-both-attack-classes");
 }
 {
  const {match,hero}=fixture("nagaSiren");hero.skills[0]=1;hero.skills[2]=1;hero.mana=hero.maxMana;
  send(match,4,"cast",{arg:0});match.advance(20);
  const normal=[...match.units.values()].filter(unit=>unit.ability==="A063"&&unit.hp>0);
  assert.equal(normal.length,3);
  equip(match,hero,"I09F");send(match,4,"use",{arg:0});replay(match,3);
  assert.equal(images(match).length,2);assert(normal.every(unit=>unit.hp>0));
  assert(mirrorItems.illusionRune(match,hero,{id:"I007"}));replay(match,1);assert.equal(images(match).length,4);
  send(match,4,"cast",{arg:2});match.advance(14);
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  assert.equal(heroKit("nagaSiren").visuals(match,hero).filter(row=>row.model===data.abilities.A2KU.effect.model).length,8);
 }
 assert(report.maxBytes<=20);report.cases.push("Naga-Siren-natural-images-Manta-rune-and-eight-Rip-Tide-origins");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
