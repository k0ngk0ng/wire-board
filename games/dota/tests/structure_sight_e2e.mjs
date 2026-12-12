import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {DotaVision}from "../shared/vision.mjs";
import {directSightTo}from "../shared/detection.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/structure-sight/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const raw=await readFile(new URL("assets/combat.json",base));
const data=JSON.parse(raw);
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const team=[0,1,1,0,0,1,0,1,0,1];
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),samples:0,frames:0,scenarios:[],masks:0};
const fresh=()=>DotaMatch.open(grid,data,"duel",{playerTeams:team});
const m=fresh(),other=fresh();
const reference=function(match,force=false){
 const revision=Math.floor(match.frame/4);
 if(!force&&this.updated===revision)return;
 this.visualRevision++;
 this.updated=revision;
 this.cached=null;
 for(const values of this.visible)values.fill(0);
 for(const source of match.units.values()){
  if(source.team<0||source.team>1||source.hp<=0||source.hidden)continue;
  this.reveal(this.visible[source.team],source,match.sight(source),match.blueprint(source).movementType==="fly",this.explored[source.team]);
  for(const side of [0,1])if(directSightTo(match,side,source)){
   const index=this.index(source.x,source.y);
   if(index>=0){this.visible[side][index]=1;this.explored[side][index]=1;}
  }
 }
 for(const reveal of match.reveals)if(reveal.until>match.frame&&(reveal.from??0)<=match.frame)this.reveal(this.visible[reveal.team],reveal,reveal.radius,reveal.fly??true,this.explored[reveal.team]);
};
other.vision.update=reference;
let structureScans=0;
m.vision.reveal=function(values,source,...args){
 if(source.kind==="structure")structureScans++;
 return DotaVision.prototype.reveal.call(this,values,source,...args);
};
function compare(){
 for(const field of ["visible","explored"])for(const side of [0,1]){
  assert(Buffer.from(m.vision[field][side]).equals(Buffer.from(other.vision[field][side])),field+" side "+side+" frame "+m.frame);
  report.masks++;
 }
 assert.deepEqual(m.vision.snapshot(),other.vision.snapshot());
 assert.equal(m.checksum(),other.checksum());
 report.samples++;
}
function both(fn){for(const match of [m,other])fn(match);}
function advance(frame){
 while(m.frame<frame){
  const revision=m.vision.visualRevision;
  both(match=>match.advance());report.frames++;
  if(revision!==m.vision.visualRevision)compare();
 }
 compare();
}
function change(name,fn){
 both(match=>{fn(match);match.vision.update(match,true);});
 compare();
 report.scenarios.push(name);
}
function order(actor,type,fields){
 const b=encodeOperation({actor,type,frame:m.frame+2,sequence:m.sequences[actor]+1,...fields});
 both(match=>assert(match.apply(decodeOperation(b))));
}
function sample(match){
 const us=[];
 for(let i=0;i<64;i++){
  const start=process.hrtime.bigint();
  match.vision.update(match,true);
  if(i>=4)us.push(Number((process.hrtime.bigint()-start)/1000n));
 }
 us.sort((a,b)=>a-b);
 return {medianUs:us[30],p95Us:us[56]};
}
try{
 advance(300);
 for(let i=0;i<team.length;i++)order(i,"pick",{arg:i});
 advance(304);
 order(0,"move",{x:-4200,y:-4300});
 advance(1200);
 structureScans=0;
 advance(1275);
 report.repeatedScans=structureScans;
 report.scenarios.push("walk-through-wave");
 const checkpoint=m.checkpoint(),tower=m.structures.find(u=>u.role==="tower");
 const unit=match=>match.units.get(tower.id);
 change("night",match=>{match.solarClock={begin:match.frame,until:match.frame+2000,overrideTime:8000,baseTime:2400,source:1};});
 change("day",match=>{match.solarClock=null;});
 change("death",match=>{unit(match).hp=0;});
 change("revive-hidden",match=>{const t=unit(match);t.hp=t.maxHp;t.hidden=true;});
 change("unhide",match=>{unit(match).hidden=false;});
 change("change-team",match=>{unit(match).team^=1;});
 change("relocate",match=>{Object.assign(unit(match),{x:345*fixed,y:-70*fixed});});
 change("remove",match=>{match.units.delete(tower.id);});
 change("restore",match=>match.restore(checkpoint));
 change("temporarily-clear-memory",match=>{for(const side of [0,1])match.vision.explored[side].fill(0);});
 change("new-blockers",match=>{match.vision.blockers=match.vision.blockers.slice();});
 const block=(match,delta)=>{
  const t=unit(match),i=match.vision.index(t.x,t.y);
  for(let s=-6;s<=6;s++)match.vision.blockers[i+s*match.vision.columns+2]=delta;
 };
 change("block-near-tower",match=>block(match,16384));
 change("reopen-near-tower",match=>block(match,0));
 change("restore-again",match=>match.restore(checkpoint));
 const tree=data.destructibles.entries.find(t=>t.occlusionCells.length&&data.destructibles.killTreeTypes.includes(t.type));
 change("cut-tree",match=>assert(match.destructibles.killTree(tree.id,{source:1})));
 change("tree-restored",match=>match.restore(checkpoint));
 change("temporary-sight",match=>match.reveals.push({team:0,x:1024*fixed,y:960*fixed,radius:1600,fly:true,until:m.frame+4}));
 advance(1290);
 report.full=sample(other);
 report.current=sample(m);
 compare();
 assert.equal(report.repeatedScans,0);
 report.passed=true;
}catch(e){report.error=e.stack;}
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));assert(report.passed);
