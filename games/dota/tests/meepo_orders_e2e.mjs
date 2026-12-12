import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {isRooted}from "../shared/status.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/meepo/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Meepo independent clone target orders and interruptions on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],orders:[]};
try{
 assert(heroes.includes("meepo")&&heroKit("meepo"),"Meepo is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.meepo;
 assert.equal(spec.id,"H00I");
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]};
 function submit(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  const op=decodeOperation(bytes);
  if(type.startsWith("unitAbility"))report.orders.push({type,bytes:bytes.byteLength,arg:op.arg,unit:op.unit,actor:op.actor});
  return match.apply(op);
 }
 function send(match,actor,type,fields={}){
  assert(submit(match,actor,type,fields));
  match.advance();
 }
 function fixture(skills=[0,0,0,0]){
  const match=new DotaMatch(grid,data,"duel",layout);
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","meepo","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(4),target=match.hero(5),ally=match.hero(0);
  for(const player of match.players){
   Object.assign(player,{level:18,points:17,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
   match.updateVitals(player);
   player.mana=player.maxMana;
   player.hp=player.maxHp=200000;
  }
  Object.assign(hero,worldPoint(-960,832),{skills});
  Object.assign(target,worldPoint(-660,832));
  Object.assign(ally,worldPoint(-800,832));
  hero.hp=hero.maxHp=match.stats(hero).hp;
  match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function replay(match,frames){
  const peer=new DotaMatch(grid,data,"duel",layout);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(peer.checksum(),match.checksum());
   report.replayFrames++;
  }
 }
 function copies(match,hero){
  return [...match.units.values()].filter(unit=>unit.key==="H00J"&&unit.ownerHeroId===hero.id&&!unit.illusion);
 }
 function addClone(match,hero){
  const previous=copies(match,hero).length;
  send(match,hero.actor,"learn",{arg:3});
  const units=copies(match,hero);
  assert.equal(units.length,previous+1);
  const unit=units.at(-1);
  unit.idleAggro=false;
  match.clearOrder(unit);
  return unit;
 }
 const {match,hero,target}=fixture([3,4,1,0]);
 const one=addClone(match,hero),two=addClone(match,hero);
 const descriptors=heroKit("meepo").ownedAbilities(match,hero,one);
 assert.deepEqual(descriptors.filter(value=>value.command<2).map(value=>[value.command,value.abilityId,value.target,value.rank]),[[0,"A0NB","point",3],[1,"A0N8","unit-or-point",4]]);
 assert(!heroKit("meepo").canOwnedTarget(match,hero,one,descriptors[0],target));
 assert(heroKit("meepo").canOwnedTarget(match,hero,one,descriptors[1],two));
 assert(!heroKit("meepo").canOwnedTarget(match,hero,one,descriptors[1],match.structures[0]));
 assert(!heroKit("meepo").canOwnedTarget(match,target,one,descriptors[1],two));
 assert(!heroKit("meepo").canOwnedTarget(match,hero,structuredClone(one),descriptors[1],two));
 assert(!heroKit("meepo").canOwnedTarget(match,hero,one,descriptors[1],structuredClone(two)));
 assert.deepEqual(heroKit("meepo").ownedAbilities(match,structuredClone(hero),one),[]);
 assert(!submit(match,0,"unitAbilityPoint",{unit:one.id,arg:0,x:-660,y:832}));
 const original=hero.mana,initial=one.mana;
 send(match,hero.actor,"unitAbilityPoint",{unit:one.id,arg:0,x:-660,y:832});
 replay(match,6);
 assert.equal(one.mana,initial-10000);
 assert.equal(one.cooldowns[0],match.frame+240);
 assert.equal(hero.cooldowns[0],0);
 assert.equal(two.cooldowns[0],0);
 assert.equal(hero.mana,original);
 replay(match,8);
 assert(isRooted(match,target));
 report.cases.push("authorized-unitAbilityPoint-cast-and-separate-owner-and-clone-cooldowns");
 Object.assign(one,worldPoint(-1400,850));
 Object.assign(two,worldPoint(-440,832));
 match.vision.update(match,true);
 const initialPosition=[two.x,two.y],secondMana=two.mana;
 send(match,hero.actor,"unitAbilityTarget",{unit:two.id,arg:1,target:one.id});
 assert(heroKit("meepo").ownedOrderBusy(match,hero,two));
 replay(match,12);
 send(match,hero.actor,"unitStop",{unit:two.id});
 two.idleAggro=false;
 replay(match,20);
 assert.deepEqual([two.x,two.y],initialPosition);
 assert(!heroKit("meepo").ownedOrderBusy(match,hero,two));
 assert.equal(two.mana,secondMana);
 assert.equal(two.cooldowns[1],0);
 send(match,hero.actor,"unitAbilityTarget",{unit:two.id,arg:1,target:one.id});
 send(match,hero.actor,"unitHold",{unit:two.id,queue:true});
 replay(match,28);
 assert.deepEqual([two.x,two.y],initialPosition);
 match.advance();
 assert.deepEqual([two.x,two.y],[one.x,one.y]);
 assert.equal(two.mana,secondMana-8000);
 assert.equal(two.cooldowns[1],match.frame+120);
 assert(!heroKit("meepo").ownedOrderBusy(match,hero,two));
 assert.equal(hero.cooldowns[1],0);
 report.cases.push("unitAbilityTarget-Poof-true-1500ms-release-stop-cancel-and-mana");
 Object.assign(hero,worldPoint(-360,832));
 send(match,hero.actor,"unitAbilityPoint",{unit:one.id,arg:1,x:-300,y:832});
 replay(match,30);
 assert.deepEqual([one.x,one.y],[hero.x,hero.y]);
 assert(match.events.some(value=>value.kind==="meepoPoof"&&value.source===one.id));
 report.cases.push("unit-or-point-second-command-also-accepts-ground-and-selects-nearest-copy");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("orders.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
