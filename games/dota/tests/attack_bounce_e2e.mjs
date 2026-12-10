import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {baseUnit,armorDamage}from "../shared/combat-rules.mjs";
import {launchAttackBounce}from "../shared/attack-projectiles.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),match=new DotaMatch(grid,data,"duel");
for(const actor of [0,1]){assert(match.apply({actor,type:"pick",arg:1-actor,sequence:1,frame:match.frame+1}));match.advance();}
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
const source=match.hero(0),previous=match.hero(1),definition=data.creeps.scourge.melee;
Object.assign(source,worldPoint(0,0),{skills:[0,4,0,0],idleAggro:false,order:{type:"hold"}});
Object.assign(previous,worldPoint(100,0),{idleAggro:false,order:{type:"hold"}});
const target=baseUnit(match.nextId++,"creep",1,definition.id,[400,0],1000);
Object.assign(target,{role:"melee",lane:"middle",order:{type:"hold"},nextAttack:100000,nextPath:100000});match.units.set(target.id,target);
const metadata={serial:1,index:1,visited:[previous.id]},seed=match.seed,hp=target.hp;
assert.throws(()=>launchAttackBounce(match,source,previous,null,{amount:10000},{damageBasisPoints:6500,speed:900}),/target/i);
const shot=launchAttackBounce(match,source,previous,target,{amount:10000},{damageBasisPoints:6500,speed:900,bounce:metadata});
assert.equal(shot.amount,6500);assert.equal(shot.kind,"attack");assert.equal(shot.secondary,true);
assert.equal(shot.x,previous.x);assert.equal(shot.y,previous.y);assert.equal(shot.at,match.frame+7);assert.equal(shot.launchZ,data.heroes.sven.weaponVisual.impactZ);
assert.deepEqual(shot.bounce,metadata);assert.equal(match.seed,seed);
const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());
assert.equal(match.checksum(),restored.checksum());
for(const field of ["secondary","launchZ","bounce"]){
 const changed=new DotaMatch(grid,data,"duel");changed.restore(match.checkpoint());
 if(field==="secondary")changed.effects[0].secondary=false;
 else if(field==="bounce")changed.effects[0].bounce.index++;
 else changed.effects[0].launchZ++;
 assert.notEqual(match.checksum(),changed.checksum(),field);
}
match.advance(6);restored.advance(6);assert.equal(target.hp,hp);assert.equal(match.checksum(),restored.checksum());
match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());
assert.equal(hp-target.hp,armorDamage(6500,match.stats(target).armor100));assert.equal(target.slowUntil,0);assert.equal(target.attackSlowUntil??0,0);
assert(match.events.some(event=>event.kind==="attackImpact"&&event.source===source.id&&event.target===target.id));
const output=new URL("validation/hero-kits/",base);await mkdir(output,{recursive:true});
const report={passed:true,scope:"Common real physical attack bounce stage, not native mbounce target/miss parity",rawDamageHundredths:6500,damageHundredths:hp-target.hp,arrivalFrame:match.frame,checksum:match.checksum()};
await writeFile(new URL("attack-bounce.json",output),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
