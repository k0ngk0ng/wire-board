import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createRequire,registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/visage/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_VISAGE_ISOLATED==="1";
const report={passed:false,isolated,scope:"Real client callback, DotaMatch and OperationStream with isolated graphics, DOM and transport sinks",browserObserved:false,physicalTouchObserved:false,cases:[],operations:[]};
const entry=new URL("../web/client.mjs",import.meta.url).href,registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
const require=createRequire(new URL("../../../web/package.json",import.meta.url));
const visuals=new Set(["assets","world","sound","hud","input","targeting","battlefield","miss-feedback","model-sounds"].map(name=>new URL("../web/"+name+".mjs",import.meta.url).href));
const hooks=registerHooks({
 resolve(specifier,ctx,next){
  try{return next(specifier,ctx);}catch(error){
   if(error.code!=="ERR_MODULE_NOT_FOUND"||specifier.startsWith("."))throw error;
   return {url:pathToFileURL(require.resolve(specifier)).href,shortCircuit:true};
  }
 },
 load(url,ctx,next){
  if(visuals.has(url))return {format:"module",shortCircuit:true,source:"export const {DotaAssets,resourceDigest,DotaWorld,fitOriginalFrame,DotaSound,DotaHUD,DotaInput,OriginalTargeting,Battlefield,MissFeedback,ModelSoundEvents}=globalThis.visageClientScene;"};
  const result=next(url,ctx);
  if(!isolated||url!==registry)return result;
  let source=Buffer.from(result.source).toString();
  if(!/\bvisage:\s*visageKit\b/.test(source))source='import {visageKit}from "./visage.mjs";\n'+source.replace("export const heroKeys=","kits.visage=visageKit;\nexport const heroKeys=");
  return {...result,source};
 }
});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {OperationStream}=await import("../web/synchronization.mjs");
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
 if(isolated&&!data.heroes.visage){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.visage=profile.hero;
  Object.assign(data.abilities,profile.abilities);Object.assign(data.summonedUnits,profile.summonedUnits);
 }
 assert(heroes.includes("visage")&&heroes.includes("phoenix"));report.ruleVersion=ruleVersion;report.roster=Object.keys(data.heroes).length;
 const noop=()=>{},elements=[],listeners={},sent=[],objects=new Map();
 let stream,world,handlers;
 const node=()=>({style:{},dataset:{},setAttribute:noop,replaceChildren(...children){this.children=children;},remove(){const i=elements.indexOf(this);if(i>=0)elements.splice(i,1);}});
 globalThis.window={addEventListener:(name,handler)=>{listeners[name]=handler;},removeEventListener:noop};
 const root=Object.assign(new EventTarget(),{dataset:{},querySelector:()=>node(),append(child){elements.push(child);}});
 globalThis.document=Object.assign(new EventTarget(),{querySelector:()=>root,createElement:node,defaultView:window});
 root.ownerDocument=document;
 globalThis.location={href:"http://127.0.0.1/?room=fixture"};
 globalThis.sessionStorage={getItem:()=>null,setItem:noop};
 const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).buffer;
 globalThis.fetch=async url=>({ok:true,json:async()=>manifest,arrayBuffer:async()=>url==="/combat.json"?bytes(data):bytes({})});
 class SceneWorld{
  constructor(){world=this;this.objects=[];this.hero=null;this.camera={updateMatrixWorld:noop};this.cameraTarget=[0,0];this.frameWidth=1280;this.frameHeight=960;}
  async load(){}
  updateCamera(){}
  resetCamera(){}
  setSelected(object){this.selected=object;}
  selectPortrait(object){this.portrait={visible:true,unit:object.unit.id};}
  project(object,offset){return [600+Math.round(object.x/12),500-Math.round(object.y/12)-offset];}
  destroyLayout(){}
 }
 class Surface{
  constructor(){this.autocastOverlay={render:noop};this.visuals={confirmation:noop};}
  async prepare(){}
  update(){}
  updateListener(){}
  effect(){}
  event(){}
  play(){}
  destroy(){}
  sync(){}
  release(){}
 }
 class SceneField extends Surface{
  sync(match,actor){
   const present=[];
   for(const unit of match.units.values()){
    if(!unit.hp||unit.hidden||!match.visibleTo(match.teamOf(Math.max(0,actor)),unit))continue;
    const object=objects.get(unit.id)??{battleId:unit.id,instance:{visible:true}};
    Object.assign(object,{unit,x:unit.x/256,y:unit.y/256});objects.set(unit.id,object);present.push(object);
   }
   world.objects=present;world.hero=present.find(row=>row.unit===match.hero(Math.max(0,actor)))??null;
   if(world.selected&&!present.includes(world.selected))world.setSelected(null);
  }
 }
 globalThis.visageClientScene={
  DotaAssets:class{constructor(){this.bytes=new Map([["dota-pathing.bin",grid]]);this.unresolved=new Set();}async prepare(){}},
  DotaWorld:SceneWorld,DotaInput:class extends Surface{constructor(root,world,controls){super();handlers=controls;this.keys=new Set();}},
  DotaSound:Surface,DotaHUD:Surface,OriginalTargeting:Surface,Battlefield:SceneField,MissFeedback:Surface,ModelSoundEvents:Surface,resourceDigest:async()=>"fixture",fitOriginalFrame:noop
 };
 OperationStream.prototype.connect=function(){stream=this;this.socket={readyState:WebSocket.OPEN,send:bytes=>sent.push(bytes)};this.resolve();};
 OperationStream.prototype.update=function(){if(this.state)this.onChange(this.prediction??this.state,this.state);};
 await import(entry);
 for(let i=0;i<40&&!window.dota;i++)await new Promise(resolve=>setImmediate(resolve));
 assert(window.dota&&handlers&&world);
 function command(match,actor,type,values){
  const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...values});
  assert(match.apply(decodeOperation(packet)));report.operations.push({actor,type,bytes:packet.byteLength});
 }
 function setup(actor){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
  for(const [seat,key]of ["phoenix","visage","sven"].entries()){
   command(match,seat,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [seat,hero]of match.players.entries()){
   Object.assign(hero,worldPoint(-960+220*seat,832),{level:16,skills:[1,1,1,1],points:0,order:{type:"hold"},idleAggro:false});
   match.updateVitals(hero);hero.hp=hero.maxHp=1000000;hero.mana=hero.maxMana=1000000;
  }
  match.round=++round;match.unitBodies.invalidate();match.vision.update(match,true);
  return install(actor,match.checkpoint());
 }
 function install(actor,state){
  stream.installCheckpoint({actor,state,tickMs:50,mode:"duel",identity:stream.identity,token:""});
  world.onFrame(0);return stream.state;
 }
 function step(match,count=1){for(let i=0;i<count;i++){match.advance();world.onFrame(i);}}
 let round=1;
 const match=setup(1),hero=match.hero(1),ally=match.hero(0),enemy=match.hero(2);
 step(match);
 match.damage(enemy,ally,25000,"pure");world.onFrame(0);
 command(match,1,"cast",{arg:3});step(match,6);
 const event=match.events.find(row=>row.kind==="visageSummon");assert.equal(event.ownerActor,1);
 assert.equal(root.dataset.selectionCount,"3");assert.equal(world.selected.battleId,hero.id);
 assert.equal(window.dota.inspectVisageTags()?.charges,2);assert.equal(elements.length,1);
 handlers.select(objects.get(event.units[0]));world.onFrame(0);assert.equal(root.dataset.selectionCount,"1");assert.equal(world.selected.battleId,event.units[0]);
 assert.equal(elements.length,1);
 const selected=world.selected;
 for(const fields of [
  {target:hero.id,audienceActor:0},{target:ally.id,additive:true},{target:enemy.id,additive:false},{target:999999},
  {target:hero.id,audienceActor:-1},{target:hero.id,audienceActor:2}
 ]){
  match.emit("selectUnit",{source:hero.id,audienceActor:1,additive:true,...fields});world.onFrame(0);
  assert.equal(world.selected,selected);assert.equal(root.dataset.selectionCount,"1");
 }
 const egg=match.spawnSummoned(ally,match.data.summonedUnits.h0CV,[-850,832],{controllable:false});
 const choose=(target,additive=false)=>{match.emit("selectUnit",{source:ally.id,target:target.id,audienceActor:1,additive});world.onFrame(0);};
 choose(egg,true);assert.equal(world.selected,selected);
 egg.hidden=true;choose(egg);assert.equal(world.selected,selected);
 egg.hidden=false;egg.hp=0;choose(egg);assert.equal(world.selected,selected);
 egg.hp=egg.maxHp;choose(egg);assert.equal(world.selected?.battleId,egg.id);assert.equal(root.dataset.selectionCount,"0");
 handlers.shortcut("s",{});assert.equal(sent.length,0);
 choose(hero);assert.equal(world.selected.battleId,hero.id);assert.equal(root.dataset.selectionCount,"1");
 report.cases.push("Visage controlled additive groups, owner-only tag and no repeated control, foreign seats, dead, hidden, missing and friendly read-only target");
 const before=match.checksum();
 const predicted=new DotaMatch(grid,data,"duel");predicted.restore(match.checkpoint());
 predicted.emit("selectUnit",{source:hero.id,target:egg.id,audienceActor:1,additive:false});
 stream.prediction=predicted;world.onFrame(0);assert.equal(world.selected.battleId,hero.id);stream.prediction=null;
 assert.equal(before,match.checksum());
 match.emit("selectUnit",{source:hero.id,target:egg.id,audienceActor:1,additive:false});
 const stale=match.events.at(-1),cp=JSON.parse(JSON.stringify(match.checkpoint()));
 const resumed=install(1,cp);
 resumed.events.push(stale);world.onFrame(0);assert.equal(world.selected.battleId,hero.id);
 resumed.emit("selectUnit",{source:hero.id,target:egg.id,audienceActor:1,additive:false});world.onFrame(0);assert.equal(world.selected?.battleId,egg.id);
 handlers.select(objects.get(hero.id));world.onFrame(0);assert.equal(world.selected.battleId,hero.id);
 assert.equal(elements.length,1);
 const watch=install(-1,resumed.checkpoint());assert.equal(elements.length,0);
 const old=world.selected;
 watch.emit("selectUnit",{source:hero.id,target:egg.id,audienceActor:-1,additive:false});world.onFrame(0);assert.equal(world.selected,old);
 report.cases.push("Real checkpoint install, previous tail suppression, future authoritative selection, prediction exclusion and observer role");
 const nova=setup(0),phoenix=nova.hero(0);
 command(nova,0,"cast",{arg:3});step(nova,14);
 const nativeEgg=nova.units.get(phoenix.skillState.phoenix.egg.unit);
 assert(phoenix.hidden&&!nativeEgg.controllable);assert.equal(world.selected?.battleId,nativeEgg.id);assert.equal(root.dataset.selectionCount,"0");
 handlers.shortcut("s",{});assert.equal(sent.length,0);
 step(nova,120);assert(!phoenix.hidden);assert.equal(world.selected?.battleId,phoenix.id);assert.equal(root.dataset.selectionCount,"1");
 report.cases.push("Phoenix Supernova actual spell, egg inspection without authority and restored hero selection");
 const scene=setup(1);step(scene);scene.damage(scene.hero(2),scene.hero(0),12000,"pure");world.onFrame(0);assert.equal(elements.length,1);
 scene.damage(scene.hero(2),scene.hero(1),scene.hero(1).hp,"pure");world.onFrame(0);assert.equal(elements.length,0);
 install(1,cp);assert.equal(elements.length,1);
 listeners.pagehide();assert.equal(elements.length,0);
 assert.equal(sent.length,0);assert(report.operations.every(entry=>entry.bytes<=20));
 report.cases.push("Rejoin recreates live owner bar from state, death and pagehide remove it without a network command");
 report.passed=true;
}finally{
 hooks.deregister();
 await writeFile(new URL(isolated?"isolated-client.json":"client.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
