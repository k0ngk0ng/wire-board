import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {directSightTo}from "../shared/detection.mjs";

const root=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/slark/",root);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",root)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),cases:[],failures:[]};
const attempt=(name,expected,value)=>{
 const item={name,expected,value};
 if(expected===value)report.cases.push(item);else report.failures.push(item);
};
const match=new DotaMatch(grid,data,"duel");
for(const [actor,key]of ["sven","sniper"].entries()){
 const op=encodeOperation({type:"pick",arg:heroes.indexOf(key),actor,sequence:1,frame:match.frame+1});
 assert(match.apply(decodeOperation(op)));match.advance();
}
const target=match.hero(0),source=match.hero(1);
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
for(const [unit,x]of [[target,-960],[source,-820]])Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},idleAggro:false,nextAttack:100000});
match.unitBodies.invalidate();
match.vision.update(match,true);
const ordinary={enabled:true,until:match.frame+20,source:target.id,ability:"regular"};
const hidden={enabled:true,until:match.frame+3,source:target.id,ability:"A1HW",hiddenFromTrueSight:true};
target.skillState??={};
target.skillState.invisibility=[ordinary];
attempt("ordinary invisible target has no detector",false,match.visibleTo(1,target));
source.trueSightRadius=500;
attempt("friendly invisibility does not block allies",true,match.visibleTo(0,target));
attempt("ordinary invisibility exposed by unit true sight",true,match.visibleTo(1,target));
target.skillState.invisibility.push(hidden);
attempt("active layer blocks unit detection",false,match.detectedTo(1,target));
attempt("active layer blocks visible target",false,match.visibleTo(1,target));
attempt("active layer retains local selection",true,match.visibleTo(0,target));
source.trueSightRadius=0;
match.reveals.push({source:source.id,team:1,x:source.x,y:source.y,radius:800,trueSightRadius:800,until:match.frame+10});
attempt("area detection blocked",false,match.detectedTo(1,target));
match.reveals=[];
target.skillState.trueSightReveals=[{team:1,until:match.frame+100}];
target.skillState.directSightReveals=[{team:1,until:match.frame+100}];
attempt("tracking detection blocked",false,match.detectedTo(1,target));
attempt("enemy direct-sight source suppressed",false,directSightTo(match,1,target));
attempt("tracking direct vision blocked",false,match.visibleTo(1,target));
source.order={type:"cast",arg:3,target:target.id};source.action="spell";
attempt("prior sniper target lock cannot reveal the active layer",false,match.visibleTo(1,target));
source.order={type:"hold"};source.action="stand";
hidden.enabled=false;
attempt("disabled layer does not suppress tracking",true,match.visibleTo(1,target));
attempt("disabled layer does not suppress direct-sight source",true,directSightTo(match,1,target));
hidden.enabled=true;
const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
for(let n=0;n<4;n++){
 assert.equal(match.checksum(),peer.checksum());
 attempt("restored detection frame "+n,n>=3,peer.detectedTo(1,peer.hero(0)));
 attempt("restored direct-sight source frame "+n,n>=3,directSightTo(peer,1,peer.hero(0)));
 attempt("restored visibility frame "+n,n>=3,peer.visibleTo(1,peer.hero(0)));
 match.advance();peer.advance();
}
report.passed=!report.failures.length;
await writeFile(new URL("visibility.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
assert(report.passed);
