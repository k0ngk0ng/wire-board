import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const root=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/nyx-assassin/alpha/",root);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",root)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,ruleVersion,heroCount:heroes.length,nativeRuntimeObserved:false,combatSha256:createHash("sha256").update(raw).digest("hex"),maxOperationBytes:0,replayFrames:0,cases:[],failures:[]};
function setup(key,slot){
 const create=()=>new DotaMatch(grid,data,"duel");
 const match=create();
 let peer;
 function advance(count=1){
  for(let i=0;i<count;i++){
   match.advance();
   if(peer){
    peer.advance();
    assert.equal(match.checksum(),peer.checksum());
    report.replayFrames++;
   }
  }
 }
 function replay(){
  peer=create();
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
 }
 function send(type,fields={}){
  const actor=fields.actor??0;
  const packet=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  assert(packet.byteLength<=20);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
  assert(match.apply(decodeOperation(packet)));
  if(peer)assert(peer.apply(decodeOperation(packet)));
  advance();
 }
 send("pick",{actor:1,arg:heroes.indexOf("sniper")});
 send("pick",{arg:heroes.indexOf(key)});
 const hero=match.hero(0),target=match.hero(1);
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 for(const [unit,x] of [[hero,-960],[target,-760]]){
  Object.assign(unit,worldPoint(x,832),{level:25,points:25,idleAggro:false,order:{type:"hold"},nextAttack:0});
  match.updateVitals(unit);unit.hp=unit.maxHp=2000000;unit.mana=unit.maxMana=1000000;
 }
 match.unitBodies.invalidate();match.vision.update(match,true);
 send("learn",{arg:slot});
 return {match,hero,target,send,replay,advance};
}

function run(key,order,check){
 const result={key,order};
 try{check(result);report.cases.push(result);}
 catch(error){report.failures.push({...result,message:error.message,stack:error.stack});}
}

try{
 assert.deepEqual(heroes,Object.keys(data.heroes));
 for(const [key,slot,fade] of [["nyxAssassin",3,0],["clinkz",2,12],["weaver",1,5],["bountyHunter",2,20],["templarAssassin",1,0]]){
  for(const order of ["attack","attackMove","sight"]){
   run(key,order,result=>{
    const {match,hero,target,send,replay,advance}=setup(key,slot);
    const ability=data.abilities[data.heroes[key].abilities[slot]];
    assert.equal(ability.nativeFields.code,"AOwk");
    if(order==="sight")target.trueSightRadius=400;
    send("cast",{arg:slot});
    for(let n=0;n<30&&!hero.skillState.invisibility?.length;n++)advance();
    const at=match.frame,x=hero.x,y=hero.y,entry=hero.skillState.invisibility?.find(value=>value.ability===ability.id);
    assert(entry);
    result.caster=hero.id;result.at=at;result.id=ability.id;
    replay();
    for(let n=0;n<fade+18;n++){
     result.frame=match.frame;
     assert.equal(match.isInvisible(hero),n>=fade);
     assert.equal(match.visibleTo(target.team,hero),n<fade||order==="sight");
     assert(!hero.windup&&!hero.target&&!hero.route.length,"unexpected attack or chase at frame "+match.frame);
     assert.equal(hero.x,x);assert.equal(hero.y,y);
     assert.equal(target.hp,target.maxHp);
     advance();
    }
    replay();
    if(order==="attackMove")send(order,{x:-565,y:832});
    else send("attack",{target:target.id});
    for(let i=0;i<45&&target.hp===target.maxHp;i++)advance();
    assert(target.hp<target.maxHp&&match.events.some(v=>v.kind==="strike"&&v.source===hero.id));
    assert(!match.isInvisible(hero));
    result.impact=match.frame;
    if(key==="nyxAssassin")assert.equal(match.events.filter(row=>row.kind==="nyxBackstab").length,1);
   });
  }
 }
 run("weaver","expiry",result=>{
  const {match,hero,target,send,replay,advance}=setup("weaver",1);
  send("cast",{arg:1});
  for(let i=0;i<30&&!hero.skillState.invisibility?.length;i++)advance();
  const until=hero.skillState.invisibility[0].until;
  replay();
  advance(until-match.frame-1);
  assert(match.isInvisible(hero));
  assert(!hero.target&&!hero.windup);
  assert.equal(target.hp,target.maxHp);
  advance(1+(5-(until+hero.id)%5)%5);
  assert(!match.isInvisible(hero));
  assert.equal(hero.windup?.target,target.id);
  result.reacquiredAt=match.frame;
  advance(hero.windup.at-match.frame);
  const missile=match.effects.find(hit=>hit.source===hero.id&&hit.target===target.id);
  assert(missile?.at>match.frame);
  advance(missile.at-match.frame);
  result.impact=match.frame;
  assert(target.hp<target.maxHp);
  result.until=until;
 });
 run("nyxAssassin","normal",result=>{
  const {match,hero,target,send,replay,advance}=setup("nyxAssassin",3);
  send("stop");replay();advance(35);
  assert(target.hp<target.maxHp);
  assert(match.events.some(v=>v.kind==="strike"&&v.source===hero.id));
  result.impact=match.frame;
 });
 report.passed=!report.failures.length;
}finally{
 await writeFile(new URL("idle-aggro-match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failures.map(({key,order,message})=>[key,order,message]),maxOperationBytes:report.maxOperationBytes,replayFrames:report.replayFrames}));
assert(report.passed);
