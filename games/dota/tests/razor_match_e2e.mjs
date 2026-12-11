import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/razor/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual Razor pick/learn/cast/mana/cooldown/target/damage/checkpoint pipeline on original terrain; native profiles pending",nativeRuntimeObserved:false,cases:[],ranks:[],maxOperationBytes:0};
await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/razor/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("razor")&&data.heroes.razor,"Root must register Razor before building this complete candidate");
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function fixture(skills=[1,1,1,1],mode="duel"){
  const match=new DotaMatch(grid,data,mode);for(const [actor,key]of [[0,"razor"],[1,"sniper"]]){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);let origin;
  for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64)if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+720,y)){origin=[x,y];break;}
  assert(origin);Object.assign(hero,worldPoint(...origin),{level:25,skills:[0,0,0,0],points:25,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:25,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);
  for(let slot=0;slot<4;slot++)for(let n=0;n<skills[slot];n++){send(match,0,"learn",{arg:slot});match.advance();}hero.mana=hero.maxMana;match.vision.update(match,true);return {match,hero,target,origin};
 }
 function cast(match,hero,slot,target){send(match,hero.actor,"cast",{arg:slot,target:target?.id??0});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("The actual accepted Razor cast must complete its source-derived simulation windup");}
 function restore(match){const replay=new DotaMatch(grid,data,match.mode);replay.restore(match.checkpoint());return replay;}
 function creep(match,team,x,y,kind="creep"){const value=baseUnit(match.nextId++,kind,team,data.creeps[team===0?"sentinel":"scourge"].melee.id,[x,y],10000000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextPath:100000,nextAttack:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]);Object.assign(target,worldPoint(origin[0]+720,origin[1]));target.hp=target.maxHp=10000000;const mana=hero.mana,at=cast(match,hero,0);assert.equal(mana-hero.mana,12500);assert.equal(hero.cooldowns[0],at+ticks(14000));const replay=restore(match);for(let n=0;n<48;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(match.events.filter(value=>value.kind==="plasmaHit"&&value.target===target.id).length,2);report.ranks.push({fieldRank:rank,castFrame:at,hits:2});
 }
 report.cases.push("four-rank-real-learn-command-plasma-mana-cooldown-discrete-two-pass-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]),sourceMin=match.stats(hero).min,targetMin=match.stats(target).min,mana=hero.mana,at=cast(match,hero,1,target);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[1],at+ticks(25000));const replay=restore(match);for(let n=0;n<160;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(match.stats(hero).min-sourceMin,rank*56);assert.equal(targetMin-match.stats(target).min,rank*56);target.x=hero.x+700*256+1;replay.units.get(target.id).x=target.x;match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());assert.equal(hero.skillState.razor.links[0].active,false);match.advance(360);assert.equal(match.stats(hero).min,sourceMin);assert.equal(match.stats(target).min,targetMin);report.ranks.push({linkRank:rank,castFrame:at,transferred:rank*56});
 }
 report.cases.push("four-rank-real-unit-cast-steals-actual-attack-stats700-break-and18second-expiry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);assert.equal(hero.skillState.speedBonuses.find(value=>value.ability==="A1E6").moveBasisPoints,rank*400);target.mana=target.maxMana;target.skills=[0,0,0,1];match.updateVitals(target);const hp=target.hp;send(match,1,"cast",{arg:3,target:hero.id});let found=false;for(let n=0;n<200;n++){match.advance();if(match.events.some(value=>value.kind==="unstableCurrent")){found=true;break;}}assert(found);const replay=restore(match);for(let n=0;n<60;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert(target.hp<hp);assert(match.events.some(value=>value.kind==="unstableCurrentImpact"&&value.target===target.id&&value.damageSource!==hero.id&&value.amount>0));for(let n=0;n<340;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hero.skillState.razor.retaliationProxies.length,0);report.ranks.push({currentRank:rank,retaliation:true,proxyExpired:true});
 }
 report.cases.push("four-rank-native-aura-first-learning-registration-and-real-enemy-hero-targeted-spell-retaliation");
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]);target.hp=target.maxHp=10000000;if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);}const mana=hero.mana,at=cast(match,hero,3),armor=match.stats(target).armor100;assert.equal(mana-hero.mana,[10000,15000,20000][rank-1]);assert.equal(hero.cooldowns[3],at+ticks([80000,70000,60000][rank-1]));const replay=restore(match);for(let n=0;n<40;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}const strikes=match.events.filter(value=>value.kind==="stormStrike");assert.equal(strikes[0].evaluation,1);assert.equal(strikes[1].evaluation,(scepter?[11,9,7]:[14,12,10])[rank-1]);assert(match.stats(target).armor100<armor);assert(target.hp<target.maxHp);report.ranks.push({stormRank:rank,scepter,castFrame:at,strikes:strikes.length});
 }
 report.cases.push("three-rank-base-scepter-actual-costs-cooldowns-first-modulo-strikes-armor-physical-and-replay");
 {
  const {match,hero,target}=fixture([0,4,0,0]);target.level=1;match.updateVitals(target);cast(match,hero,1,target);match.advance(160);assert(match.stats(target).max<0);send(match,1,"attack",{target:hero.id});let shot;for(let n=0;n<40&&!shot;n++){match.advance();shot=match.effects.find(value=>value.kind==="attack"&&value.source===target.id&&value.target===hero.id);}assert(shot);assert.equal(shot.amount,0);const hp=hero.hp;match.advance(20);assert(hero.hp>=hp);report.cases.push("224-drained-victim-legal-basic-attack-clamps-negative-damage-at-zero");
 }
 {
  const {match,hero,target,origin}=fixture([0,0,0,1]),tower=[...match.units.values()].find(value=>value.kind==="structure"&&value.team===1&&value.role==="tower"&&value.tier===1&&match.blueprint(value).armorType==="fort");assert(tower&&!tower.invulnerable);Object.assign(tower,worldPoint(origin[0]+300,origin[1]),{hp:10000000,maxHp:10000000,idleAggro:false,order:{type:"hold"}});target.hp=target.maxHp=90000000;hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);match.vision.update(match,true);const armor=match.stats(tower).armor100;cast(match,hero,3);match.advance(6);assert.equal(match.events.find(value=>value.kind==="stormStrike").target,tower.id);const hp=tower.hp;match.advance();assert.equal(hp-tower.hp,Math.round(armorDamage(3750,armor)*50/100));assert.equal(match.stats(tower).armor100,armor);report.cases.push("scepter-actual-fort-structure-native-hero50percent-and-no-armor-reduction");
 }
 {
  const {match,hero,target,origin}=fixture([1,1,1,1]);const edge=creep(match,1,origin[0]+820,origin[1]),outside=creep(match,1,origin[0]+821,origin[1]);const edgeHp=edge.hp,outsideHp=outside.hp;cast(match,hero,0);match.advance(48);assert(edge.hp<edgeHp);assert.equal(outside.hp,outsideHp);assert.equal(match.canCast(hero,2),false);target.magicImmune=true;assert(match.canCast(hero,1,target));target.invulnerable=true;assert.equal(match.canCast(hero,1,target),false);report.cases.push("real-source820-plasma-boundary-passive-cannot-cast-physical-link-immunity-versus-invulnerability");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
