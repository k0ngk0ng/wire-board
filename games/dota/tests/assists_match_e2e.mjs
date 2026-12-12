import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/assists/",base);
await mkdir(out,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,1,0]});
const report={passed:false,ruleVersion,cases:[]};
function fixture(){
 const match=create();
 for(const [actor,key]of ["sven","sniper","lina","lion","lich"].entries()){
  const op=decodeOperation(encodeOperation({actor,type:"pick",arg:heroes.indexOf(key),frame:1,sequence:1}));
  assert(match.apply(op));
 }
 match.advance();
 for(const unit of match.units.values()){
  if(unit.kind!=="hero")unit.hp=0;
  else Object.assign(unit,{order:{type:"hold"},idleAggro:false,nextAttack:999999,hp:500000,maxHp:500000});
 }
 return match;
}
for(const [age,credit]of [[0,1],[299,1],[300,0],[301,0]]){
 const match=fixture(),[killer,target,a,b,c]=match.players;
 match.damage(a,target,100,"pure");
 match.damage(a,target,100,"pure");
 const pet=match.spawnSummoned(c,data.creeps.sentinel.melee,[-960,832],{controllable:true});
 match.damage(pet,target,100,"pure");
 match.damage(b,killer,100,"pure");
 const restored=create();
 restored.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 for(const game of [match,restored]){
  game.advance(age);
  game.damage(game.hero(0),game.hero(1),1000000,"pure");
  assert.deepEqual(game.players.map(unit=>unit.assists),[0,0,credit,0,credit]);
  assert.equal(game.hero(0).kills,1);
 }
 assert.equal(match.checksum(),restored.checksum());
 report.cases.push({age,credit,checksum:match.checksum()});
}
for(const [count,credit]of [[199,1],[200,0]]){
 const match=fixture(),[killer,target,helper]=match.players;
 match.damage(helper,target,1,"pure");
 for(let i=0;i<count;i++)match.damage(killer,target,1,"pure");
 match.damage(killer,target,1000000,"pure");
 assert.equal(helper.assists,credit);
 report.cases.push({count,credit});
}
for(const index of [1,3]){
 const match=fixture(),target=match.hero(1);
 match.damage(match.hero(2),target,100,"pure");
 match.damage(match.hero(index),target,1000000,"pure");
 assert(match.players.every(value=>value.assists===0));
 report.cases.push({alliedKiller:index});
}
report.passed=true;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
