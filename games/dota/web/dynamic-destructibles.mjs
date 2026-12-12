import {fixed}from "../shared/navigation.mjs";
import {Color}from "three";

export class DynamicDestructibles{
 constructor(field){this.field=field;this.world=field.world;this.records=new Map();this.round=null;this.match=null;this.team=-1;}

 reset(){for(const record of this.records.values())this.field.release(record.mesh);this.records.clear();this.round=null;this.match=null;}

 sync(match,team){
  if(![-1,0,1].includes(team))throw Error("Temporary destructible renderer requires faction0/1 or observer-1");
  if(this.round!==match.round)this.reset();this.round=match.round;this.match=match;this.team=team;const active=new Set();
  for(const entry of match.destructibles?.temporary.values()??[]){
   const x=entry.x/fixed,y=entry.y/fixed;if(!entry.model||team>=0&&match.vision.stateAt(team,entry.x,entry.y)!==2||!this.field.visuals.nearby(x,y))continue;
   active.add(entry.id);const signature=entry.model+":"+JSON.stringify(entry.replaceableTextures)+":"+(entry.vertexColor??[]).join(",");let record=this.records.get(entry.id);
   if(record&&record.signature!==signature){this.field.release(record.mesh);this.records.delete(entry.id);record=null;}
   if(!record){
    const mesh=this.field.take(entry.model,0,{...entry.replaceableTextures});
    if(!mesh)continue;
    mesh.nativeTint=entry.vertexColor?new Color(...entry.vertexColor.map(channel=>channel/255)):null;
    record={id:entry.id,mesh,signature,entry,phase:null,begin:null,recovered:false};this.records.set(entry.id,record);
   }
   const phase=entry.hp>0?"alive":"death",begin=phase==="death"?entry.diedAt:entry.created,changed=record.phase!==phase||record.begin!==begin;record.entry=entry;record.mesh.position.set(x,y,this.world.height(x,y));record.mesh.rotation.set(0,0,entry.facingMilliDegrees*Math.PI/180000);record.mesh.scale.setScalar(entry.scaleBasisPoints/10000);record.mesh.visible=true;record.mesh.timeScaleMilli=1000;
   if(changed){this.field.visuals.unbindModel(record.mesh);record.mesh.sequence(phase==="death"?/^death\b/i:/^stand\b/i);record.mesh.effectOneShot=phase==="death";record.phase=phase;record.begin=begin;record.recovered=begin<match.frame;}
   record.mesh.elapsed=Math.max(0,(match.frame-begin)*50);record.mesh.updateAnimation(0,this.world.camera);this.field.visuals.bindModel(record.mesh);
  }
  for(const [id,record]of this.records)if(!active.has(id)){this.field.release(record.mesh);this.records.delete(id);}
 }

 animate(elapsed){
  if(!this.match)return;for(const record of this.records.values()){record.mesh.updateAnimation(elapsed,this.world.camera);this.field.visuals.sampleSounds(record.mesh,`destructible:${this.round}:${record.id}:${record.phase}:${record.begin}`,record.recovered);record.recovered=false;}
 }

 inspect(){return [...this.records.values()].sort((a,b)=>a.id-b.id).map(record=>({id:record.id,type:record.entry.type,model:record.entry.model,uuid:record.mesh.uuid,hp:record.entry.hp,created:record.entry.created,until:record.entry.until,diedAt:record.entry.diedAt,phase:record.phase,sequence:record.mesh.source.model.sequences[record.mesh.sequenceIndex]?.name??"",elapsedMs:Math.round(record.mesh.elapsed),geosets:record.mesh.bindings.length,positionFixed:record.mesh.position.toArray().map(value=>Math.round(value*fixed)),facingMilliRadians:Math.round(record.mesh.rotation.z*1000),scaleBasisPoints:Math.round(record.mesh.scale.x*10000),replaceableTextures:structuredClone(record.entry.replaceableTextures),visible:record.mesh.visible}));}
}
