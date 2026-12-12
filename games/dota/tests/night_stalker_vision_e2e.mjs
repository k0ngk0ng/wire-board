import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {solarTimeAt}from "../shared/solar-clock.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/night-stalker/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const bytes=await readFile(new URL("assets/combat.json",base));
const data=JSON.parse(bytes),playerTeams=[1,0,1],actor=2;
const report={passed:false,ruleVersion,heroCount:Object.keys(data.heroes).length,combatSha256:createHash("sha256").update(bytes).digest("hex"),playerTeams,cases:[],failures:[],observations:[],replayFrames:0,maxOperationBytes:0,nativeRuntimeObserved:false};

function run(name,fn){
 try{fn();report.cases.push(name);}
 catch(error){report.failures.push({name,error:String(error),stack:error.stack});}
}

function send(match,seat,type,fields={}){
 const message=encodeOperation({actor:seat,type,...fields,frame:match.frame+1,sequence:match.sequences[seat]+1});
 report.maxOperationBytes=Math.max(report.maxOperationBytes,message.byteLength);
 assert(match.apply(decodeOperation(message)));
 match.advance();
}

function replay(match,frames){
 assert(Number.isSafeInteger(frames)&&frames>=0);
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(match.checksum(),peer.checksum());
 for(let index=0;index<frames;index++){
  match.advance();peer.advance();
  assert.equal(match.checksum(),peer.checksum());
  assert.equal(match.visibleTo(1,match.hero(1)),peer.visibleTo(1,peer.hero(1)));
  report.replayFrames++;
 }
}

function fixture(elapsed,high=true){
 const match=new DotaMatch(grid,data,"duel",{playerTeams});
 for(const [seat,key]of ["sven","sniper","nightStalker"].entries()){
  assert(heroes.includes(key));
  send(match,seat,"pick",{arg:heroes.indexOf(key)});
 }
 const ally=match.hero(0),target=match.hero(1),hero=match.hero(actor);
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 match.frame=match.started+elapsed;
 for(const unit of [ally,target,hero])Object.assign(unit,{order:{type:"hold"},idleAggro:false,nextAttack:100000});
 Object.assign(hero,worldPoint(-992,800),{points:4,level:6});
 Object.assign(target,high?worldPoint(-2336,32):worldPoint(-2528,480));
 assert.equal(hero.team,ally.team);
 assert.equal(match.vision.canSee(hero,target,1800,false),!high);
 assert(match.vision.canSee(hero,target,1800,true));
 if(high)assert(match.vision.height(target.x,target.y)>match.vision.height(hero.x,hero.y));
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 return {match,hero,target,ally};
}

function pickup(match,hero){
 const drop={id:match.nextId++,itemId:"I0AY",charges:0,x:hero.x,y:hero.y};
 match.drops.push(drop);
 send(match,actor,"pickup",{target:drop.id});
 assert(hero.inventory.some(entry=>entry?.id==="I0IL"));
 assert(hero.bag.includes(match.itemIds.indexOf("I0IL")));
}

function proxy(match,hero){
 const rows=match.reveals.filter(entry=>entry.proxyType==="o01A"&&entry.source===hero.id);
 assert(rows.length<=1);
 return rows[0];
}

function observe(match,visible,label){
 const hero=match.hero(actor),target=match.hero(1),entry=proxy(match,hero);
 const current={label,elapsed:match.frame-match.started,solarTime:solarTimeAt(match),sight:match.sight(hero),fly:entry?.radius??0,fog:match.vision.stateAt(hero.team,target.x,target.y),seen:match.visibleTo(match.hero(0).team,target)};
 report.observations.push(current);
 assert.equal(current.fog===2,visible,label+" fog");
 assert.equal(current.seen,visible,label+" target");
}

run("local fog refresh counter tracks recalculation and restoration without entering authoritative bytes",()=>{
 const {match}=fixture(4900);
 const previous=match.vision.visualRevision,checksum=match.checksum(),checkpoint=JSON.stringify(match.checkpoint());
 assert(Number.isSafeInteger(previous));
 assert(!Object.hasOwn(match.vision.snapshot(),"visualRevision"));
 match.vision.update(match);
 assert.equal(match.vision.visualRevision,previous);
 match.vision.update(match,true);
 assert.equal(match.vision.visualRevision,previous+1);
 assert.equal(match.checksum(),checksum);
 assert.equal(JSON.stringify(match.checkpoint()),checkpoint);
 match.restore(JSON.parse(checkpoint));
 assert.equal(match.vision.visualRevision,previous+2);
 assert.equal(match.checksum(),checksum);
 assert.equal(JSON.stringify(match.checkpoint()),checkpoint);
 match.reset();
 assert(match.vision.visualRevision>previous+2);
});

run("airborne sight reaches allied vision on the exact UX4 sample without true sight",()=>{
 const {match,hero,target}=fixture(4900);
 pickup(match,hero);
 replay(match,12);
 assert(!proxy(match,hero));
 send(match,actor,"learn",{arg:2});
 replay(match,9);
 observe(match,false,"one frame before first Scepter sample");
 replay(match,1);
 assert.deepEqual([proxy(match,hero).team,proxy(match,hero).fly,proxy(match,hero).radius],[1,true,1800]);
 observe(match,true,"first Scepter sample");
 target.invisible=true;
 assert(!match.visibleTo(hero.team,target));
 assert(!match.detectedTo(hero.team,target));
 target.invisible=false;
 hero.inventory[hero.inventory.findIndex(entry=>entry?.id==="I0IL")]=null;
 match.syncInventory(hero);
 replay(match,9);
 observe(match,true,"last sample after item removal");
 replay(match,1);
 observe(match,false,"first sample without Scepter");
 assert.equal(match.vision.stateAt(1,target.x,target.y),1);
 assert(!proxy(match,hero));
});

run("strict PLI gate with the proxy's independent daytime visual radius",()=>{
 const {match,hero}=fixture(9578);
 pickup(match,hero);
 send(match,actor,"learn",{arg:1});
 replay(match,19);
 observe(match,true,"last frame before sunrise");
 replay(match,1);
 assert.equal(solarTimeAt(match),2400);
 assert.equal(proxy(match,hero).radius,1200);
 observe(match,false,"06:00 daytime proxy radius");
 replay(match,10);
 assert(!proxy(match,hero));
 observe(match,false,"first post-sunrise sample");
});

run("sight returns to ordinary terrain after the next death sample and follows a respawn",()=>{
 const {match,hero,target}=fixture(4900);
 pickup(match,hero);
 send(match,actor,"learn",{arg:2});
 replay(match,11);
 observe(match,true,"sight before death");
 match.damage(target,hero,hero.maxHp*2,"pure");
 assert.equal(hero.hp,0);
 replay(match,hero.skillState.nightStalker.nextSight-match.frame);
 assert(!proxy(match,hero));
 observe(match,false,"first sample after death");
 replay(match,hero.respawn-match.frame+11);
 assert(hero.hp>0);
 replay(match,10);
 const entry=proxy(match,hero);
 assert.deepEqual([entry.x,entry.y,entry.team],[hero.x,hero.y,hero.team]);
});

run("ordinary sight switches at the exact natural sunset and sunrise",()=>{
 for(const [elapsed,night]of [[4799,true],[9599,false]]){
  const {match}=fixture(elapsed,false);
  observe(match,!night,"natural transition previous frame");
  replay(match,1);
  assert.equal(match.isNight(),night);
  observe(match,night,"natural transition exact frame");
 }
});

run("Darkness immediately uncovers the new night radius then restores the prior area",()=>{
 const {match,hero}=fixture(1400,false);
 send(match,actor,"learn",{arg:3});
 observe(match,false,"before Darkness");
 send(match,actor,"cast",{arg:3});
 for(let i=0;i<20&&!match.solarClock;i++)match.advance();
 assert.equal(match.solarClock.source,hero.id);
 assert.equal(match.frame,match.solarClock.begin);
 observe(match,true,"Darkness cast effect");
 replay(match,match.solarClock.until-match.frame-1);
 observe(match,true,"Darkness final active frame");
 replay(match,1);
 observe(match,false,"Darkness restore");
});

report.passed=report.failures.length===0&&report.maxOperationBytes<=20;
await writeFile(new URL("vision-match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
assert(report.passed);
