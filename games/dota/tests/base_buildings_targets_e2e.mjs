import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/base-buildings/",base);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,nativeRuntimeObserved:false,scope:"A1R5 ground and unit targeting and A1AO normal and upgraded attacks against native base buildings",cases:[],failures:[],maxOperationBytes:0,operations:0,frames:0};
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 assert.deepEqual(data.abilities.A1AO.scepter.excludedUnitTypes,["emow","uzig","n00L"]);
 function run(name,work){
  try{report.cases.push({name,...work()});}
  catch(error){report.failures.push({name,error:error.message,at:String(error.stack).split("\n").filter(line=>line.includes("base_buildings_targets"))[0]});}
 }
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  assert(bytes.byteLength<=20);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  report.operations++;
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function setup(team){
  const match=new DotaMatch(grid,data,"duel");
  for(const actor of [0,1])send(match,actor,"pick",{arg:heroes.indexOf(actor===team?"sven":"razor")});
  for(const unit of match.units.values()){
   unit.idleAggro=false;
   if(unit.kind==="creep")unit.hp=0;
  }
  const hero=match.hero(1-team),owner=match.hero(team);
  const lookup=id=>match.structures.find(unit=>unit.key===id);
  const excluded=lookup(team===0?"IK0":"CH0"),allowed=lookup(team===0?"OI0":"CL0");
  assert(excluded&&allowed);
  return {match,hero,owner,excluded,allowed};
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){
   match.advance();
   peer.advance();
   assert.equal(peer.checksum(),match.checksum());
   report.frames++;
  }
 }
 function equip(match,hero,id){
  hero.inventory[0]=match.itemRules.newEntry(id,0);
  match.syncInventory(hero);
  match.updateVitals(hero);
  hero.mana=hero.maxMana;
 }
 for(const team of [0,1]){
  for(const mode of ["usePoint","useTarget"])run("Portal "+mode+" team "+team,()=>{
   const {match,owner,excluded}=setup(team);
   equip(match,owner,"I05I");
   const [x,y]=match.blueprint(excluded).xy;
   send(match,owner.actor,mode,mode==="usePoint"?{arg:0,x,y}:{arg:0,target:excluded.id});
   const event=match.events.find(value=>value.kind==="item"&&value.itemId==="I05I");
   assert(event?.point);
   const destination=match.structures.find(row=>row.team===team&&row.id===event.target);
   assert.equal(owner.skillState.channel?.target,destination?.id);
   assert.deepEqual(event.point,{x,y});
   assert(destination);
   if(mode==="usePoint")assert(!["emow","uzig"].includes(match.blueprint(destination).type));
   else assert.equal(destination.key,excluded.key);
   replay(match,3);
   return {requested:excluded.key,selected:destination.key};
  });
  for(const scepter of [false,true])run("Razor storm "+(scepter?"upgraded":"normal")+" team "+team,()=>{
   const {match,hero,excluded,allowed}=setup(team);
   for(const tower of match.structures.filter(row=>row.team===team&&row.lane==="middle"&&row.role==="tower").sort((a,b)=>a.tier-b.tier))match.damage(hero,tower,tower.hp+1,"pure");
   assert(!excluded.invulnerable&&!allowed.invulnerable);
   hero.level=25;
   hero.points=25;
   match.updateVitals(hero);
   send(match,hero.actor,"learn",{arg:3});
   assert.equal(hero.skills[3],1);
   if(scepter)equip(match,hero,"I0AY");
   let placed=false;
   const x=(excluded.x+allowed.x)/512,y=(excluded.y+allowed.y)/512;
   for(let dy=-256;dy<=256&&!placed;dy+=32)for(let dx=-256;dx<=256&&!placed;dx+=32){
    if(!match.nav.walkable(x+dx,y+dy))continue;
    const point=worldPoint(x+dx,y+dy);
    if(![excluded,allowed].every(unit=>Math.hypot(unit.x-point.x,unit.y-point.y)<500*256))continue;
    if(!match.forcePosition(hero,point.x,point.y))continue;
    match.vision.update(match,true);
    if([excluded,allowed].every(unit=>match.visibleTo(hero.team,unit)))placed=true;
   }
   assert(placed);
   excluded.hp=8000;
   allowed.hp=26000;
   hero.mana=hero.maxMana;
   send(match,hero.actor,"cast",{arg:3,target:0});
   for(let n=0;n<30&&!match.events.some(event=>event.kind==="cast"&&event.source===hero.id);n++)match.advance();
   assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id));
   replay(match,20);
   const strikes=match.events.filter(event=>event.kind==="stormStrike"&&event.source===hero.id);
   if(scepter){
    assert(strikes.length>0);
    assert.equal(strikes[0].target,allowed.id);
    assert(strikes.every(strike=>strike.target!==excluded.id));
    assert(allowed.hp<26000);
   }else assert.equal(strikes.length,0);
   assert.equal(excluded.hp,8000);
   return {excluded:excluded.key,damageTarget:allowed.key,strikes:strikes.length,checksum:match.checksum()};
  });
 }
 assert.deepEqual(report.failures,[]);
 report.passed=true;
}finally{
 await writeFile(new URL("targets.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,operations:report.operations,frames:report.frames,maxOperationBytes:report.maxOperationBytes}));
