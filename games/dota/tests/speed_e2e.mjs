import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),output=new URL("validation/hero-kits/",base);await mkdir(output,{recursive:true});
const match=new DotaMatch(grid,data,"duel");for(const actor of [0,1]){assert(match.pick(actor,actor));match.hero(actor).idleAggro=false;}
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
const hero=match.hero(0),initial=match.stats(hero),until=match.frame+20;
const bonus={source:hero.id,ability:"fixture",stackGroup:"native",until,moveBasisPoints:4000,attackBasisPoints:4000};
hero.skillState.speedBonuses=[bonus,{...bonus,source:2,moveBasisPoints:2000,attackBasisPoints:2000}];
const accelerated=match.stats(hero);assert.equal(accelerated.speed,Math.min(522,Math.round(data.heroes.sven.moveSpeed*14000/10000)));
assert.equal(accelerated.interval,Math.max(2,Math.ceil(Math.round(data.heroes.sven.baseAttackTimeMs*10000/(10000+initial.AGI*100+4000))/50)));
hero.skillState.speedBonuses.push({...bonus,stackGroup:"independent",moveBasisPoints:1200,attackBasisPoints:0});
hero.skillState.slows=[{source:2,ability:"fixture",stackGroup:"slow",until,moveBasisPoints:2000,attackBasisPoints:0}];
assert.equal(match.stats(hero).speed,Math.min(522,Math.max(100,Math.floor(Math.round(data.heroes.sven.moveSpeed*15200/10000)*8000/10000))));
hero.skillState.slows=[];hero.skillState.speedBonuses.push({...bonus,stackGroup:"cap",moveBasisPoints:60000,attackBasisPoints:0});assert.equal(match.stats(hero).speed,522);
hero.skillState.speedBonuses.pop();
const definition=data.creeps.sentinel.melee,creep=baseUnit(match.nextId++,"creep",0,definition.id,[0,0],definition.hp);Object.assign(creep,{role:"melee",lane:"middle",warcryUntil:until,warcryArmor:4,skillState:{speedBonuses:[bonus]},order:{type:"hold"},nextAttack:100000,nextPath:100000});match.units.set(creep.id,creep);
assert.equal(match.stats(creep).speed,Math.min(522,Math.round(definition.moveSpeed*15200/10000)));assert.equal(match.stats(creep).interval,Math.ceil(Math.round(definition.attackTimeMs*10000/14000)/50));
const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());
for(let frame=1;frame<=20;frame++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}
assert.equal(match.stats(hero).speed,initial.speed);assert.equal(match.stats(creep).speed,definition.moveSpeed);
const report={passed:true,cases:["strongest-same-native-group","independent-positive-ms-and-ias","slow-composition-and-native-cap","allied-creep-warcry-and-speed","exact-deadline-and-checkpoint"],scope:"Declared positive-speed composition on real match units; native stacking edge cases separately bounded",checksum:match.checksum()};
await writeFile(new URL("speed.json",output),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
