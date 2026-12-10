import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/zeus/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual Zeus command/union-target/damage/vision/detection/checkpoint pipeline on original terrain; native timing profiles pending",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {zeusKit:kit}=await import("../shared/hero-kits/zeus.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("zeus")&&data.heroes.zeus,"Prepare the complete Zeus source candidate before these match cases");
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"zeus"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);let origin;
  for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64)if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+900,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
  assert(origin);Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target,point){const before=match.frame;send(match,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let i=0;i<100;i++){match.advance();const event=match.events.find(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;assert.equal(event.frame,before+1+ticks(data.heroes.zeus.castPointMs+(match.rank(hero,slot).castTimeMs??0)));return event.frame;}}assert.fail("The actual accepted Zeus cast must finish its declared simulation windup");}
 function creep(match,team,x,y){const value=baseUnit(match.nextId++,"creep",team,data.creeps[team===0?"sentinel":"scourge"].melee.id,[x,y],100000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextPath:100000,nextAttack:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 function restore(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]),count=data.abilities.A020.levels[rank-1].targets;target.hp=target.maxHp=10000000;
  for(let i=0;i<count;i++)creep(match,1,origin[0]+340-i%8,origin[1]+Math.floor(i/8)*2);match.vision.update(match,true);
  const mana=hero.mana,at=cast(match,hero,0,target);assert.equal(mana-hero.mana,[6500,7000,7500,8000][rank-1]);assert.equal(hero.cooldowns[0],at+35);
  const replay=restore(match);for(let i=0;i<300;i++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert.equal(match.events.filter(value=>value.kind==="impact"&&value.source===hero.id&&value.skill===0).length,count);assert.equal(hero.skillState.zeus.arcs.length,0);report.ranks.push({arcRank:rank,castFrame:at,hits:count});
 }
 report.cases.push("four-rank-command-real-a1fm-counts-explicit-timing-and-pending-chain-checkpoint");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]),hp=target.hp,mana=hero.mana;target.windup={type:"attack",at:1000};target.order={type:"cast"};
  const at=cast(match,hero,1,target);assert.equal(target.hp,hp);assert.equal(target.stunUntil,at+1);assert.equal(target.windup,null);assert.equal(target.order,null);assert.equal(mana-hero.mana,[7500,9500,11500,13500][rank-1]);
  const replay=restore(match);match.advance(4);replay.advance(4);assert.equal(target.hp,hp);match.advance();replay.advance();assert.equal(hp-target.hp,[100,175,275,350][rank-1]*75);assert.equal(match.checksum(),replay.checksum());assert(match.reveals.some(value=>value.ability==="A2WQ"&&value.until===at+90&&value.radius===750&&value.trueSightRadius===750));report.ranks.push({boltRank:rank,castFrame:at,stunUntil:at+1,damageFrame:at+5});
 }
 report.cases.push("four-rank-human-unit-bolt-simulation-cast10ms-stun250ms-damage-and-reveal-replay");
 {
  const {match,hero,target,origin}=fixture([0,1,0,0]),hp=target.hp;target.invisible=true;match.vision.update(match,true);assert(!match.visibleTo(hero.team,target));assert.equal(match.canCast(hero,1,target),false);
  const at=cast(match,hero,1,null,[origin[0],origin[1]]);assert.equal(target.stunUntil,at+1);match.advance(5);assert.equal(hp-target.hp,7500);assert(match.detectedTo(hero.team,target));match.vision.update(match,true);assert(match.visibleTo(hero.team,target));
  report.cases.push("actual-ground-cast350-selection-of-undetected-invisible-hero-and-public-true-sight");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([1,0,rank,0]);target.hp=Math.floor(target.maxHp/2);const hp=target.hp;const edge=creep(match,1,origin[0]+1225,origin[1]);edge.invisible=true;
  cast(match,hero,0,target);const percent=[500,700,900,1100][rank-1];assert.equal(hp-target.hp,Math.floor(Math.floor(hp*percent/10000)*75/100));assert.equal(edge.maxHp-edge.hp,Math.floor(edge.maxHp*percent/10000));
 }
 report.cases.push("four-rank-current-hp-static-field-source1225-not-tooltip1200-before-active-damage");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);Object.assign(target,worldPoint(5500,4500));match.vision.update(match,true);assert(!match.visibleTo(hero.team,target));const hp=target.hp;
  const at=cast(match,hero,3);assert.equal(hp-target.hp,[225,350,475][rank-1]*75);assert(match.reveals.some(value=>value.ability==="A29G"&&value.radius===1000&&value.trueSightRadius===900&&value.until===at+60));
  hero.hp=0;hero.respawn=match.frame+10000;const replay=restore(match);for(let i=0;i<60;i++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert(!match.reveals.some(value=>value.source===hero.id&&value.ability==="A29G"));
 }
 report.cases.push("three-rank-global-ordinary-fogged-heroes-and-reveal-survival-after-caster-death");
 {
  const {match,hero,target}=fixture([0,0,0,3]);Object.assign(target,worldPoint(5500,4500),{invisible:true});hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);const hp=target.hp;
  const original=JSON.stringify(data.abilities.A29G.levels[2]);assert.equal(match.rank(hero,3).damage,640);assert.equal(JSON.stringify(data.abilities.A29G.levels[2]),original);cast(match,hero,3);assert.equal(target.hp,hp);assert(match.detectedTo(hero.team,target));
  report.cases.push("real-scepter-rank-and-explicit-pending-existing-detection-wrath-profile");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
