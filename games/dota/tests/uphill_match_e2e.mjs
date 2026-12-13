import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const output=new URL(process.argv.includes("--headshot")?"validation/sniper-63/headshot/uphill/":"validation/uphill/",base);await mkdir(output,{recursive:true});
const report={passed:false,cases:[],samples:0,misses:0};
await writeFile(new URL("rules.json",output),JSON.stringify(report));

function fixture(){
 const match=new DotaMatch(grid,data,"duel");
 for(const [actor,arg]of [[0,1],[1,0]]){assert(match.apply({type:"pick",actor,arg,sequence:1,frame:match.frame+1}));match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 let points;
 for(let y=-2500;y<=2500&&!points;y+=64)for(let x=-2500;x<=2500;x+=64){
  if(!match.nav.walkable(x,y)||!match.nav.walkable(x+128,y))continue;
  const low=worldPoint(x,y),high=worldPoint(x+128,y);
  const column=Math.floor((x-data.vision.origin[0])/128),row=Math.floor((y-data.vision.origin[1])/128),other=Math.floor((x+128-data.vision.origin[0])/128);
  if(data.vision.cornerLevels[row*data.vision.cornerWidth+other]>data.vision.cornerLevels[row*data.vision.cornerWidth+column]){points={low,high};break;}
 }
 assert(points,"Original map must provide a walkable low/high attack fixture");
 const source=match.hero(0),target=match.hero(1);
 Object.assign(source,points.low,{idleAggro:false,order:{type:"hold"},skills:[0,0,0,0]});
 Object.assign(target,points.high,{idleAggro:false,order:{type:"hold"},hp:1000000,maxHp:1000000});
 const ward=baseUnit(match.nextId++,"summoned",0,"o004",[target.x/256,target.y/256],100);
 match.units.set(ward.id,ward);match.vision.update(match,true);
 assert(match.visibleTo(0,target));
 return {match,source,target,points};
}

function seedFor(roll,headshot=false){
 for(let seed=0;seed<1000000;seed++){
  const first=(Math.imul(seed,1664525)+1013904223)>>>0,second=(Math.imul(first,1664525)+1013904223)>>>0;
  const value=headshot?(Math.imul(second,1664525)+1013904223)>>>0:second;
  if((!headshot||(first&8388607)<3355444)&&1+value%10000===roll)return seed;
 }
 throw Error("Boundary seed not found");
}

function windup(f,seed){
 const {match,source,target}=f;
 assert(match.apply({type:"learn",arg:1,actor:0,sequence:2,frame:match.frame+1}));match.advance();
 assert.equal(source.skills[1],1);
 match.seed=seed;
 const bytes=encodeOperation({type:"attack",actor:0,sequence:3,frame:match.frame+1,target:target.id});
 assert(match.apply(decodeOperation(bytes)));
 for(let i=0;i<30&&!match.effects.some(e=>e.kind==="attack");i++)match.advance();
 assert.equal(source.skillState.headshot.watches.length,1);
 return match.effects.find(e=>e.kind==="attack");
}

try{
 const first=fixture(),missSeed=seedFor(2500),hitSeed=seedFor(2501);
 const headshotMissSeed=seedFor(2500,true),headshotHitSeed=seedFor(2501,true);
 const shot=windup(first,headshotMissSeed),hp=first.target.hp;
 assert.equal(shot.miss,true);assert.equal(first.target.hp,hp);
 const restored=new DotaMatch(grid,data,"duel");restored.restore(first.match.checkpoint());
 while(first.match.frame<shot.at){first.match.advance();restored.advance();assert.equal(first.match.checksum(),restored.checksum());}
 assert.equal(first.target.hp,hp);assert.equal(first.target.slowUntil,0);
 assert(first.match.events.some(e=>e.kind==="miss"&&e.source===first.source.id&&e.target===first.target.id));
 assert(!first.target.skillState.slows?.some(entry=>entry.buff==="B0HD"));
 assert.equal(first.source.skillState.headshot.watches.length,1);
 const until=first.source.skillState.headshot.watches[0].until;
 first.source.nextAttack=until+1;first.match.advance(until-first.match.frame);
 assert.equal(first.source.skillState.headshot.watches.length,0);
 const legal=fixture(),hit=windup(legal,headshotHitSeed);assert.equal(hit.miss,false);
 legal.match.advance(hit.at-legal.match.frame);
 assert(legal.target.skillState.slows.some(entry=>entry.buff==="B0HD"));
 assert.equal(legal.source.skillState.headshot.watches.length,0);
 report.cases.push("headshot-watch-is-independent-of-uphill-miss","headshot-on-valid-projectile");
 report.cases.push("actual-command-windup-projectile-miss-without-damage-or-headshot","midflight-checkpoint-replay");
 const second=fixture();second.match.seed=hitSeed;second.match.launchAttack(second.source,second.target);
 assert.equal(second.match.effects[0].miss,false);
 const deadline=second.match.effects[0].at;second.match.advance(deadline-second.match.frame);assert(second.target.hp<1000000);
 report.cases.push("2500-inclusive-and-2501-exclusive-boundary");
 const blink=fixture(),item=Object.values(data.itemCatalog).find(value=>value.active?.type==="blink");
 assert(item);blink.target.inventory[0]=blink.match.itemRules.newEntry(item.id,0);blink.match.syncInventory(blink.target);
 blink.match.seed=missSeed;blink.match.launchAttack(blink.source,blink.target);
 assert.equal(blink.match.effects[0].miss,true);
 const landing={x:Math.round(blink.source.x/256)-16,y:Math.round(blink.source.y/256)};
 assert(blink.match.nav.walkable(landing.x,landing.y));
 assert(blink.match.apply({type:"usePoint",actor:1,arg:0,sequence:2,frame:blink.match.frame+1,...landing}));
 blink.match.advance(blink.match.effects[0].at-blink.match.frame);
 assert.equal(blink.target.x,landing.x*256);assert.equal(blink.target.hp,1000000);
 assert(blink.match.events.some(event=>event.kind==="miss"));
 report.cases.push("blink-to-low-ground-does-not-reroll-an-inflight-attack");
 const edge=fixture();Object.assign(edge.target,edge.points.low);edge.target.x+=256*16;
 edge.match.seed=missSeed;edge.match.launchAttack(edge.source,edge.target);assert.equal(edge.match.effects[0].miss,false);
 Object.assign(edge.source,edge.points.high);Object.assign(edge.target,edge.points.low);edge.match.effects=[];
 edge.match.seed=missSeed;edge.match.launchAttack(edge.source,edge.target);assert.equal(edge.match.effects[0].miss,false);
 report.cases.push("same-cliff-and-high-to-low-never-use-uphill-roll");
 const melee=fixture();melee.source.key="sven";melee.source.skills=[0,0,0,0];
 const before=melee.target.hp;melee.match.seed=missSeed;melee.match.launchAttack(melee.source,melee.target);
 assert(!melee.match.events.some(e=>e.kind==="miss"));assert(melee.target.hp<before);
 const air=fixture(),flying=Object.entries(data.summonedUnits).find(([,unit])=>unit.movementType==="fly");
 assert(flying,"Original flying courier must be available");
 const target=baseUnit(air.match.nextId++,"summoned",1,flying[0],[air.target.x/256,air.target.y/256],flying[1].hp);
 air.match.units.set(target.id,target);air.match.seed=missSeed;air.match.launchAttack(air.source,target);
 assert.equal(air.match.effects[0].miss,false);
 report.cases.push("melee-exemption-and-air-target-exemption");
 const sample=fixture(),checkpoint=sample.match.checkpoint();
 for(let seed=0;seed<2000;seed++){
  sample.match.restore(checkpoint);sample.match.seed=seed;
  sample.match.launchAttack(sample.match.hero(0),sample.match.hero(1));
  report.samples++;if(sample.match.effects[0].miss)report.misses++;
 }
 assert(report.misses>=450&&report.misses<=550);
 report.cases.push("deterministic-two-thousand-shot-probability-sample");
 report.boundaries={missSeed,hitSeed,headshotMissSeed,headshotHitSeed};report.points=first.points;report.passed=true;
}finally{
 await writeFile(new URL("rules.json",output),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
