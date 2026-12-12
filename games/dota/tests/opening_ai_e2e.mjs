import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {distance}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/opening/",base);
await mkdir(out,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,cases:[]};
for(const team of [0,1]){
 const m=DotaMatch.open(grid,data,"solo",{selection:"ap",playerTeams:[team,1-team]});
 m.advance(300);
 const op=encodeOperation({actor:0,arg:0,type:"pick",sequence:1,frame:301});
 assert(m.apply(decodeOperation(op)));m.advance();
 const bot=m.hero(1),home={x:bot.x,y:bot.y},enemies=m.structures.filter(u=>u.role==="tower"&&u.team===team);
 let minRange=10000;
 while(m.frame<m.draft.opening.waveAt-1){
  m.advance();
  for(const tower of enemies)minRange=Math.min(minRange,distance(bot,tower)-m.blueprint(tower).range);
 }
 const result={team,minRange,deaths:bot.deaths,hp:bot.hp,items:bot.bag.length,learned:bot.skills[0],advanced:distance(bot,home),before:bot.order?.type??null,waiting:computerOrder(m,1)};
 m.advance(11);result.after=bot.order?.type??null;
 report.cases.push(result);
}
report.passed=report.cases.every(row=>row.minRange>0&&row.deaths===0&&row.hp>0&&row.items>0&&row.learned===1&&row.advanced>3000&&row.waiting===null&&row.after==="attackMove");
await writeFile(new URL("ai.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
assert(report.passed);
