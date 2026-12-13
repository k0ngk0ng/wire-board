import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {broadcastHeroKits}from "../shared/hero-kits/registry.mjs";
import {hasUnitAbility,isLocustUnit}from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/reaction-items/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,isolated,cases:[],nativeRuntimeObserved:false,frames:0,operations:[],maxBytes:0,replays:[],models:{}};
try{
 const {itemFamily}=await import("../shared/item-events.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated)for(const [id,active]of Object.entries(JSON.parse(await readFile(new URL("data.json",out)))))data.itemCatalog[id].active={...active,family:"reaction"};
 report.ruleVersion=ruleVersion;report.roster=heroes.length;report.mapSha256=data.source.mapSha256;
 assert.equal(report.mapSha256,"326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495");
 for(const id of ["I08O","I0BK","I0KY","I0OE","I0N3","I0N6"]){
  const active=data.itemCatalog[id].active;
  assert(itemFamily(active)?.use,id);
  for(const model of active.effects){
   if(report.models[model])continue;
   const asset=manifest.assets[model];
   assert(asset&&data.resources.includes(model),model);
   const content=await readFile(new URL("assets/"+asset.file,base));
   const digest=createHash("sha256").update(content).digest("hex");
   assert.equal(digest,asset.sha256);
   assert.equal(digest,data.source.members[model].sha256);
   report.models[model]=digest;
  }
 }
 let scenario=0;
 function send(match,actor,type,fields={}){
  const wire=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  assert(wire.byteLength<=20);assert(match.apply(decodeOperation(wire)));
  if(type!=="pick"){
   report.operations.push({scenario,actor,type,frame:match.frame+1,bytes:wire.byteLength,hex:Buffer.from(wire).toString("hex")});
   report.maxBytes=Math.max(report.maxBytes,wire.byteLength);
  }
  match.advance();
 }
 function fixture(){
  scenario++;
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
  for(const [actor,key]of ["lina","sven","sniper","axe"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const [ally,hero,enemy,other]=match.players;
  for(const [unit,x]of [[hero,-960],[ally,-1050],[enemy,-850],[other,-700]]){
   Object.assign(unit,worldPoint(x,832),{level:16,points:0,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:10000,gold:10000});
   match.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=100000;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,ally,enemy,other};
 }
 function add(match,hero,id,slot=0,charges=undefined){
  const entry=match.itemRules.newEntry(id,0,true);if(charges!==undefined)entry.charges=charges;
  hero.inventory[slot]=entry;match.syncInventory(hero);
  return hero.inventory[slot];
 }
 function replay(match,count){
  const clone=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  clone.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(match.checksum(),clone.checksum());
  const trace={scenario,begin:match.frame,startHash:match.checksum(),count};
  for(let i=0;i<count;i++){
   match.advance();clone.advance();assert.equal(match.checksum(),clone.checksum(),"frame "+match.frame);report.frames++;
  }
  report.replays.push({...trace,end:match.frame,endHash:match.checksum()});
 }
 function visual(match,model){const before=match.checksum(),result=match.itemVisuals().filter(item=>item.model===model);assert.equal(match.checksum(),before);return result;}
 const active=id=>data.itemCatalog[id].active;
 const units=(match,key)=>[...match.units.values()].filter(unit=>unit.key===key&&unit.hp>0);
 const issue=(match,hero,slot=0)=>send(match,hero.actor,"use",{arg:slot});
 const target=(match,hero,to,slot=0)=>send(match,hero.actor,"useTarget",{arg:slot,target:to.id});
 const point=(match,hero,x,y,slot=0)=>send(match,hero.actor,"usePoint",{arg:slot,x,y});
 {
  const {match,hero,enemy,ally}=fixture();add(match,hero,"I08O");add(match,enemy,"I08O");
  const mana=hero.mana;issue(match,hero);
  const at=match.frame;assert.equal(hero.mana,mana-2500);
  assert.equal(hero.itemCooldowns.A15W,(at-match.started)*50+17000);
  assert.equal(visual(match,active("I08O").art.model)[0]?.attachment,"chest");
  assert(!match.command({actor:1,type:"use",arg:0}));
  issue(match,enemy);const hp=enemy.hp;
  let dealt=0;
  for(const value of [199,200,201,299999,300000]){
   const before=enemy.hp,own=hero.hp;match.damage(enemy,hero,value,"pure");
   assert.equal(own-hero.hp,value);
   const reflected=value>200&&value<300000?value:0;
   assert.equal(before-enemy.hp,reflected);dealt+=reflected;
  }
  assert.equal(hp-enemy.hp,dealt);
  const friend=ally.hp;match.damage(ally,hero,1000,"pure");assert.equal(ally.hp,friend);
  for(const key of ["immune","marker","building"]){
   const source=key==="building"?match.structures.find(unit=>unit.team===enemy.team):enemy;
   if(key==="building"){source.hp=source.maxHp;source.invulnerable=false;}
   if(key==="immune")source.magicImmune=true;
   if(key==="marker")source.nativeAbilities=["A04R"];
   const before=source.hp;match.damage(source,hero,700,"pure");assert.equal(source.hp,before);
   delete source.magicImmune;delete source.nativeAbilities;
  }
  hero.inventory[0]=null;match.syncInventory(hero);replay(match,at+89-match.frame);
  const remained=enemy.hp;match.damage(enemy,hero,1000,"pure");assert.equal(enemy.hp,remained-1000);
  replay(match,1);const after=enemy.hp;match.damage(enemy,hero,1000,"pure");assert.equal(enemy.hp,after);
 }
 report.cases.push("Blade Mail strict hundredths, double active guard, side and marker gates, cost and duration after sale");
 {
  const {match,hero,ally,enemy}=fixture(),before=match.stats(hero);
  const recipe=data.recipes.find(row=>row.result==="I0BK");
  for(const [index,id]of recipe.effectiveComponents.entries())hero.inventory[index]=match.itemRules.newEntry(id,0);
  assert(match.itemRules.combine(hero,0).ok);match.syncInventory(hero);
  assert.equal(hero.inventory[0].id,"I0BK");assert.equal(hero.inventory[0].charges,8);
  const stats=match.stats(hero);
  assert.equal(stats.hp-before.hp,50000);assert.equal(stats.mana-before.mana,40000);assert.equal(stats.hpRegen-before.hpRegen,900);
  assert.equal(stats.manaRegen,before.manaRegen*3);
  hero.mana=1000;replay(match,20);assert.equal(hero.mana,1000+stats.manaRegen+800);
  const slot=hero.inventory[0];hero.inventory[0]=null;match.syncInventory(hero);
  assert.equal(match.stats(hero).hp,before.hp);assert.equal(match.stats(hero).manaRegen,before.manaRegen);
  hero.inventory[0]=slot;match.syncInventory(hero);
  hero.mana=hero.maxMana;const gold=hero.gold;ally.hp=100000;
  point(match,hero,-920,832);const start=match.frame;assert(hero.hp>0);assert.equal(hero.mana,hero.maxMana-10000);
  assert.equal(hero.itemCooldowns.A2TK,(start-match.started)*50+300000);
  replay(match,1);assert.equal(hero.hp,0);assert.equal(hero.deaths,1);assert.equal(hero.denies,0);
  assert.equal(hero.inventory[0].charges,8);assert.equal(gold-hero.gold,16*30-25*8);
  assert.equal(hero.respawn,match.frame+20*Math.max(0,data.rules.heroRespawn.secondsAtLevel[15]-32));
  assert.equal(ally.hp,174000);
  const marker=units(match,"H00M")[0];assert(marker&&isLocustUnit(match,marker)&&marker.ownerActor===hero.actor);
  assert.equal(match.sight(marker),1800);const prior=hero.xp;match.damage(ally,enemy,enemy.hp,"pure");
  assert.equal(hero.xp,prior);
  replay(match,hero.respawn-match.frame+25);assert(hero.hp>0&&hero.xp>prior);
  assert.equal(units(match,"H00M").length,0);assert.equal(hero.inventory[0].charges,5);
 }
 report.cases.push("Bloodstone real recipe, original ZQO passives, charge mana, suicide, death heal, respawn, death-position vision and XP");
 for(const offset of [-1,0,1]){
  const {match,hero,ally,enemy}=fixture();
  const urn=add(match,hero,"I0KY"),stone=add(match,hero,"I0BK",1,2);
  hero.x=enemy.x-1425*256-offset;ally.x=enemy.x-2000*256;
  match.damage(ally,enemy,enemy.hp,"pure");assert.equal(urn.charges,offset<=0?2:0);assert.equal(stone.charges,3);
 }
 for(const offset of [-1,0,1]){
  const {match,hero,ally,enemy}=fixture();
  const stone=add(match,hero,"I0BK",0,1),far=add(match,ally,"I0BK",0,0);
  hero.x=enemy.x-1625*256-offset;ally.x=enemy.x-2300*256;
  match.damage(ally,enemy,enemy.hp,"pure");assert.equal(stone.charges,offset<=0?2:1);assert.equal(far.charges,1);
 }
 {
  const {match,hero,ally,enemy,other}=fixture();
  const first=add(match,ally,"I0KY"),second=add(match,hero,"I0KY");
  match.damage(hero,enemy,enemy.hp,"pure");assert.equal(first.charges+second.charges,2);
  match.damage(hero,other,other.hp,"pure");assert.equal(first.charges+second.charges,3);
  assert(!first.charges||!second.charges);
 }
 report.cases.push("IVO and INO independent charge radii, killer exemption and single eligible first Urn");
 {
  const {match,hero,ally,enemy}=fixture();
  const entry=add(match,hero,"I0KY");
  assert(!match.command({actor:1,type:"useTarget",arg:0,target:enemy.id}));
  entry.charges=3;
  const targetHp=ally.hp=100000;
  target(match,hero,ally);
  assert.equal(entry.charges,2);assert.equal(hero.itemCooldowns.A1MO,(match.frame-match.started)*50+7000);
  assert(hasUnitAbility(match,ally,"B0CG"));assert(visual(match,active("I0KY").friendlyArt.model).some(row=>row.target===ally.id));
  const lane=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-1180,832]);lane.idleAggro=false;
  match.damage(lane,ally,500,"pure");assert(hasUnitAbility(match,ally,"B0CG"));
  match.damage(enemy,ally,0,"pure");assert(hasUnitAbility(match,ally,"B0CG"));
  replay(match,20);assert.equal(ally.hp,targetHp-500+5000+match.stats(ally).hpRegen);
  match.damage(enemy,ally,1,"pure");assert(!hasUnitAbility(match,ally,"B0CG"));
  replay(match,120);target(match,hero,hero);const start=match.frame;
  assert.equal(entry.charges,1);hero.hp=100000;replay(match,160);
  assert.equal(hero.hp,140000+8*match.stats(hero).hpRegen);assert(!hasUnitAbility(match,hero,"B0CG"));
  assert.equal(match.frame,start+160);
  target(match,hero,enemy);const hp=enemy.hp;assert.equal(entry.charges,0);
  assert(visual(match,active("I0KY").hostileArt.model).some(row=>row.target===enemy.id));
  replay(match,19);assert.equal(enemy.hp,hp);replay(match,1);assert.equal(enemy.hp,hp-1875);
  replay(match,140);assert.equal(match.events.filter(event=>event.kind==="urnDamage").length,8);
  assert.equal(match.events.filter(event=>event.kind==="urnDamage").reduce((sum,event)=>sum+event.amount,0),15000);
  assert(!match.command({actor:1,type:"useTarget",arg:0,target:enemy.id}));
 }
 report.cases.push("Urn charges, ally and self healing, lane exclusion and positive damage break, hostile 8 x 18.75");
 {
  const {match,hero,ally,enemy}=fixture();
  const item=add(match,hero,"I0OE");
  assert.equal(item.charges,8);
  target(match,hero,enemy);const start=match.frame;
  const image=[...match.units.values()].find(unit=>unit.ownerActor===hero.actor&&unit.illusion);
  const caster=units(match,"e00E").find(unit=>unit.ownerActor===hero.actor);
  assert(hasUnitAbility(match,caster,"A2E7"));assert.equal(caster.skillState.reactionOrder.target,enemy.id);
  assert.equal(caster.skillState.reactionOrder.order,852274);assert(hasUnitAbility(match,image,"B0EN"));
  assert(image&&!image.controllable&&isLocustUnit(match,image)&&image.key===match.blueprint(enemy).id);
  assert.equal(image.x,enemy.x+100*256);assert.equal(image.y,enemy.y+100*256);
  assert.equal(item.charges,7);assert.equal(match.stats(image).speed,522);assert.equal(image.expires,start+160);
  assert(!match.command({actor:1,type:"unitMove",unit:image.id,x:0,y:0}));
  enemy.x-=80*256;replay(match,1);assert.equal(image.x,enemy.x+75*256);assert.equal(image.order?.target,enemy.id);
  const hp=enemy.hp;replay(match,26);assert(enemy.hp<hp);
  const rewards=[hero.gold,enemy.gold];
  match.damage(ally,enemy,enemy.hp,"pure");assert.equal(image.hp,0);
  const nearby=match.events.filter(event=>event.kind==="bountyGold"&&event.recipient===hero.id&&event.reason==="nearby");
  assert.equal(nearby.length,1);assert.equal(nearby[0].gold,30+6*enemy.level);
  assert.equal(hero.gold,rewards[0]+nearby[0].gold);assert(enemy.gold<=rewards[1]);
  assert(!match.corpses.some(row=>row.source===image.id));
  assert(match.events.some(event=>event.target===image.id&&event.kind==="death"&&event.noRewards));
  assert(visual(match,active("I0OE").deathArt.model).length);
 }
 {
  const {match,hero,enemy}=fixture();
  add(match,hero,"I0OE");
  const token=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-850,832]);
  token.idleAggro=false;token.nativeAbilities=["A04R"];
  target(match,hero,token);
  const image=[...match.units.values()].find(unit=>unit.ownerActor===hero.actor&&unit.illusion);
  assert.equal(image.key,match.blueprint(enemy).id);
  replay(match,159);assert(image.hp>0);replay(match,1);assert.equal(image.hp,0);
 }
 report.cases.push("I0OE A2E7 proxy, redirection, Aloc ownership, physical hits, target loss and fixed 8-second expiry");
 for(const [id,unitId,ranged]of [["I0N3","n0LM",false],["I0N6","n0LN",true]]){
  const {match,hero,ally,enemy}=fixture(),source=ranged?ally:hero;
  const item=add(match,source,id);assert.equal(item.id,id);
  const tree=match.destructibles.livingTrees().find(unit=>Math.abs(unit.x)<5500*256&&Math.abs(unit.y)<5500*256);
  const tx=Math.round(tree.x/256),ty=Math.round(tree.y/256);
  const wrong=worldPoint(-960,832);
  assert(!match.command({actor:source.actor,type:"usePoint",arg:0,x:wrong.x/256,y:wrong.y/256}));
  assert(!match.command({actor:source.actor,type:"usePoint",arg:0,x:tx+16384,y:ty-32}));
  Object.assign(source,worldPoint(tx-70,ty));
  match.vision.update(match,true);match.unitBodies.invalidate();
  point(match,source,tx-(ranged?32:0),ty);
  assert(!match.destructibles.alive(tree.id));
  const unit=units(match,unitId)[0],at=match.frame;
  assert(unit&&unit.controllable&&unit.ownerHeroId===source.id);assert.equal(unit.expires,at+300);
  assert.deepEqual([unit.x,unit.y],[tree.x,tree.y]);
  assert(!match.command({actor:source.actor===1?0:1,type:"unitMove",unit:unit.id,x:tx+80,y:ty}));
  assert.equal(source.itemCooldowns[active(id).abilityId],(at-match.started)*50+30000);
  const other=match.destructibles.livingTrees()[0];
  assert(!match.command({actor:source.actor,type:"usePoint",arg:0,x:Math.round(other.x/256),y:Math.round(other.y/256)}));
  assert(match.destructibles.alive(other.id));
  replay(match,40);assert(match.isInvisible(unit));
  const foe=match.spawnSummoned(enemy,data.creeps.scourge.melee,[tx+65,ty]);foe.idleAggro=false;foe.hp=foe.maxHp=1000000;
  const beforeSpeed=match.stats(foe).speed,stats=match.stats(source),seed=match.seed;
  const baseDamage=match.random(stats.min,stats.max);match.seed=seed;
  const hit=match.launchAttack(source,foe);
  assert.equal(hit.amount,Math.floor(baseDamage*100*active(id).nonHeroBasisPoints/10000));
  replay(match,7);assert.equal(match.stats(foe).speed,Math.floor(beforeSpeed*(10000-active(id).slowBasisPoints)/10000));
  assert(hasUnitAbility(match,foe,"B0DW"));
  assert(!match.isInvisible(unit));
  replay(match,10);
  assert(match.events.some(event=>event.kind==="corruptorPoison"&&event.source===unit.id)||
   foe.skillState.slows.some(row=>row.source===unit.id&&row.buff==="B0DW"));
  unit.idleAggro=false;match.clearOrder(unit);
  replay(match,82);assert(!hasUnitAbility(match,foe,"B0DW"));assert(match.isInvisible(unit));
  replay(match,at+300-match.frame);assert.equal(unit.hp,0);
 }
 report.cases.push("Both Corruptor tree targets, authentic treants, controls, poison, non-hero damage, fade and expiry");
 {
  const {match,hero,enemy}=fixture();
  add(match,hero,"I08O");issue(match,hero);
  const paid=enemy.hp,dealt=match.damage(enemy,hero,7500,"physical");
  assert(dealt>0&&dealt<7500);assert.equal(paid-enemy.hp,dealt);
  hero.hp=150;enemy.hp=400;
  match.damage(enemy,hero,500,"pure");assert.equal(hero.deaths,1);assert.equal(enemy.deaths,1);
  assert.equal(match.events.filter(event=>event.kind==="bladeMailReturn").length,2);
  replay(match,91);assert(!visual(match,active("I08O").art.model).length);
 }
 report.cases.push("Post-armor Blade Mail return and simultaneous lethal damage");
 {
  const {match,hero,enemy,ally}=fixture();
  const first=add(match,hero,"I0BK",0,25),second=add(match,hero,"I0BK",1,3);
  hero.mana=9999;
  assert(!match.command({actor:hero.actor,type:"usePoint",x:-945,y:832,arg:0}));
  assert(!hero.itemCooldowns.A2TK);assert.equal(first.charges,25);
  const hp=hero.maxHp=hero.hp=100000,prior=hero.gold;
  ally.x=hero.x+1700*256;ally.hp=10000;
  const nearby=[0,1,2,3,4].map(i=>{
   const unit=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-860,832]);
   unit.hp=1000;unit.maxHp=500000;unit.idleAggro=false;
   if(i===1)unit.x=hero.x+1700*256+1;
   if(i===2)unit.hp=100;
   if(i===3)unit.nativeAbilities=["A04R"];
   if(i===4)unit.hp=0;
   return unit;
  });
  match.damage(enemy,hero,hp,"pure");
  assert.equal(hero.respawn,match.frame);assert.equal(hero.gold,prior);assert.equal(ally.hp,135000);
  assert.deepEqual(nearby.map(unit=>unit.hp),[126000,1000,100,1000,0]);
  assert.equal(units(match,"H00M").length,1);assert.equal(visual(match,active("I0BK").healArt.model).length,2);
  replay(match,25);assert(hero.hp>0);assert.equal(first.charges,16);assert.equal(second.charges,3);
  assert.equal(units(match,"H00M").length,0);
 }
 {
  const {match,hero}=fixture();
  hero.nativeAbilities=["A0G3","A0Z5"];
  add(match,hero,"I0BK");
  for(const id of active("I0BK").grants)assert(hasUnitAbility(match,hero,id));
  hero.inventory[0]=null;match.syncInventory(hero);
  assert.deepEqual(hero.nativeAbilities,["A0G3","A0Z5"]);
 }
 report.cases.push("Bloodstone health and radius gates, passive ownership, first-slot charges and clamped instant revival");
 {
  const {match,hero,enemy,ally}=fixture();
  const item=add(match,hero,"I0KY",0,2);
  const original=data.neutralCamps.units.n00S;
  const neutral=match.spawnSummoned(enemy,original,[-845,850]);
  const roshan=match.spawnSummoned(enemy,data.roshan.unit,[-865,850]);
  for(const unit of [neutral,roshan]){unit.team=-1;unit.idleAggro=false;}
  const invalid=[{type:"use"},{type:"usePoint",x:-975,y:832},{type:"useTarget",target:neutral.id},{type:"useTarget",target:enemy.id,arg:5}];
  for(const order of invalid)assert(!match.command({actor:hero.actor,arg:0,...order}));
  for(const flag of ["hidden","invisible","invulnerable","magicImmune"]){
   enemy[flag]=true;
   assert(!match.command({actor:hero.actor,type:"useTarget",target:enemy.id,arg:0}));
   delete enemy[flag];
  }
  assert.equal(item.charges,2);assert(!hero.itemCooldowns.A1MO);
  target(match,hero,ally);
  const proxy=units(match,"e00E").find(value=>value.ownerActor===hero.actor);
  assert(hasUnitAbility(match,proxy,"A1MM"));assert.equal(proxy.skillState.reactionOrder.order,852609);
  match.damage(neutral,ally,250,"pure");assert(hasUnitAbility(match,ally,"B0CG"));
  match.damage(roshan,ally,250,"pure");assert(!hasUnitAbility(match,ally,"B0CG"));
  replay(match,140);target(match,hero,ally);assert(hasUnitAbility(match,ally,"B0CG"));
  broadcastHeroKits(match,"onSpellEffect",enemy,{ability:"A04Y",target:ally.id});
  assert(!hasUnitAbility(match,ally,"B0CG"));assert.equal(item.charges,0);
 }
 {
  const {match,hero,enemy}=fixture();
  add(match,hero,"I0KY",0,1);target(match,hero,enemy);
  match.damage(enemy,hero,hero.hp,"pure");replay(match,160);
  const ticks=match.events.filter(event=>event.kind==="urnDamage");
  assert.equal(ticks.length,8);assert.equal(ticks.reduce((sum,value)=>sum+value.amount,0),15000);
  assert.equal(visual(match,active("I0KY").hostileArt.model).length,0);
 }
 report.cases.push("Urn order and target admission, neutral attacks, Roshan, A04Y and posthumous ticks");
 {
  const {match,hero,ally,enemy}=fixture();
  const melee=add(match,hero,"I0N6"),ranged=add(match,ally,"I0N3");
  assert.equal(melee.id,"I0N3");assert.equal(ranged.id,"I0N6");
  hero.itemCooldowns.A1ZM=21500;melee.id="I0N6";match.syncInventory(hero);
  assert.equal(melee.id,"I0N3");assert.equal(hero.itemCooldowns.A1ZL,21500);
  const simple={source:hero.id,target:enemy.id,kind:"attack",amount:500,attackType:"hero"};
  match.impact({...simple,secondary:true});match.impact({...simple,miss:true});
  assert(!hasUnitAbility(match,enemy,"B0DW"));
  enemy.magicImmune=true;match.launchAttack(hero,enemy);assert(!hasUnitAbility(match,enemy,"B0DW"));delete enemy.magicImmune;
  const seed=match.seed,stats=match.stats(hero),base=match.random(stats.min,stats.max)*100;match.seed=seed;
  const first=match.launchAttack(hero,enemy);assert.equal(first.amount,base);
  assert(hasUnitAbility(match,enemy,"B0DW"));
  replay(match,5);match.launchAttack(hero,enemy);assert.equal(enemy.skillState.slows.filter(row=>row.buff==="B0DW").length,1);
  replay(match,16);
  const damage=match.events.filter(event=>event.kind==="corruptorPoison");
  assert.deepEqual(damage.map(row=>row.amount),[225,225]);
  assert.equal(match.scriptUnitReferences.filter(row=>row.unitId===hero.id).length,1);
  enemy.skillState.buffs=enemy.skillState.buffs.filter(value=>value!=="B0DW");
  replay(match,1);assert.equal(match.scriptUnitReferences.length,0);assert(!enemy.skillState.slows.some(row=>row.buff==="B0DW"));
  match.launchAttack(hero,enemy);assert.equal(match.scriptUnitReferences.length,1);
  match.damage(ally,enemy,enemy.hp,"pure");assert.equal(match.scriptUnitReferences.length,0);
  hero.inventory[0]=null;match.syncInventory(hero);
  const creep=match.spawnSummoned(ally,data.creeps.sentinel.melee,[-875,850]);creep.team=1;creep.idleAggro=false;
  match.launchAttack(hero,creep);assert(!hasUnitAbility(match,creep,"B0DW"));
 }
 report.cases.push("Corruptor variant cooldown, primary-hit filters, immunity, refresh phase, purge, death and sale");
 assert(report.maxBytes<=20);report.passed=true;
}finally{await writeFile(new URL(isolated?"isolated-match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify({...report,operations:report.operations.length,replays:report.replays.length,models:Object.keys(report.models).length}));
