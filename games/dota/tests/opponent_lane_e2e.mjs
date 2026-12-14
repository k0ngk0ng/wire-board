import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {registerHooks}from "node:module";
import {execFileSync}from "node:child_process";
import {distance}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/ai/",local);
await mkdir(out,{recursive:true});
const read=file=>readFile(new URL("assets/"+file,local));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const previous=process.argv.includes("--previous-policy");
const policy=previous?"bc74992c27119dae77a4fd5c620a38857f4226ab":"working-tree";
const source=previous?execFileSync("git",["show",policy+":games/dota/shared/opponent.mjs"],{cwd:new URL("../../../",import.meta.url)}):await readFile(new URL("../shared/opponent.mjs",import.meta.url));
const hooks=registerHooks({load(url,context,next){
 if(url===new URL("../shared/opponent.mjs?decision",import.meta.url).href)return {format:"module",source,shortCircuit:true};
 return next(url,context);
}});
const {computerOrder}=await import("../shared/opponent.mjs?decision");
hooks.deregister();
const report={passed:false,ruleVersion,policy,policySha256:createHash("sha256").update(source).digest("hex"),combat:createHash("sha256").update(raw).digest("hex"),games:[]};
for(const lineup of [["sven","sniper"],["axe","lina"],["ursa","phantomAssassin"]]){
 const m=new DotaMatch(grid,data,"duel");
 const result={lineup,frames:0,towerDeaths:0,towerImpacts:0,deaths:0,heroStrikes:0,towerStrikes:0,towerKills:0,withdrawals:0,commands:0,maxBytes:0,exposure:0,underFire:0,attacks:0,levels:[]};
 report.games.push(result);
 function issue(op){
  const packet=encodeOperation({...op,frame:m.frame+1,sequence:m.sequences[op.actor]+1});
  assert(m.apply(decodeOperation(packet)));result.commands++;result.maxBytes=Math.max(result.maxBytes,packet.byteLength);
  if(op.type==="move"&&m.wave)result.withdrawals++;
 }
 for(const [actor,key]of lineup.entries())issue({type:"pick",actor,arg:heroes.indexOf(key)});
 while(m.phase!=="ended"&&m.frame<12000){
  if(m.frame&&m.frame%5===0)for(const hero of m.players){
   const op=computerOrder(m,hero.actor);
   if(op)issue(op);
   if(hero.hp<=0)continue;
   for(const tower of m.structures){
    if(tower.hp<=0||tower.role!=="tower"||tower.team===hero.team||distance(tower,hero)>m.blueprint(tower).range+hero.radius)continue;
    result.exposure++;
    if(tower.target===hero.id||tower.order?.target===hero.id||tower.windup?.target===hero.id)result.underFire++;
   }
  }
  const last=m.eventId;
  m.advance();
  for(let i=m.events.length-1;i>=0&&m.events[i].n>last;i--){
   const event=m.events[i],target=m.units.get(event.target),source=m.units.get(event.source);
   if(event.kind==="attackImpact"&&source?.role==="tower"&&target?.kind==="hero")result.towerImpacts++;
   if(event.kind==="strike"){
    if(source?.kind==="hero")result.attacks++;
    if(source?.kind==="hero"&&target?.kind==="hero")result.heroStrikes++;
    if(source?.kind==="hero"&&target?.role==="tower")result.towerStrikes++;
   }
   if(event.kind==="death"){
    if(target?.role==="tower")result.towerKills++;
    if(target?.kind==="hero"){result.deaths++;if(source?.role==="tower")result.towerDeaths++;}
   }
  }
 }
 result.frames=m.frame;result.levels=m.players.map(h=>h.level);result.checksum=m.checksum();
 console.log(JSON.stringify(result));
 assert(result.maxBytes<=20&&result.attacks>0&&result.levels.every(level=>level>1));
}
report.passed=true;
await writeFile(new URL(previous?"lanes-63-policy.json":"lanes.json",out),JSON.stringify(report,null,2)+"\n");
