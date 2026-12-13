import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/lich/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Real DotaMatch command pipeline on original terrain with isolated Lich skill fixtures",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {lichKit:kit}=await import("../shared/hero-kits/lich.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("lich")&&data.heroes.lich,"The complete Lich kit must be prepared in the candidate registry");
 function fixture(skills=[1,1,1,1],easy=false){
  const match=new DotaMatch(grid,data,"duel",{easy});
  for(const [actor,key]of [[0,"lich"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1);let origin;
  for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64)if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+900,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
  assert(origin);Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
  match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){
  send(match,0,"cast",{arg:slot,target:target.id});
  for(let i=0;i<100;i++){match.advance();const event=match.events.find(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}
  assert.fail("The actual accepted Lich cast must finish");
 }
 function creep(match,team,point){const definition=data.creeps[team===0?"sentinel":"scourge"].melee;const value=baseUnit(match.nextId++,"creep",team,definition.id,point,1000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextAttack:100000,nextPath:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 function restored(match){const replay=new DotaMatch(grid,data,"duel");replay.restore(match.checkpoint());return replay;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]);const edge=creep(match,1,[origin[0]+550,origin[1]]),outside=creep(match,1,[origin[0]+550,origin[1]]);outside.x++;
  const hp=target.hp,edgeHp=edge.hp,outHp=outside.hp,mana=hero.mana;const at=cast(match,hero,0,target),level=data.abilities.A07F.levels[rank-1];
  assert.equal(hp-target.hp,Math.floor((level.targetDamage+level.novaDamage)*75));assert.equal(edgeHp-edge.hp,level.novaDamage*100);assert.equal(outside.hp,outHp);assert.equal(mana-hero.mana,level.mana*100);assert.equal(hero.cooldowns[0],at+160);
  assert(target.skillState.slows.some(value=>value.buff==="Bfro"&&value.until===at+80));const replay=restored(match);for(let i=0;i<80;i++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert(!target.skillState.slows.some(value=>value.buff==="Bfro"));report.ranks.push({novaRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-command-nova-primary-area-exact-boundary-mana-cooldown-cold-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]),ally=creep(match,0,[origin[0]+100,origin[1]]),before=match.stats(ally).armor100;
  const at=cast(match,hero,1,ally),entry=ally.skillState.armorBonuses[0];assert.equal(match.stats(ally).armor100-before,[300,500,700,900][rank-1]);assert.equal(entry.until,at+820);
  target.nextAttack=match.frame;match.attack(target,ally,match.stats(target));match.clearOrder(target);target.idleAggro=false;
  assert(target.skillState.slows.some(value=>value.buff==="B0GV"&&value.moveBasisPoints===3000&&value.attackBasisPoints===2000));
  const replay=restored(match);while(match.frame<entry.until){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert.equal(match.stats(ally).armor100,before);report.ranks.push({armorRank:rank,castFrame:at,removeFrame:entry.until});
 }
 report.cases.push("four-rank-common-armor-stats-retaliation-windup-and-strict-poll-removal-replay");
 for(const easy of [false,true])for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,0,rank,0],easy),victim=creep(match,0,[origin[0]+100,origin[1]]);victim.hp=10000;hero.mana=10000;
  const xp=[hero.xp,target.xp],gold=hero.gold,denies=hero.denies,lastHits=hero.lastHits,mana=hero.mana;const at=cast(match,hero,2,victim);
  assert.equal(hero.mana,mana-2500+[2500,4000,5500,7000][rank-1]);assert.equal(victim.hp,0);assert.equal(hero.xp-xp[0],data.creeps.sentinel.melee.experience);assert.equal(target.xp-xp[1],data.creeps.sentinel.melee.experience);assert.equal(hero.gold,gold);assert.equal(hero.denies,denies);assert.equal(hero.lastHits,lastHits);
  assert(match.events.some(value=>value.kind==="death"&&value.target===victim.id&&value.noRewards));report.ranks.push({ritualRank:rank,castFrame:at,easy,experience:hero.xp-xp[0]});
 }
 report.cases.push("four-rank-command-current-hp-sacrifice-common-kill-no-reward-and-two-sided-xp");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target,origin}=fixture([0,0,0,rank]),second=creep(match,1,[origin[0]+340,origin[1]]);second.hp=second.maxHp=target.hp=target.maxHp=10000000;match.vision.update(match,true);assert(match.visibleTo(hero.team,second));
  cast(match,hero,3,target);match.advance();const replay=restored(match),visuals=kit.visuals(match,hero),checksum=match.checksum();assert(visuals.some(value=>value.kind==="projectile"));assert.equal(match.checksum(),checksum);
  for(let i=0;i<240;i++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert.equal(match.events.filter(value=>value.kind==="impact"&&value.source===hero.id&&value.skill===3).length,11,JSON.stringify({frame:match.frame,hero:[hero.x,hero.y],target:[target.x,target.y,target.hp],second:[second.x,second.y,second.hp],visible:match.visibleTo(hero.team,second),definition:match.blueprint(second),events:match.events.filter(value=>value.kind==="impact")}));assert.equal(hero.skillState.lich.chains.length,0);
 }
 report.cases.push("three-rank-chain20ms-state-flight-eleven-impacts-and-checkpoint-replay");
 {
  const {match,hero,target,origin}=fixture([0,0,0,1]),second=creep(match,1,[origin[0]+340,origin[1]]);second.hp=second.maxHp=target.hp=target.maxHp=10000000;match.vision.update(match,true);assert(match.visibleTo(hero.team,second));
  const item="I0AY";assert(data.itemCatalog[item]);hero.inventory[0]=match.itemRules.newEntry(item,0);match.syncInventory(hero);match.updateVitals(hero);
  const baseRank=JSON.stringify(data.abilities.A05T.levels[0]);assert.equal(match.rank(hero,3).castRange,850);assert.equal(match.rank(hero,3).damage,370);assert.equal(JSON.stringify(data.abilities.A05T.levels[0]),baseRank);
  cast(match,hero,3,target);hero.inventory[0]=null;match.syncInventory(hero);match.advance(240);assert(match.events.filter(value=>value.kind==="impact"&&value.skill===3).length>11);assert.equal(hero.skillState.lich.chains[0].limit,100000);
  report.cases.push("real-inventory-scepter-modify-rank-and-captured-upgrade-after-drop");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
