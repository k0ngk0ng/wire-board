import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/hero-kits/",base);await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],maxOperationBytes:0,scope:"Actual mixed unit/point command admission and Zeus bolt pipeline; native casting/detection scheduling remains separately bounded"};
function send(match,type,fields={}){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));match.advance();}
function fixture(){
 const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf("zeus")));assert(match.pick(1,1));
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);
 Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,1,0,0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-620,832),{idleAggro:false,order:{type:"hold"}});
 match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);assert(match.visibleTo(0,target));return {match,hero,target};
}
try{
 assert(heroes.includes("zeus")&&data.heroes.zeus);
 for(const type of ["cast","groundCast"]){
  const {match,hero,target}=fixture(),mana=hero.mana,hp=target.hp;
  send(match,type,{arg:1,...(type==="cast"?{target:target.id}:{x:Math.round(target.x/256),y:Math.round(target.y/256)})});
  for(let n=0;n<60&&!match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===1);n++)match.advance();
  const at=match.events.find(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===1);assert(at);
  const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());
  for(let n=0;n<20;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}
  assert(hero.mana<mana);assert(target.hp<hp);assert(match.reveals.some(value=>value.team===hero.team&&value.trueSightRadius===750));
  report.cases.push(type+"-admission-release-damage-reveal-and-checkpoint");
 }
 {
  const {match,hero}=fixture(),mana=hero.mana;
  send(match,"cast",{arg:1,target:0});assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],0);assert(match.events.some(event=>event.kind==="rejected"&&event.type==="cast"));
  send(match,"groundCast",{arg:0,x:-620,y:832});assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[0],0);assert(match.events.some(event=>event.kind==="rejected"&&event.type==="groundCast"));
  report.cases.push("mixed-cast-without-unit-rejected-and-unit-only-spell-rejects-point");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("mixed-target.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
