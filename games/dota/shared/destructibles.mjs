import {fixed,navigationFor}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";
import {temporaryRecord,temporaryState}from "./dynamic-destructibles.mjs";

const catalogs=new WeakMap();

function catalog(data){
 if(catalogs.has(data))return catalogs.get(data);
 const staticCells=new Uint8Array(512*512),staticOcclusion=new Int16Array(256*256),cells=new Map(),occlusion=new Map(),entries=new Map();let maximumId=-1;
 for(const [start,count,flags]of data.staticPathing)staticCells.fill(flags,start,start+count);
 for(const [cell,height]of data.staticOccluders)staticOcclusion[cell]=height;
 for(const entry of data.entries){
  entries.set(entry.id,entry);maximumId=Math.max(maximumId,entry.id);
  for(const [cell,flags]of entry.cells){const list=cells.get(cell)??[];list.push([entry.id,flags]);cells.set(cell,list);}
  for(const cell of entry.occlusionCells){const list=occlusion.get(cell)??[];list.push([entry.id,entry.occlusionHeight]);occlusion.set(cell,list);}
 }
 const result={staticCells,staticOcclusion,cells,occlusion,entries,maximumId};catalogs.set(data,result);return result;
}

export class Destructibles{
 constructor(match){this.match=match;this.data=match.data.destructibles;this.catalog=this.data?catalog(this.data):null;this.dead=new Set();this.releasedBuildings=new Set();this.releasedCells=new Map();this.temporary=new Map();this.temporaryCells=new Map();this.temporaryOcclusion=new Map();this.epoch=0;}

 alive(id){const temporary=this.temporary.get(id);return temporary?temporary.hp>0:Boolean(this.catalog?.entries.get(id)?.hp>0&&!this.dead.has(id));}

 checkpoint(){return {schema:2,epoch:this.epoch,entries:structuredClone([...this.temporary.values()].sort((a,b)=>a.id-b.id))};}

 livingTrees(){
  const types=this.data?.killTreeTypes??[],result=[];
  for(const entry of this.catalog?.entries.values()??[])if(types.includes(entry.type)&&this.alive(entry.id))result.push({id:entry.id,type:entry.type,x:entry.x,y:entry.y,hp:entry.hp});
  for(const entry of this.temporary.values())if(entry.tree&&types.includes(entry.type)&&entry.hp>0)result.push({id:entry.id,type:entry.type,x:entry.x,y:entry.y,hp:entry.hp});
  return result.sort((a,b)=>a.id-b.id);
 }

 queryNativeCircle(point,radius,options){
  const targets=this.match.data.abilities?.AEfn?.nativeTargets;
  if(!targets||options?.targetMask!==64||options.alive!==true||![point?.x,point?.y,radius].every(Number.isSafeInteger)||radius<0||radius>100000*fixed||Math.abs(point.x)>8192*fixed||Math.abs(point.y)>8192*fixed)return [];
  const result=[];
  const visit=entry=>{
   const target=targets[entry.type];
   if(!target||!(target.targetMask&options.targetMask)||entry.hp<=0||this.dead.has(entry.id))return;
   const dx=entry.x-point.x,dy=entry.y-point.y,limit=radius+target.radiusFixed256;
   if(dx*dx+dy*dy<=limit*limit)result.push({id:entry.id,type:entry.type,x:entry.x,y:entry.y,hp:entry.hp});
  };
  for(const entry of this.catalog?.entries.values()??[])visit(entry);
  for(const entry of this.temporary.values())if(entry.tree)visit(entry);
  return result;
 }

 buildingFootprint(unit){
  if(unit?.kind!=="structure"||unit.hp!==0||!unit.deathNotified||this.match.units.get(unit.id)!==unit||this.releasedBuildings.has(unit.id))return null;
  const definition=this.match.blueprint(unit);
  if(definition?.id!==unit.key||!definition.pathingCells?.length)return null;
  return {cells:definition.pathingCells,occlusionCells:[]};
 }

 openFootprint(unit,entry){
  this.releasedBuildings.add(unit.id);
  for(const [cell,mask]of entry.cells)this.releasedCells.set(cell,(this.releasedCells.get(cell)??0)|mask);
 }

 releaseBuilding(unit){
  const entry=this.buildingFootprint(unit);
  if(!entry)return false;
  if(this.epoch===Number.MAX_SAFE_INTEGER)throw Error("Building topology exhausted");
  this.openFootprint(unit,entry);
  this.recompose([entry]);
  return true;
 }

 restore(records,state,units=[]){
  const restored=temporaryState(state);
  if(!Array.isArray(records)||records.some(entry=>!Number.isSafeInteger(entry.id)||!this.catalog?.entries.has(entry.id))||new Set(records.map(entry=>entry.id)).size!==records.length)throw Error("Invalid original destructible checkpoint");
  if(restored.entries.some(entry=>this.catalog?.entries.has(entry.id)||this.match.units.has(entry.id)))throw Error("Temporary destructible checkpoint identity collides with an original tree or unit");
  this.dead=new Set(records.map(entry=>entry.id));this.privateGrid=null;this.epoch=restored.epoch;this.temporary=new Map();this.temporaryCells=new Map();this.temporaryOcclusion=new Map();
  for(const entry of restored.entries)this.installTemporary(entry);
  this.match.nav=navigationFor(this.match.grid);this.match.vision.blockers=this.match.vision.baseBlockers;
  const changed=[...[...this.dead].map(id=>this.catalog.entries.get(id)),...this.temporary.values()];
  this.releasedBuildings.clear();
  this.releasedCells.clear();
  for(const unit of units){
   const entry=this.buildingFootprint(unit);
   if(!entry)continue;
   this.openFootprint(unit,entry);
   changed.push(entry);
  }
  if(changed.length)this.recompose(changed,false);else if(this.epoch){this.privateGrid=this.match.grid.slice();this.match.nav=navigationFor(this.privateGrid);this.match.nav.invalidate(this.epoch);this.match.vision.blockers=this.match.vision.baseBlockers.slice();}
 }

 installTemporary(entry){
  this.temporary.set(entry.id,entry);
  if(entry.hp<=0)return;
  for(const [cell,flags]of entry.cells){const owners=this.temporaryCells.get(cell)??new Map();owners.set(entry.id,flags);this.temporaryCells.set(cell,owners);}
  for(const cell of entry.occlusionCells){const owners=this.temporaryOcclusion.get(cell)??new Map();owners.set(entry.id,entry.occlusionHeight);this.temporaryOcclusion.set(cell,owners);}
 }

 createTemporary(definition,options){
  if(this.epoch===Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(this.match.nextId)||this.match.nextId<0)throw Error("Temporary destructible topology or identity exhausted");
  let id=Math.max(this.match.nextId,(this.catalog?.maximumId??-1)+1);while(this.temporary.has(id)||this.match.units.has(id)){if(id>=Number.MAX_SAFE_INTEGER-1)throw Error("Temporary destructible identity exhausted");id++;}
  const entry=temporaryRecord(definition,options,id,this.match.frame);this.match.nextId=id+1;this.installTemporary(entry);this.recompose([entry]);return entry.id;
 }

 uninstallTemporary(entry){
  for(const [cell]of entry.cells){const owners=this.temporaryCells.get(cell);if(!owners)continue;owners.delete(entry.id);if(!owners.size)this.temporaryCells.delete(cell);}
  for(const cell of entry.occlusionCells){const owners=this.temporaryOcclusion.get(cell);if(!owners)continue;owners.delete(entry.id);if(!owners.size)this.temporaryOcclusion.delete(cell);}
 }

 removeTemporary(id){
  const entry=this.temporary.get(id);if(!entry)return false;if(this.epoch===Number.MAX_SAFE_INTEGER)throw Error("Temporary destructible topology exhausted");this.temporary.delete(id);
  this.uninstallTemporary(entry);
  this.recompose([entry]);return true;
 }

 killTreeEntry(id,source){
  const temporary=this.temporary.get(id),entry=temporary??this.catalog?.entries.get(id);if(!entry||!this.data?.killTreeTypes.includes(entry.type)||!this.alive(id)||temporary&&!entry.tree)return null;
  if(temporary){entry.hp=0;entry.diedAt=this.match.frame;entry.killedBy=source;this.uninstallTemporary(entry);}else{this.dead.add(id);this.match.destroyedTrees.push({id,at:this.match.frame});}
  this.match.emit("treeDeath",{source,target:id,x:entry.x,y:entry.y,...(temporary?{temporary:true}:{})});return entry;
 }

 killTree(id,options={}){
  const source=options?.source??0;if(!Number.isSafeInteger(id)||id<0||!Number.isSafeInteger(source)||source<0)return false;
  if(this.epoch===Number.MAX_SAFE_INTEGER)throw Error("Destructible topology exhausted");const entry=this.killTreeEntry(id,source);if(!entry)return false;this.recompose([entry]);return true;
 }

 recompose(entries,advanceEpoch=true){
  const match=this.match,source=this.catalog;if(!entries.length)return;
  if(!this.privateGrid){this.privateGrid=match.grid.slice();match.nav=navigationFor(this.privateGrid);match.vision.blockers=match.vision.baseBlockers.slice();}
  const cells=new Set(entries.flatMap(entry=>entry.cells.map(([cell])=>cell))),occlusion=new Set(entries.flatMap(entry=>entry.occlusionCells));
  for(const cell of cells){let flags=(source?source.staticCells[cell]:match.grid[cell+16])&~(this.releasedCells.get(cell)??0);for(const [id,mask]of source?.cells.get(cell)??[])if(this.alive(id))flags|=mask;for(const mask of this.temporaryCells.get(cell)?.values()??[])flags|=mask;match.nav.cells[cell]=flags;}
  for(const cell of occlusion){let height=source?.staticOcclusion[cell]??0;for(const [id,value]of source?.occlusion.get(cell)??[])if(this.alive(id))height=Math.max(height,value);for(const value of this.temporaryOcclusion.get(cell)?.values()??[])height=Math.max(height,value);match.vision.blockers[cell]=source?(height?match.vision.ground[cell]+height:0):Math.max(match.vision.baseBlockers[cell],height?match.vision.ground[cell]+height:0);}
  if(advanceEpoch)this.epoch++;match.nav.invalidate(this.epoch);match.vision.updated=-1;match.vision.cached=null;
 }

 killSquare(x,y,radius){
  if(!this.data||![x,y,radius].every(Number.isSafeInteger)||radius<0)return 0;
  const limit=radius*fixed,candidates=this.livingTrees().filter(entry=>Math.abs(entry.x-x)<=limit&&Math.abs(entry.y-y)<=limit),changed=[];
  if(candidates.length&&this.epoch===Number.MAX_SAFE_INTEGER)throw Error("Destructible topology exhausted");for(const entry of candidates){const killed=this.killTreeEntry(entry.id,0);if(killed)changed.push(killed);}
  this.recompose(changed);return changed.length;
 }

 blocked(entry){
  const definition=this.data.regrowth,limit=definition.heroExclusionRadius*fixed;
  for(const unit of this.match.units.values()){
   if(unit.hp<=0||unit.kind==="structure"||hasUnitAbility(this.match,unit,definition.excludedMarker))continue;
   const source=this.match.blueprint(unit);
   if(unit.kind!=="hero"&&!source.unitTypes?.includes("hero")||definition.excludedUnitTypes.includes(source.id))continue;
   if((unit.ancient||source.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(source.id))continue;
   const dx=unit.x-entry.x,dy=unit.y-entry.y;if(dx*dx+dy*dy<=limit*limit)return true;
  }
  return false;
 }

 update(){
  const match=this.match;for(const entry of this.temporary.values())if(entry.until<=match.frame)this.removeTemporary(entry.id);
  const elapsed=match.frame-match.started;if(!this.data||!this.dead.size||elapsed<=0||elapsed%ticks(this.data.regrowth.periodMs)!==0)return;
  const changed=[];
  for(const id of this.dead){const entry=this.catalog.entries.get(id);if(this.data.regrowth.excludedTypes.includes(entry.type)||this.blocked(entry))continue;this.dead.delete(id);changed.push(entry);match.emit("treeRegrow",{target:id,x:entry.x,y:entry.y});}
  if(!changed.length)return;
  match.destroyedTrees=match.destroyedTrees.filter(entry=>this.dead.has(entry.id));
  this.recompose(changed);
 }
}
