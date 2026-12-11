import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/item-pickup-events/",base),input=process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual existing Match inventory pickup settlement with captured raw item identity, recipes, purchase transformation, rejected paths and JSON replay",cases:[],replayFrames:0,maxOperationBytes:0,nativeRuntimeObserved:false,nativePowerupConsumptionVerified:false},observer=heroKit("sven"),saved=observer.onItemPickup,records=[];
try{
 const data=JSON.parse(await readFile(input)),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));report.combatSource=input.pathname;report.heroCount=Object.keys(data.heroes).length;
 observer.onItemPickup=(match,unit,context)=>{assert(Object.isFrozen(context));assert.deepEqual(Object.keys(context).sort(),["dropId","itemId"]);assert.equal(match.drops.some(drop=>drop.id===context.dropId),false);assert.equal(unit.order,null);assert.equal(unit.maxHp,match.stats(unit).hp);assert.equal(unit.maxMana,match.stats(unit).mana);records.push({match,unit:unit.id,actor:unit.actor,team:unit.team,context,inventory:unit.inventory.filter(Boolean).map(value=>value.id)});};
 function fixture(){const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});for(const [actor,key]of ["sven","sniper","axe","lina"].entries()){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;for(const [actor,hero]of match.players.entries()){Object.assign(hero,worldPoint(actor<2?-1600+actor*640:4000+actor*500,832),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"},nextAttack:100000});match.updateVitals(hero);hero.hp=hero.maxHp;hero.mana=hero.maxMana;}match.unitBodies.invalidate();return {match,hero:match.hero(1)};}
 function drop(match,itemId,x=-860){const value={id:match.nextId++,itemId,charges:1,...worldPoint(x,832)};match.drops.push(value);return value;}
 function send(match,actor,type,fields={}){const bytes=encodeOperation({...fields,actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function events(match){return records.filter(value=>value.match===match);}
 function until(match,predicate,limit=300){const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(peer.checksum(),match.checksum());for(let index=0;index<limit&&!predicate();index++){match.advance();peer.advance();assert.equal(peer.checksum(),match.checksum());report.replayFrames++;}assert(predicate(),"Existing pickup must finish through actual movement/inventory settlement");return peer;}
 {
  const {match,hero}=fixture(),value=drop(match,"I0B1");send(match,hero.actor,"pickup",{target:value.id});until(match,()=>!match.drops.some(drop=>drop.id===value.id));const entries=events(match);assert.equal(entries.length,1);assert.equal(entries[0].unit,hero.id);assert.equal(entries[0].actor,1);assert.equal(entries[0].team,0);assert.deepEqual(entries[0].context,{itemId:"I0B1",dropId:value.id});assert(entries[0].inventory.includes("I0B1"));assert.throws(()=>{entries[0].context.itemId="I00K";});send(match,hero.actor,"pickup",{target:value.id});match.advance();assert.equal(events(match).length,1);report.cases.push("encoded-actor1-team0-success-notifies-once-after-real-inventory-and-vitals-settlement-with-frozen-original-drop-identity");
 }
 {
  const {match,hero}=fixture(),recipe=data.recipes.find(value=>value.result==="I062");assert(recipe);hero.inventory[0]=match.itemRules.newEntry(recipe.effectiveComponents[0],0);match.syncInventory(hero);match.updateVitals(hero);const value=drop(match,recipe.effectiveComponents[1]);send(match,hero.actor,"pickup",{target:value.id});until(match,()=>events(match).length===1);const entry=events(match)[0];assert.equal(entry.context.itemId,recipe.effectiveComponents[1]);assert(entry.inventory.includes(recipe.result));assert(!entry.inventory.includes(recipe.effectiveComponents[1]));report.cases.push("real-perseverance-recipe-consumes-component-before-notification-without-replacing-the-raw-picked-item-id");
 }
 {
  const {match,hero}=fixture(),item=Object.entries(data.itemCatalog).find(([,value])=>value.purchaseTransform);assert(item);const value=drop(match,item[0]);send(match,hero.actor,"pickup",{target:value.id});until(match,()=>events(match).length===1);const entry=events(match)[0];assert.equal(entry.context.itemId,item[0]);assert(entry.inventory.includes(item[1].purchaseTransform));assert(!entry.inventory.includes(item[0]));report.cases.push("original-empty-bottle-purchase-transform-changes-inventory-entry-but-captured-pickup-remains-original-item");
 }
 {
  const {match,hero}=fixture(),value=drop(match,"I0B1",-200);send(match,hero.actor,"pickup",{target:value.id});match.advance();assert.equal(hero.order.type,"pickup");assert.equal(events(match).length,0);await writeFile(new URL("approach-checkpoint.json",out),JSON.stringify(match.checkpoint()));const peer=until(match,()=>events(match).length===1);assert.equal(events(peer).length,1);assert.deepEqual(events(match)[0].context,events(peer)[0].context);assert.equal(match.checksum(),peer.checksum());report.cases.push("still-approaching-pickup-emits-nothing-and-midroute-wire-json-checkpoint-resumes-one-success-per-match");
 }
 for(const reason of ["missing","full","removed-during-approach","stopped"]){
  const {match,hero}=fixture(),value=drop(match,"I0B1",reason.includes("approach")||reason==="stopped"?-200:-860);if(reason==="full"){hero.inventory=Array.from({length:6},()=>match.itemRules.newEntry("I02O",0));match.syncInventory(hero);match.updateVitals(hero);}if(reason==="missing")match.drops=[];send(match,hero.actor,"pickup",{target:value.id});match.advance();if(reason==="removed-during-approach")match.drops=[];if(reason==="stopped"){send(match,hero.actor,"stop");match.advance();}for(let index=0;index<100;index++)match.advance();assert.equal(events(match).length,0);if(reason==="full"||reason==="stopped")assert(match.drops.some(drop=>drop.id===value.id));report.cases.push(reason+"-existing-pickup-path-never-notifies-or-invents-a-consumed-item");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{if(saved===undefined)delete observer.onItemPickup;else observer.onItemPickup=saved;await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
