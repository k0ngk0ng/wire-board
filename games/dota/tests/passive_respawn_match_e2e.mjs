import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {spellTarget}from "../shared/ability-commands.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {ticks}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/passives/",base);
await mkdir(out,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={ruleVersion,passed:false,operations:0,replays:0,axe:[],roster:[],failures:[]};

function send(match,actor,type,arg=0,target=0){
 const packet=encodeOperation({actor,type,arg,target,frame:match.frame+1,sequence:match.sequences[actor]+1});
 assert(match.apply(decodeOperation(packet)));
 report.operations++;
}

function fixture(key){
 const match=new DotaMatch(grid,data,"duel");
 send(match,0,"pick",heroes.indexOf(key));
 send(match,1,"pick",heroes.indexOf(key==="sniper"?"sven":"sniper"));
 match.advance();
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0);
 Object.assign(hero,{level:16,gold:30000,points:16,idleAggro:false,order:{type:"hold"}});
 match.updateVitals(hero);
 match.hero(1).level=25;
 match.updateVitals(match.hero(1));
 return match;
}

function restore(match){
 const replay=new DotaMatch(grid,data,"duel");
 replay.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(replay.checksum(),match.checksum());
 report.replays++;
 return replay;
}

function revive(match,mode){
 const hero=match.hero(0);
 if(mode==="aegis"){
  hero.inventory[0]=match.itemRules.newEntry(Object.values(data.itemCatalog).find(item=>item.active?.type==="aegis").id,0);
  match.syncInventory(hero);
 }
 match.damage(match.hero(1),hero,hero.hp*10,"pure");
 assert.equal(hero.hp,0);
 if(hero.key==="axe")aura(match,false);
 if(mode==="buyback")send(match,0,"buyback");
 if(mode==="roster")hero.respawn=match.frame+20;
 const replay=mode==="roster"?null:restore(match);
 const deadline=hero.respawn+ticks(data.rules.heroRespawn.pollMs);
 while(match.frame<deadline&&hero.hp===0){
  match.advance();
  replay?.advance();
 }
 assert(hero.hp>0);
 if(replay)assert.equal(replay.checksum(),match.checksum());
 const event=match.events.findLast(e=>e.kind==="respawn"&&e.source===hero.id);
 assert.equal(event.frame,match.frame);
 assert.equal(Boolean(event.buyback),mode==="buyback");
 assert.equal(Boolean(event.reincarnation),mode==="aegis");
}

function aura(match,expected){
 const hero=match.hero(0);
 assert.equal(hasUnitAbility(match,hero,"B03P"),expected,"B03P");
 assert.equal(hero.skillState.buffs?.filter(id=>id==="B03P").length??0,Number(expected));
 assert.equal(heroVisuals(match).filter(v=>v.key==="axe:"+hero.id+":helixAura").length,Number(expected));
}

function windup(match,rank){
 const hero=match.hero(0),enemy=match.hero(1);
 for(const unit of [hero,enemy]){
  match.clearOrder(unit);
  Object.assign(unit,worldPoint(unit===hero?-960:-760,832),{idleAggro:false,order:{type:"hold"},nextAttack:0});
 }
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.seed=11;
 enemy.hp=enemy.maxHp;
 const hp=enemy.hp;
 send(match,1,"attack",0,hero.id);
 const replay=restore(match);
 match.advance();
 replay.advance();
 assert.equal(replay.checksum(),match.checksum());
 assert.equal(enemy.windup?.type,"attack");
 if(!rank){assert.equal(enemy.hp,hp);return 0;}
 assert.equal(hero.animationOverride?.sequence,"spin");
 assert.equal(hero.skillState.axe.helixUntil,match.frame+ticks([450,400,350,300][rank-1]));
 assert(enemy.hp<hp);
 return hp-enemy.hp;
}

function snapshot(match){
 const hero=match.hero(0),state=hero.skillState,stats=match.stats(hero);
 return {
  ranks:[...hero.skills],
  markers:[...new Set([hero,state].flatMap(record=>["buffs","nativeBuffs","abilities","nativeAbilities"].flatMap(key=>Array.isArray(record[key])?record[key]:Object.keys(record[key]??{}))))].sort(),
  levels:{...hero.nativeAbilityLevels,...state.nativeAbilityLevels},
  registrations:Object.keys(state[hero.key]??{}).filter(key=>/register/i.test(key)&&state[hero.key][key]===true).sort(),
  stats:Object.fromEntries(["manaRegen","armor100","speed","range","damageMin","damageMax","hpRegen"].map(key=>[key,stats[key]??null]))
 };
}

for(const key of heroes){
 try{
  const match=fixture(key),hero=match.hero(0),passives=[];
  for(const [slot,id]of data.heroes[key].abilities.entries()){
   if(spellTarget(match,hero,slot)!=="passive")continue;
   send(match,0,"learn",slot);
   match.advance();
   assert.equal(hero.skills[slot],1);
   passives.push(id);
  }
  match.advance(24);
  const before=snapshot(match);
  revive(match,"roster");
  match.advance(key==="visage"?ticks(data.abilities[data.heroes.visage.abilities[2]].restoreMs):24);
  const after=snapshot(match);
  report.roster.push({key,passives,before,after});
  assert.deepEqual(after,before);
 }catch(error){report.failures.push({key,error:error.stack});}
}
for(const mode of ["natural","buyback","aegis"])for(let rank=0;rank<=4;rank++){
 try{
  const match=fixture("axe"),hero=match.hero(0);
  for(let i=0;i<rank;i++){send(match,0,"learn",2);match.advance();}
  aura(match,rank>0);
  const regen=match.stats(hero).manaRegen,first=windup(match,rank);
  match.clearOrder(match.hero(1));
  if(rank)hero.skillState.axe.helixFailures=2;
  match.advance(12);
  revive(match,mode);
  aura(match,rank>0);
  if(rank)assert.equal(hero.skillState.axe.helixFailures,2);
  assert.equal(hero.points,16-rank);
  assert.equal(match.stats(hero).manaRegen,regen);
  assert.equal(windup(match,rank),first);
  if(rank){
   match.clearOrder(match.hero(1));
   match.advance(12);
   hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B03P");
   windup(match,0);
   match.clearOrder(match.hero(1));
   revive(match,"natural");
   aura(match,true);
   assert.equal(windup(match,rank),first);
  }
  report.axe.push({mode,rank,damage:first});
 }catch(error){report.failures.push({mode,rank,error:error.stack});}
}
report.passed=!report.failures.length&&report.roster.length===112&&report.axe.length===15;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({roster:report.roster.length,passives:report.roster.flatMap(entry=>entry.passives).length,axe:report.axe.length,failures:report.failures.length}));
assert(report.passed);
