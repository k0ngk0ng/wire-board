import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/item-interactions/",base);
await mkdir(out,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,cases:[],maxBytes:0};
function packet(match,actor,type,fields){
 const message=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
 report.maxBytes=Math.max(report.maxBytes,message.byteLength);
 assert(match.apply(decodeOperation(message)));
}
function fixture(items){
 const match=new DotaMatch(grid,data,"duel");
 for(const [actor,key]of ["sven","sniper"].entries())packet(match,actor,"pick",{arg:heroes.indexOf(key)});
 match.advance();
 const source=match.hero(0),target=match.hero(1);
 for(const u of match.units.values())if(u.kind!=="hero")u.hp=0;
 Object.assign(source,worldPoint(-960,832),{idleAggro:false});
 Object.assign(target,worldPoint(-880,832),{idleAggro:false});
 for(const [slot,id]of items.entries())source.inventory[slot]=match.itemRules.newEntry(id,0);
 match.syncInventory(source);
 match.updateVitals(source);
 source.hp=10000;
 target.hp=target.maxHp=150000;
 match.vision.update(match,true);
 return {match,source,target};
}
try{
 for(const [items,rate]of [[[],0],[["I04K"],1500],[["I08T"],1500],[["I08Y"],2000],[["I0AB"],2500],[["I04K","I04K"],1500]]){
  const {match,source,target}=fixture(items);
  packet(match,0,"attack",{target:target.id});
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  let change=null;
  for(let i=0;i<19&&!change;i++){
   const before=source.hp,hp=target.hp;
   match.advance();peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   if(target.hp<hp)change={damage:hp-target.hp,heal:source.hp-before};
  }
  assert(change);
  assert.equal(change.heal,Math.floor(change.damage*rate/10000),items.join(","));
  report.cases.push({items,rate,change,checksum:match.checksum()});
 }
 for(const scenario of ["active","deadline","expired","overheal","miss","secondary","ally","structure","dead","spell"]){
  const {match,source,target}=fixture(["I0AB"]);
  const hit={source:source.id,target:target.id,kind:"attack",amount:12345,miss:scenario==="miss",secondary:scenario==="secondary"};
  if(scenario==="active"||scenario==="deadline"||scenario==="expired")source.skillState.lifestealOverride={ability:"A1CN",basisPoints:20000,until:match.frame+({active:1,deadline:0,expired:-1})[scenario]};
  if(scenario==="ally")target.team=source.team;
  if(scenario==="structure"){const tower=match.structures.find(v=>v.role==="tower"&&v.team===1);tower.hp=tower.maxHp;tower.invulnerable=false;hit.target=tower.id;}
  if(scenario==="dead")source.hp=0;
  if(scenario==="overheal")source.hp=source.maxHp-1;
  const before=source.hp,hp=target.hp;
  if(scenario==="spell")match.damage(source,target,hit.amount,"magic");else match.impact(hit);
  const expected=scenario==="overheal"?1:scenario==="active"?(hp-target.hp)*2:["deadline","expired"].includes(scenario)?Math.floor((hp-target.hp)/4):0;
  assert.equal(source.hp-before,expected,scenario);
  report.cases.push({scenario,expected});
 }
 report.passed=true;
}finally{await writeFile(new URL("lifesteal.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify({passed:report.passed,count:report.cases.length,maxBytes:report.maxBytes}));
