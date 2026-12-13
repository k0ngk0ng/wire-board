import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {spellTarget}from "../shared/ability-commands.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const local=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/platform-motion/",local);
await mkdir(out,{recursive:true});
const load=name=>readFile(new URL("assets/"+name,local));
const sha=value=>createHash("sha256").update(value).digest("hex");
const manifest=JSON.parse(await load("manifest.json")),bytes=await load("combat.json");
const grid=new Uint8Array(await load(manifest.assets["dota-pathing.bin"].file)),data=JSON.parse(bytes);
const report={identity:[ruleVersion,sha(grid),sha(bytes)].join(":"),batches:[],operations:0,payload:0,maximum:0,casts:0,rejected:0};
assert.equal(heroes.length,112);
assert.equal(new Set(heroes).size,112);
assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
for(let offset=0;offset<heroes.length;offset+=10){
 const keys=heroes.slice(offset,offset+10),playerTeams=keys.map((_,actor)=>actor<keys.length/2?0:1);
 const game=DotaMatch.open(grid,data,"duel",{selection:"ap",preparationSeconds:60,playerTeams});
 game.advance(1196);
 const batch={keys,initial:game.checksum(),ticks:[],moved:[]};
 const start=[];
 while(game.frame<1240){
  game.events=[];
  const orders=[];
  function issue(actor,type,fields={}){
   const raw=encodeOperation({actor,type,sequence:game.sequences[actor]+1,frame:game.frame+2,...fields});
   const op=decodeOperation(raw);
   assert(game.apply(op),keys[actor]+" "+type);
   orders.push(op);
   report.operations++;report.payload+=raw.byteLength;report.maximum=Math.max(report.maximum,raw.byteLength);
  }
  for(let actor=keys.length-1;actor>=0;actor--){
   const hero=game.hero(actor);
   if(game.frame===1196)issue(actor,"pick",{arg:offset+actor});
   if(game.frame===1198)issue(actor,"learn",{arg:0});
   if(game.frame===1200)issue(actor,"move",{x:actor*32,y:512});
   if(game.frame===1201)issue(actor,"move",{x:actor*32+160,y:480,queue:true});
   if(game.frame===1226)issue(actor,"stop");
   if(game.frame>=1228&&game.frame<=1234&&game.frame%2===0){
    const arg=(game.frame-1228)/2;
    const target=spellTarget(game,hero,arg);
    if(target==="point")issue(actor,"groundCast",{arg,x:Math.round(hero.x/fixed)+64,y:Math.round(hero.y/fixed)});
    else issue(actor,"cast",{arg,target:target==="none"?0:hero.id});
    report.casts++;
   }
  }
  game.advance();
  if(game.frame===1200){
   assert.equal(game.wave,1);
   assert.deepEqual(game.players.map(hero=>hero.key),keys);
   for(const hero of game.players){
    assert.equal(hero.skills[0],1,hero.key);
    start.push([hero.x,hero.y]);
   }
  }
  if(game.frame===1226){
   for(const [actor,hero]of game.players.entries()){
    assert.notDeepEqual([hero.x,hero.y],start[actor],hero.key);
    batch.moved.push(hero.key);
   }
  }
  report.rejected+=game.events.filter(event=>event.kind==="rejected").length;
  const motion=Array.from(game.units.values(),u=>[u.id,u.x,u.y,u.hp,u.cursor??0]);
  batch.ticks.push(structuredClone({frame:game.frame,orders,checksum:game.checksum(),wave:game.wave,units:game.units.size,phase:game.phase,winner:game.winner,motion,events:game.events,sequences:game.sequences,pending:game.pending}));
 }
 report.batches.push(batch);
}
assert.equal(report.casts,448);
assert.deepEqual(report.batches.flatMap(batch=>batch.moved),heroes);
assert.equal(report.maximum,20);
const raw=JSON.stringify(report);
await writeFile(new URL("roster-reference.json",out),raw+"\n");
console.log(JSON.stringify({...report,batches:report.batches.length,sha256:sha(raw+"\n")}));
