import {fixed,navigationFor}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";

const catalogs=new WeakMap();

function catalog(data){
 if(catalogs.has(data))return catalogs.get(data);
 const staticCells=new Uint8Array(512*512),staticOcclusion=new Int16Array(256*256),cells=new Map(),occlusion=new Map(),entries=new Map();
 for(const [start,count,flags]of data.staticPathing)staticCells.fill(flags,start,start+count);
 for(const [cell,height]of data.staticOccluders)staticOcclusion[cell]=height;
 for(const entry of data.entries){
  entries.set(entry.id,entry);
  for(const [cell,flags]of entry.cells){const list=cells.get(cell)??[];list.push([entry.id,flags]);cells.set(cell,list);}
  for(const cell of entry.occlusionCells){const list=occlusion.get(cell)??[];list.push([entry.id,entry.occlusionHeight]);occlusion.set(cell,list);}
 }
 const result={staticCells,staticOcclusion,cells,occlusion,entries};catalogs.set(data,result);return result;
}

export class Destructibles{
 constructor(match){this.match=match;this.data=match.data.destructibles;this.catalog=this.data?catalog(this.data):null;this.dead=new Set();}

 alive(id){return this.catalog.entries.get(id).hp>0&&!this.dead.has(id);}

 restore(records){
  this.dead=new Set(records.map(entry=>entry.id));this.privateGrid=null;
  this.match.nav=navigationFor(this.match.grid);this.match.vision.blockers=this.match.vision.baseBlockers;
  if(this.dead.size)this.recompose([...this.dead].map(id=>this.catalog.entries.get(id)).filter(Boolean));
 }

 recompose(entries){
  const match=this.match,source=this.catalog;if(!source||!entries.length)return;
  if(!this.privateGrid){this.privateGrid=match.grid.slice();match.nav=navigationFor(this.privateGrid);match.vision.blockers=match.vision.baseBlockers.slice();}
  const cells=new Set(entries.flatMap(entry=>entry.cells.map(([cell])=>cell))),occlusion=new Set(entries.flatMap(entry=>entry.occlusionCells));
  for(const cell of cells){let flags=source.staticCells[cell];for(const [id,mask]of source.cells.get(cell)??[])if(this.alive(id))flags|=mask;match.nav.cells[cell]=flags;}
  for(const cell of occlusion){let height=source.staticOcclusion[cell];for(const [id,value]of source.occlusion.get(cell)??[])if(this.alive(id))height=Math.max(height,value);match.vision.blockers[cell]=height?match.vision.ground[cell]+height:0;}
  match.nav.clearance.fill(0);match.nav.cache.clear();match.vision.updated=-1;match.vision.cached=null;
 }

 killSquare(x,y,radius){
  if(!this.data||![x,y,radius].every(Number.isSafeInteger)||radius<0)return 0;
  const limit=radius*fixed,changed=this.data.entries.filter(entry=>this.alive(entry.id)&&Math.abs(entry.x-x)<=limit&&Math.abs(entry.y-y)<=limit);
  for(const entry of changed){this.dead.add(entry.id);this.match.destroyedTrees.push({id:entry.id,at:this.match.frame});this.match.emit("treeDeath",{target:entry.id,x:entry.x,y:entry.y});}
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
  const match=this.match,elapsed=match.frame-match.started;if(!this.data||!this.dead.size||elapsed<=0||elapsed%ticks(this.data.regrowth.periodMs)!==0)return;
  const changed=[];
  for(const id of this.dead){const entry=this.catalog.entries.get(id);if(this.data.regrowth.excludedTypes.includes(entry.type)||this.blocked(entry))continue;this.dead.delete(id);changed.push(entry);match.emit("treeRegrow",{target:id,x:entry.x,y:entry.y});}
  if(!changed.length)return;
  match.destroyedTrees=match.destroyedTrees.filter(entry=>this.dead.has(entry.id));
  if(!this.dead.size)this.restore([]);else this.recompose(changed);
 }
}
