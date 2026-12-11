import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/attribute-bonus/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual ordinary attribute learning with original hidden/visible definitions, learning boundaries, source-declared absence and checkpoint replay",cases:[],maxOperationBytes:0};await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(key="sven",definition=data.heroes[key]){const custom={...data,heroes:{...data.heroes,[key]:definition}},match=new DotaMatch(grid,custom,"duel");for(const [actor,picked]of [[0,key],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(picked),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0);Object.assign(hero,{level:1,points:20,skills:[0,0,0,0],gold:0,idleAggro:false,order:{type:"hold"}});return {match,hero};}
 function learn(match){const bytes=encodeOperation({actor:0,type:"learn",arg:4,sequence:match.sequences[0]+1,frame:match.frame+1});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));match.advance();}
 function replay(match,count){const peer=new DotaMatch(grid,match.data,"duel");peer.restore(match.checkpoint());for(let frame=0;frame<count;frame++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}}
 for(const key of ["sven","shadowFiend"]){const {match,hero}=fixture(key);assert.equal(match.data.heroes[key].attributeAbility.id,key==="sven"?"Aamk":"A0NR");const baseline=match.stats(hero),cooldowns=[...hero.cooldowns];learn(match);for(const name of ["STR","AGI","INT"])assert.equal(match.stats(hero)[name],baseline[name]+2);assert.deepEqual(hero.skills,[0,0,0,0]);assert.deepEqual(hero.cooldowns,cooldowns);assert.equal(hero.attributeRank,1);hero.level=2;const points=hero.points;learn(match);assert.equal(hero.attributeRank,1);assert.equal(hero.points,points);hero.level=3;learn(match);assert.equal(hero.attributeRank,2);hero.level=25;for(let rank=2;rank<10;rank++)learn(match);assert.equal(hero.attributeRank,10);const cappedPoints=hero.points;learn(match);assert.equal(hero.attributeRank,10);assert.equal(hero.points,cappedPoints);assert.equal(match.apply({actor:0,type:"cast",arg:4,sequence:match.sequences[0]+1,frame:match.frame+1}),false);replay(match,24);report.cases.push(key+"-original-id-equal-neighbor-learning-levels-ten-rank-cap-and-independent-four-skills-cooldowns");}
 {
  const {match,hero}=fixture("sven",{...data.heroes.sven,attributeAbility:null});hero.level=25;hero.skills=[4,4,4,3];const points=hero.points;learn(match);assert.equal(hero.attributeRank,0);assert.equal(hero.points,points);assert.notEqual(computerOrder(match,0)?.type,"learn");replay(match,4);report.cases.push("source-declared-no-attribute-rejects-learning-and-ai-without-claiming-Invoker-kit-readiness");
 }
 {
  const definition={...data.heroes.sven};delete definition.attributeAbility;const {match,hero}=fixture("sven",definition);learn(match);assert.equal(hero.attributeRank,1);replay(match,4);report.cases.push("legacy-fixture-with-absent-metadata-retains-existing-global-attribute-contract");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
