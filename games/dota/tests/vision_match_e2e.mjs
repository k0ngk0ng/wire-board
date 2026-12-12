import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const match=new DotaMatch(grid,data,"duel");
for(const actor of [0,1]){assert(match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1}));match.advance();}
const report={passed:false,cases:[]};
await mkdir(new URL("validation/vision/",base),{recursive:true});
await writeFile(new URL("validation/vision/rules.json",base),JSON.stringify(report));
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
const hero=match.hero(0),enemy=match.hero(1);
let pair;
for(let y=-2500;y<=2500&&!pair;y+=64)for(let x=-2500;x<=2500;x+=64){
 if(!match.nav.walkable(x,y)||!match.nav.walkable(x+384,y))continue;
 const low=worldPoint(x,y),high=worldPoint(x+384,y);
 if(match.vision.height(high.x,high.y)-match.vision.height(low.x,low.y)>=100){pair={low,high};break;}
}
assert(pair,"Original map must contain a walkable low/high vision fixture");
Object.assign(hero,pair.low);Object.assign(enemy,pair.high);
match.vision.update(match,true);
assert.equal(match.visibleTo(0,enemy),false,"Low ground must not reveal adjacent high ground");
report.cases.push("low-ground-blocked");
assert(match.visibleTo(1,hero),"High ground sees the lower side in the fixture");
report.cases.push("high-ground-to-low-ground");
const ward={...hero,id:match.nextId++,kind:"summoned",key:"o004",owner:hero.id,inventory:undefined,...pair.high};
match.units.set(ward.id,ward);match.vision.update(match,true);
assert(match.visibleTo(0,enemy));
ward.hp=0;match.vision.update(match,true);
assert.equal(match.visibleTo(0,enemy),false);
assert.equal(match.vision.stateAt(0,pair.high.x,pair.high.y),1);
report.cases.push("shared-vision-and-explored-memory");
const before=hero.mana;
hero.skills[0]=1;
assert.equal(match.canCast(hero,0,enemy),false);
assert.equal(hero.mana,before);
report.cases.push("hidden-target-invalid");
const checkpoint=match.checkpoint(),copy=new DotaMatch(grid,data,"duel");copy.restore(checkpoint);
assert.equal(copy.vision.stateAt(0,pair.high.x,pair.high.y),1);
assert.equal(copy.checksum(),match.checksum());
report.cases.push("restored-memory");
Object.assign(enemy,worldPoint(6000,6000));hero.order={type:"hold"};enemy.order={type:"hold"};
copy.restore(match.checkpoint());match.advance(20);copy.advance(20);
assert.equal(copy.checksum(),match.checksum());
report.cases.push("deterministic-vision-replay");
const record=match.reveal(hero,enemy,300,250);
assert(record);
copy.restore(JSON.parse(JSON.stringify(match.checkpoint())));
assert.equal(copy.checksum(),match.checksum());
for(let index=0;index<6;index++){
 match.advance();copy.advance();
 assert.equal(copy.checksum(),match.checksum());
}
assert(!match.reveals.includes(record));
report.cases.push("anonymous-reveal-checkpoint-and-expiry");
report.passed=true;report.pair=pair;report.visibility=match.vision.snapshot();
await writeFile(new URL("validation/vision/rules.json",base),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:true,cases:report.cases}));
