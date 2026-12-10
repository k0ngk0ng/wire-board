import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {launchSpellProjectile}from "../shared/spell-projectiles.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),match=new DotaMatch(grid,data,"duel");
for(const actor of [0,1]){match.apply({type:"pick",actor,arg:actor,sequence:1,frame:match.frame+1});match.advance();}
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
const source=match.hero(0),target=match.hero(1);
Object.assign(source,worldPoint(0,0),{skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});
Object.assign(target,worldPoint(400,0),{idleAggro:false,order:{type:"hold"}});
const mana=source.mana,cooldowns=[...source.cooldowns],hp=target.hp,begin=match.frame;
assert.throws(()=>launchSpellProjectile(match,source,{arg:0,target:999999},match.rank(source,0)),/target/i);
const shot=launchSpellProjectile(match,source,{arg:0,target:target.id},match.rank(source,0),{speed:1000,amount:10000});
assert.equal(shot.at,begin+8);assert.equal(shot.amount,10000);assert.equal(shot.source,source.id);assert.equal(shot.target,target.id);
assert.equal(source.mana,mana);assert.deepEqual(source.cooldowns,cooldowns);
const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());
match.advance(7);peer.advance(7);assert.equal(match.checksum(),peer.checksum());assert.equal(target.hp,hp);
match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());assert.equal(target.hp,hp-7500);
const output=new URL("validation/hero-kits/",base);await mkdir(output,{recursive:true});
const report={passed:true,scope:"Accepted projectile stage in the actual match; admission tested separately",arrivalFrame:shot.at,damageHundredths:7500,maxCoordinateScale:256,checksum:match.checksum()};
await writeFile(new URL("projectile.json",output),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));
