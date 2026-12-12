import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {speedModifiers,slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/beastmaster/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Controlled Quilbeast crossing Enchantress and Chen ownership on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],changes:[]};
try{
 assert(heroes.includes("beastmaster")&&heroKit("beastmaster"),"Beastmaster is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.beastmaster;
 assert.equal(spec.id,"H00D");
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]};
 function submit(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  return match.apply(decodeOperation(bytes));
 }
 function send(match,actor,type,fields={}){
  assert(submit(match,actor,type,fields));
  match.advance();
 }
 function fixture(skills=[0,0,0,0]){
  const match=new DotaMatch(grid,data,"duel",layout);
  for(const [actor,key]of ["chen","lich","warlock","crystalMaiden","beastmaster","enchantress","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(4),target=match.hero(5),ally=match.hero(0);
  for(const player of match.players){
   Object.assign(player,{level:16,points:15,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
   match.updateVitals(player);
   player.mana=player.maxMana;
   player.hp=player.maxHp=200000;
  }
  Object.assign(hero,worldPoint(-960,832),{skills});
  Object.assign(target,worldPoint(-660,832));
  Object.assign(ally,worldPoint(-800,832));
  match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function cast(match,hero,slot,target=null,point=null){
  const before=match.eventId;
  hero.mana=hero.maxMana;
  const initial=hero.mana,rank=match.rank(hero,slot);
  send(match,hero.actor,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...point});
  for(let i=0;i<120;i++){
   const event=match.events.find(entry=>entry.n>before&&entry.kind==="cast"&&entry.skill===slot&&entry.source===hero.id);
   if(event){
    assert.equal(initial-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
    match.clearOrder(hero);
    hero.idleAggro=false;
    return event.frame;
   }
   match.advance();
  }
  assert.fail("No cast for slot "+slot);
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
 function summoned(match,key){
  return [...match.units.values()].filter(value=>value.hp>0&&value.kind==="summoned"&&value.key===key);
 }
 assert(data.heroes.chen&&data.heroes.enchantress&&heroKit("chen")&&heroKit("enchantress"));
 const {match,hero,target,ally}=fixture([0,4,4,0]);
 target.skills=[0,4,0,0];
 ally.skills=[0,0,4,0];
 cast(match,hero,5);
 const boar=summoned(match,"n0NU")[0];
 assert(boar&&boar.ownerActor===hero.actor);
 boar.idleAggro=false;
 match.clearOrder(boar);
 replay(match,1);
 assert.equal(speedModifiers(boar,match.frame).attack,4500);
 const initial=boar.id;
 function order(holder,previous,victim,expectedAura){
  assert.equal(match.units.get(initial),boar);
  assert.equal(boar.ownerActor,holder.actor);
  assert.equal(boar.team,holder.team);
  assert.equal(boar.playerColor,holder.playerColor);
  assert(hasUnitAbility(match,boar,"A0OQ"));
  assert(!submit(match,previous.actor,"unitAttack",{unit:initial,target:victim.id}));
  assert(!submit(match,previous.actor,"unitMove",{unit:initial,x:-700,y:832}));
  send(match,holder.actor,"unitAttack",{unit:initial,target:victim.id});
  assert.equal(speedModifiers(boar,match.frame).attack,expectedAura);
  for(let i=0;i<50&&!match.effects.some(value=>value.source===initial&&value.target===victim.id);i++)match.advance();
  const missile=match.effects.find(value=>value.source===initial&&value.target===victim.id);
  assert.equal(missile?.projectile.model,data.abilities.A2U5.summons[3].projectile);
  match.clearOrder(boar);
  boar.idleAggro=false;
  replay(match,missile.at-match.frame);
  assert(hasUnitAbility(match,victim,"B06Z"));
  assert.deepEqual(slowModifiers(victim,match.frame),{attack:4000,movement:[4000]});
  report.changes.push({frame:match.frame,id:initial,actor:holder.actor,team:holder.team,victim:victim.id,attackBonus:expectedAura,poison:4000});
 }
 const changed=cast(match,target,1,boar);
 assert.equal(boar.expires,changed+1600);
 order(target,hero,ally,0);
 const hp=boar.maxHp;
 cast(match,ally,2,boar);
 assert.equal(boar.maxHp,hp+30000);
 order(ally,target,target,4500);
 replay(match,60);
 assert(!hasUnitAbility(match,ally,"B06Z")&&!hasUnitAbility(match,target,"B06Z"));
 report.cases.push("two-cross-team-possession-changes-preserve-native-poison-and-original-unit-id-revoke-previous-actor-access");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("ownership.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
