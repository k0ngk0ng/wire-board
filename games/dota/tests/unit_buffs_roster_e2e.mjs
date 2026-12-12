import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import assert from "node:assert/strict";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {spellTarget}from "../shared/ability-commands.mjs";
import {itemTarget}from "../shared/item-effects.mjs";
import {visibleBuffs}from "../web/unit-buffs.mjs";
const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/unit-panel/buffs/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const candidate=process.argv.includes("--candidate");
if(candidate)data.unitBuffs=JSON.parse(await readFile(new URL("data.json",out)));
const bank=data.unitBuffs.rows;
const summary={passed:false,candidate,ruleVersion,combatSha256:createHash('sha256').update(raw).digest('hex'),nativeRuntimeObserved:false,
 scope:"One rank per base slot, attacks for passive slots, eligible item commands with controlled levels, positions and targets. Only projected statuses are assessed.",
 heroes:[],items:[],operations:0,maxOperationBytes:0,frames:0,seen:{},unknown:{},hidden:{},invalid:[]};
const send=(match,actor,type,fields={})=>{
 const op={actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields};
 const bytes=encodeOperation(op);
 summary.operations++;
 summary.maxOperationBytes=Math.max(summary.maxOperationBytes,bytes.byteLength);
 if(bytes.byteLength>20||!match.apply(decodeOperation(bytes)))return false;
 match.advance();
 return !match.events.some(e=>e.frame===match.frame&&e.kind==="rejected"&&e.actor===actor);
};
const teams=[1,0,1];
function setup(key){
 const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
 const roster=[key,...["sven","axe","sniper"].filter(value=>value!==key).slice(0,2)];
 for(const [actor,name]of roster.entries())assert(send(match,actor,"pick",{arg:heroes.indexOf(name)}));
 for(const [index,hero]of match.players.entries()){
  assert(match.forcePosition(hero,[-1120,-800,-1008][index]*256,832*256));
  match.clearOrder(hero);
  hero.idleAggro=false;
  match.giveExperience(hero,45000);
  hero.hp=hero.maxHp-5000;
  hero.mana=hero.maxMana;
 }
 match.vision.update(match,true);
 return match;
}
function observe(match,key,caseIds){
 for(const unit of match.players){
  if(unit.hp<=0||unit.hidden||!match.visibleTo(unit.team,unit))continue;
  const shown=visibleBuffs(match,unit,unit.actor);
  assert(shown.length<=8&&shown.every(row=>bank[row.id]&&row.name&&row.icon.endsWith(".blp")));
  assert(new Set(shown.map(row=>row.id)).size===shown.length);
  const active=shown.map(row=>row.id);
  for(const id of active){
   caseIds.add(id);
   const found=summary.seen[id]??=[];
   if(!found.includes(key))found.push(key);
  }
  const indicators=new Set([...(unit.skillState?.buffs??[]),...(unit.buffs??[]),...(unit.nativeBuffs??[])]);
  for(const kind of ["invisibility","silences","roots","armorBonuses","slows","speedBonuses","attackBonuses","attackPercentBonuses"]){
   for(const row of unit.skillState?.[kind]??[])if(row.until>match.frame&&row.enabled!==false)indicators.add(row.buff??row.stackGroup);
  }
  if(unit.stunBuffUntil>match.frame)indicators.add(unit.stunBuff);
  for(const id of indicators){
   if(!/^B[A-Za-z0-9]{3}$/.test(id)||active.includes(id))continue;
   const table=bank[id]?summary.hidden:summary.unknown;
   const found=table[id]??=[];
   if(!found.includes(key))found.push(key);
  }
 }
}
function nearbyCreeps(match){
 const selected=[];
 for(const team of teams.slice(0,2)){
  const unit=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===team&&unit.role==="melee");
  if(!unit)continue;
  assert(match.forcePosition(unit,(team?-1030:-1070)*256,870*256));
  match.clearOrder(unit);unit.order={type:"hold"};unit.idleAggro=false;
  selected.push(unit);
 }
 match.vision.update(match,true);
 return selected;
}
function sampleStatuses(match,key,steps){
 const ids=new Set();
 observe(match,key,ids);
 for(let i=1;i<=steps;i++){
  match.advance();
  summary.frames++;
  if(i<=8||i%3===0||i===steps)observe(match,key,ids);
 }
 return [...ids];
}
try{
 for(const key of heroes){
  const summaryHero={key,cases:[]};
  summary.heroes.push(summaryHero);
  const match=setup(key);
  for(let slot=0;slot<4;slot++){
   try{
    const learn=send(match,0,"learn",{arg:slot});
    const hero=match.hero(0);
    if(!learn&&!hero.skills[slot])summaryHero.cases.push({slot,status:"unavailable"});
   }catch(error){summary.invalid.push({key,slot,phase:"learn",error:String(error.message)});}
  }
  const initial=match.checkpoint();
  for(let slot=0;slot<4;slot++){
   try{
    match.restore(initial);
    const [hero,enemy,ally]=match.players;
    const mode=spellTarget(match,hero,slot),id=data.heroes[key].abilities[slot],entry={slot,id,mode};
    summaryHero.cases.push(entry);
    const point={x:enemy.x/256,y:enemy.y/256};
    if(["A0KX","A06K"].includes(id)){
     entry.order="abilityOrder";
     entry.accepted=send(match,0,"abilityOrder",{arg:5});
    }else if(mode==="passive"){
     entry.order="attack";
     entry.accepted=send(match,0,"attack",{target:enemy.id});
    }else if(mode==="unit"||mode==="unit-or-point"){
     const target=[enemy,ally,hero].find(target=>match.canCast(hero,slot,target))??nearbyCreeps(match).find(target=>match.canCast(hero,slot,target));
     entry.order=target?"cast":"groundCast";
     entry.accepted=target?send(match,0,"cast",{arg:slot,target:target.id}):mode==="unit-or-point"&&send(match,0,"groundCast",{arg:slot,...point});
    }else{
     entry.order=mode==="point"?"groundCast":"cast";
     entry.accepted=send(match,0,entry.order,{arg:slot,...(mode==="point"?point:{})});
    }
    entry.shown=sampleStatuses(match,key+":"+id,45);
   }catch(error){summary.invalid.push({key,slot,phase:"order",error:String(error.stack).split("\n").slice(0,3)});}
  }
 }
 const baseMatch=setup("sven"),saved=baseMatch.checkpoint();
 for(const [id,definition]of Object.entries(data.itemCatalog)){
  const active=definition.active;
  if(!active)continue;
  const entry={id,type:active.type,manual:Boolean(definition.usable&&!active.automatic&&!active.unavailable)};
  summary.items.push(entry);
  try{
   baseMatch.restore(saved);
   const [hero,enemy,ally]=baseMatch.players;
   const bottle=data.runeRules.bottle;
   hero.inventory[0]=baseMatch.itemRules.newEntry(active.type==="bottleRune"?bottle.empty:id,baseMatch.frame*50);
   if(active.type==="chargedRestore"||active.type==="urnOfShadows")hero.inventory[0].charges=3;
   baseMatch.syncInventory(hero);baseMatch.updateVitals(hero);
   const alternatives=[{type:"use"},{type:"useTarget",target:enemy.id},{type:"useTarget",target:ally.id},{type:"useTarget",target:hero.id},{type:"usePoint",x:enemy.x/256,y:enemy.y/256}];
   if(active.type==="bottleStore"||active.type==="bottleRune"){
    const runeId=active.runeId??"I006";
    const point={x:hero.x/256+30,y:hero.y/256};
    baseMatch.drops.push({id:baseMatch.nextId++,itemId:runeId,x:point.x*256,y:point.y*256,charges:1});
    if(active.type==="bottleRune"){
     assert(send(baseMatch,0,"usePoint",{arg:0,...point}));
     baseMatch.advance(11);
     assert.equal(hero.inventory[0].id,id);
    }else alternatives.unshift({type:"usePoint",...point});
   }
   if(["midas","dominate"].includes(active.type)){
    for(const target of nearbyCreeps(baseMatch))alternatives.unshift({type:"useTarget",target:target.id});
   }
   if(["tango","quellingBlade","corruptor"].includes(active.type)){
    const forest=baseMatch.destructibles;
    const tree=Array.from(forest.catalog.entries.values()).find(entry=>forest.data.killTreeTypes.includes(entry.type)&&forest.alive(entry.id)&&entry.x%256===0&&entry.y%256===0);
    if(tree){
     assert(baseMatch.forcePosition(hero,tree.x-56*256,tree.y));
     alternatives.unshift({type:"usePoint",x:tree.x/256,y:tree.y/256});
    }
   }
   const request=entry.manual&&alternatives.find(op=>itemTarget(baseMatch,hero,active,{...op,arg:0,actor:0}).valid);
   entry.accepted=Boolean(request&&send(baseMatch,0,request.type,{...request,arg:0}));
   entry.shown=sampleStatuses(baseMatch,"item:"+id,30);
  }catch(error){summary.invalid.push({id,phase:"item",error:String(error.stack).split("\n").slice(0,3)});}
 }
 summary.totals={heroes:summary.heroes.length,slots:summary.heroes.flatMap(h=>h.cases).filter(x=>x.id).length,accepted:summary.heroes.flatMap(h=>h.cases).filter(x=>x.accepted).length,
  heroesWithVisibleRows:summary.heroes.filter(h=>h.cases.some(entry=>entry.shown?.length)).length,profiles:summary.items.length,used:summary.items.filter(x=>x.accepted).length,
  statuses:Object.keys(summary.seen).length,internal:Object.keys(summary.unknown).length,missing:Object.keys(summary.hidden).length,errors:summary.invalid.length};
 assert.deepEqual(summary.invalid,[]);
 assert.equal(summary.totals.heroes,112);
 assert.equal(summary.totals.slots,448);
 assert.equal(summary.totals.accepted,448);
 assert.equal(summary.items.length,Object.values(data.itemCatalog).filter(item=>item.active).length);
 for(const entry of summary.items)assert.equal(entry.accepted,entry.manual,entry.id);
 const internal=new Set(["BOac","Bdcm","Bdtm","B090","BOww","BNin","BUsp","Bust","Bdcl","Bdtl"]);
 for(const id of Object.keys(summary.unknown))assert(internal.has(id),"Missing buff profile "+id);
 assert.deepEqual(summary.hidden,{});
 assert(summary.totals.statuses>=200);
 summary.passed=true;
 console.log(JSON.stringify(summary.totals));
}finally{
 await writeFile(new URL(candidate?"roster-candidate.json":"roster.json",out),JSON.stringify(summary,null,2)+"\n");
}
