import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire,registerHooks}from "node:module";
import {inflateSync}from "node:zlib";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation,inventoryOperationTypes}from "../shared/movement.mjs";
import {NativeChecksumReference}from "./native_checksum_reference.mjs";

const root=new URL("../../../",import.meta.url);
const dir=new URL(".local/dota/validation/sight-codec/checksum/",root);
await mkdir(dir,{recursive:true});
const hash=raw=>createHash("sha256").update(raw).digest("hex");
const file=new URL("../shared/match.mjs",import.meta.url);
const patched=process.env.DOTA_CHECKSUM_PATCH==="1";
let source=await readFile(file,"utf8");
if(patched){
 const edits=JSON.parse(await readFile(new URL("../checksum-patch.json",dir)));
 for(const [oldText,newText]of edits){
  assert.equal(source.split(oldText).length,2,"patch must match once");
  source=source.replace(oldText,()=>newText);
 }
}
const before=NativeChecksumReference.prototype.checksum.toString();
const method=source.indexOf("  checksum() {");
assert(method>0);
const baseline=source.slice(0,method)+"  "+before+"\n}\n";
const support=source.slice(source.indexOf("\n}\n",source.indexOf("function playerLayout("))+3,source.indexOf("export class DotaMatch"));
registerHooks({load(url,context,next){
 if(url===file.href+"?before"||url===file.href+"?after")return {format:"module",source:url.endsWith("?before")?baseline:source,shortCircuit:true};
 return next(url,context);
}});
const {DotaMatch:Old}=await import(file.href+"?before"),{DotaMatch:New}=await import(file.href+"?after");
const after=New.prototype.checksum.toString();
const embedded=await readFile(new URL("../server/rules_data.go",import.meta.url),"utf8");
function inflate(name){
 const raw=embedded.match(new RegExp("const "+name+' = "([^"]+)"'));
 assert(raw,name);
 return inflateSync(Buffer.from(raw[1],"base64"));
}
const data=JSON.parse(inflate("initialRuleData")),grid=new Uint8Array(inflate("initialPathing"));
const report={passed:false,patched,before:hash(before),after:hash(support+after),operations:0,frames:0,restored:0,samples:[]};
const samples=[];

function decorate(state,kind){
 state.units=new Map(state.units.map(unit=>[unit.id,unit]));
 state.destructibles={checkpoint:()=>state.temporaryDestructibles};
 state.itemRules={stocks:state.itemState.stocks};
 state.vision={snapshot:()=>state.visionState};
 if(kind==="values"){
  const sparse=new Array(37);
  sparse[7]=undefined;sparse[35]=null;
  state.nativeAudio={flags:[true,false,null,undefined,0,-0,-1,Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,0.125,1e-8,NaN,Infinity,-Infinity],
   text:["","abc","quote \" slash \\ newline\n","\u0000\u0001\u001f","江湖","e\u0301","🏰⚡😀","甲🌏乙"],sparse,
   nested:[{z:undefined,a:12,"神符":{x:null},0:"a",11:"b",2:"c"},{a:12,z:undefined},[undefined,null,false]]};
  const hero=state.units.get(1);
  hero.stunBuff="B🚀甲";hero.properName="斯温⚡";hero.skillState={custom:[undefined,null,"汉字",true,false]};
  state.effects.push({source:hero.id,x:-1,amount:9000,at:state.frame+2,custom:state.nativeAudio.text});
 }
 if(kind==="bigint")state.nativeAudio={number:BigInt(3)};
 if(kind==="seed"){
  state.units.clear();state.effects=[];state.zones=[];
  state.visionState={visible:[[],[]],explored:[[],[]],updated:0};
  state.nativeAudio=[undefined,undefined,undefined,0,null,undefined];
 }
 return state;
}

function variant(method,state){
 try{return method.call(state);}
 catch(error){if(error instanceof TypeError)return "TypeError";throw error;}
}

function timer(method,state){
 const elapsed=[];
 for(let i=0;i<13;i++){
  const start=process.hrtime.bigint();
  method.call(state);
  if(i>=4)elapsed.push(Number(process.hrtime.bigint()-start));
 }
 return elapsed.sort((a,b)=>a-b)[4];
}

function capture(name,match,kind="live"){
 const state=match.snapshotData();
 const raw=JSON.stringify(state),copy=decorate(JSON.parse(raw),kind);
 const old=Old.prototype.checksum,candidate=New.prototype.checksum;
 const expected=variant(old,copy);
 assert.equal(variant(candidate,copy),expected,name);
 if(kind==="bigint")assert.equal(expected,"TypeError");
 else assert.match(expected,/^[0-9a-f]{8}$/);
 if(kind==="live")assert.equal(expected,match.checksum());
 const row={name,kind,expected};
 if(kind==="seed"){
  for(const base of [0,0x811c9d00,0x80000000,0xffffff00]){
   for(let i=0;i<256;i++){
    copy.frame=base+i;
    assert.equal(candidate.call(copy),old.call(copy),"seed "+copy.frame);
   }
  }
  row.seeds=1024;
 }else if(kind!=="bigint"){
  row.beforeNs=timer(old,copy);row.afterNs=timer(candidate,copy);
 }
 report.samples.push(row);
 samples.push({name,kind,expected,raw});
}

function replay(count){
 const teams=Array.from({length:count},(_,actor)=>actor%2);
 const make=Class=>new Class(grid,data,"duel",{playerTeams:teams});
 const left=make(Old),right=make(New);
 let peer;
 function advance(frames){
  for(let i=0;i<frames;i++){
   left.advance();right.advance();peer?.advance();
   if(!report.origins){
    const boss=[...right.units.values()].find(unit=>unit.kind==="roshan");
    if(boss){
     for(const key of ["originX","originY"]){
      const digest=right.checksum();
      boss[key]++;
      assert.notEqual(right.checksum(),digest,key);
      boss[key]--;
     }
     report.origins=true;
    }
   }
   const expected=left.checksum();
   assert.equal(right.checksum(),expected,"frame "+right.frame);
   assert.equal(right.checksum(),expected,"repeated frame "+right.frame);
   if(peer){assert.equal(peer.checksum(),expected,"restored frame "+peer.frame);report.restored++;}
   report.frames++;
  }
 }
 function restore(){
  peer=make(New);
  peer.restore(JSON.parse(JSON.stringify(left.checkpoint())));
  assert.equal(peer.checksum(),left.checksum());
 }
 function send(actor,type,fields){
  const bytes=encodeOperation({actor,type,sequence:left.sequences[actor]+1,frame:left.frame+1,...fields});
  for(const match of [left,right,peer].filter(Boolean))assert(match.apply(decodeOperation(bytes)),type);
  report.operations++;
 }
 const roster=["sven","sniper","lina","kunkka","axe","luna","clockwerk","mirana","pudge","trollWarlord"];
 for(const [actor,key]of roster.slice(0,count).entries())send(actor,"pick",{arg:heroes.indexOf(key)});
 advance(4);
 capture("wave-"+count,left);
 if(count===2){
  const probe=make(New);
  probe.restore(JSON.parse(JSON.stringify(left.checkpoint())));
  const seen=new Set();
  function distinct(label){
   const hash=probe.checksum();
   assert(!seen.has(hash),label);
   seen.add(hash);
   capture(label,probe);
  }
  distinct("inventory-before");
  probe.hero(0).itemRegeneration={begin:1,until:201,next:21,hpPerSecond:4000,manaPerSecond:0,nativeBuff:"B02Z"};
  distinct("regeneration");
  probe.hero(0).itemRegeneration.next++;
  distinct("regeneration-timing");
  probe.hero(0).lastPlayerDamageAtMs=0;
  distinct("damage-clock-zero");
  probe.hero(0).lastPlayerDamageAtMs++;
  distinct("damage-clock-one");
  probe.hero(0).order={type:"attack",target:2,lastKnownX:30,lastKnownY:51};
  distinct("last-known");
  probe.hero(0).order.lastKnownX++;
  distinct("last-known-x");
  probe.hero(0).order.lastKnownY++;
  distinct("last-known-y");
  probe.drops.push({id:probe.nextId,itemId:"I05G",x:100,y:200,charges:2});
  distinct("ground-item");
  probe.drops.at(-1).charges=1;
  distinct("ground-charges");
  probe.itemRules.stocks.example={quantity:1,nextAtMs:60000,lastAtMs:0};
  distinct("shop-stock");
  const order=probe.hero(0).order={type:"unitDropItem",unit:1,actor:0,arg:64,target:0,x:0,y:0,acquiredAtMs:50};
  distinct("drop-start");
  order.type="unitGiveItem";
  distinct("transfer-kind");
  order.acquiredAtMs++;
  distinct("transfer-origin");
  order.arg+=8;
  distinct("transfer-slot");
  capture("special-values",left,"values");
  capture("bigint",left,"bigint");
  capture("low-byte",left,"seed");
 }
 for(const match of [left,right]){
  for(const actor of [0,1])Object.assign(match.hero(actor),worldPoint(-960+actor*500,832),{idleAggro:false});
  match.unitBodies.invalidate();match.vision.update(match,true);
 }
 send(0,"learn",{arg:0});advance(1);
 send(0,"cast",{arg:0,target:2});
 advance(9);
 assert(left.events.some(event=>event.kind==="cast"&&event.source===1));
 capture("projectile-"+count,left);
 restore();advance(18);
 send(0,"attack",{target:2});advance(10);
 for(const unit of left.players)send(unit.actor,"move",{x:unit.team?3800:-3800,y:unit.team?4100:-4100});
 advance(12);capture("moving-"+count,left);
 restore();advance(32);
}

try{
 capture("draft",Old.open(grid,data,"duel",{selection:"ap"}));
 replay(2);replay(10);
 report.passed=true;
 if(process.argv.includes("--goja")){
  const {transform}=createRequire(new URL("web/package.json",root))("esbuild");
  const body="const inventoryOperationTypes=new Set("+JSON.stringify([...inventoryOperationTypes])+");\n"+support+"\nclass Legacy {"+before+"}\nclass Current {"+after+"}\n"+decorate.toString()+"\n"+variant.toString()+"\nfunction prepare(i){const sample=samples[i],state=decorate(JSON.parse(sample.raw),sample.kind);return function(native,seed){if(seed!==undefined)state.frame=seed;return variant((native?Current:Legacy).prototype.checksum,state);};}";
  const {code}=await transform(body,{target:"es2015",supported:{bigint:true,"exponent-operator":true},legalComments:"none"});
  process.stdout.write(JSON.stringify({code,samples,report}));
 }else console.log(JSON.stringify(report));
}catch(error){report.passed=false;report.error=error.stack;throw error;}
finally{await writeFile(new URL("node.json",dir),JSON.stringify(report,null,2));}
