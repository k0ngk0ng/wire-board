import {fixed}from "../shared/navigation.mjs";

const nativePi=Math.fround(Math.PI);
const bucketSize=128;
const rounded=Math.fround;

export class TerrainRipples{
 constructor(world){
  this.world=world;this.position=world.terrain.surfaceMesh.geometry.getAttribute("position");this.baseHeights=new Float32Array(this.position.count);this.buckets=new Map();this.records=new Map();this.changed=new Set();this.displayValues=new Map();this.frame=-1;this.round=-1;this.interpolationMs=0;this.visible=true;
  for(let index=0;index<this.position.count;index++){this.baseHeights[index]=this.position.getZ(index);const key=Math.floor(this.position.getX(index)/bucketSize)+":"+Math.floor(this.position.getY(index)/bucketSize);if(!this.buckets.has(key))this.buckets.set(key,[]);this.buckets.get(key).push(index);}
 }

 samples(definition){
  const x=definition.x/fixed,y=definition.y/fixed,radius=definition.radius,indices=new Set();for(let row=Math.floor((y-radius)/bucketSize);row<=Math.floor((y+radius)/bucketSize);row++)for(let column=Math.floor((x-radius)/bucketSize);column<=Math.floor((x+radius)/bucketSize);column++)for(const index of this.buckets.get(column+":"+row)??[])indices.add(index);const samples=[];
  for(const index of indices){const dx=rounded(this.position.getX(index)-x),dy=rounded(this.position.getY(index)-y),distance=rounded(Math.sqrt(rounded(dx*dx+dy*dy)));if(distance<=radius)samples.push({index,distance});}return samples;
 }

 sync(match,team,definitions){
  if(this.round!==match.round){this.reset();this.round=match.round;}if(this.frame!==match.frame){this.frame=match.frame;this.interpolationMs=0;}const active=new Set();
  for(const definition of definitions){
   if(definition.kind!=="terrain-ripple"||definition.begin>match.frame||definition.until<=match.frame||!match.units.has(definition.source)||match.vision.stateAt(team,definition.x,definition.y)!==2)continue;
   if(![definition.x,definition.y,definition.begin,definition.until,definition.durationMs,definition.radius,definition.depth,definition.count].every(Number.isSafeInteger)||definition.durationMs<=0||definition.radius<=0||definition.count!==1||![definition.spaceWave,definition.timeWave,definition.startRatio].every(Number.isFinite))throw Error("Invalid original terrain ripple descriptor");
   const location=[definition.x,definition.y,definition.radius].join(":"),previous=this.records.get(definition.key);this.records.set(definition.key,{definition,samples:previous?.location===location?previous.samples:this.samples(definition),location});active.add(definition.key);
  }
  for(const key of this.records.keys())if(!active.has(key))this.records.delete(key);this.sample(this.interpolationMs);
 }

 displacement(definition,distance,elapsedMs){
  const progress=rounded(elapsedMs/definition.durationMs);if(progress<0||progress>=1)return 0;const initialRadius=rounded(definition.radius*definition.startRatio),movingRadius=rounded(initialRadius+(definition.radius-initialRadius)*progress);if(distance>movingRadius)return 0;const spatial=rounded(Math.max(0,Math.min(1,distance/definition.radius))),spacePhase=rounded(nativePi*definition.spaceWave),timePhase=rounded(nativePi*definition.timeWave),phase=rounded(rounded(timePhase*progress)+spacePhase*spatial),wave=rounded(Math.sin(phase)),value=rounded(rounded(-definition.depth*wave)*(1-progress));return definition.limitNegative?Math.min(0,value):value;
 }

 sample(interpolationMs=0){
  this.interpolationMs=Math.max(0,Math.min(50,interpolationMs));if(!this.records.size&&!this.changed.size&&!this.displayValues.size)return;const deltas=new Map();for(const {definition,samples}of this.records.values()){const elapsed=(this.frame-definition.begin)*50+this.interpolationMs;for(const {index,distance}of samples){const delta=this.displacement(definition,distance,elapsed);if(delta!==0)deltas.set(index,(deltas.get(index)??0)+delta);}}this.displayValues=new Map([...deltas].map(([index,delta])=>[index,rounded(this.baseHeights[index]+delta)]));this.write(this.visible?this.displayValues:new Map());
 }

 animate(elapsedMs){if(this.records.size)this.sample(this.interpolationMs+elapsedMs);}

 write(values){
  const touched=new Set([...this.changed,...values.keys()]);if(!touched.size)return;for(const index of this.changed)this.position.setZ(index,this.baseHeights[index]);this.changed.clear();for(const [index,value]of values){this.position.setZ(index,value);if(this.position.getZ(index)!==this.baseHeights[index])this.changed.add(index);}const indices=[...touched],first=Math.min(...indices),last=Math.max(...indices);this.position.clearUpdateRanges();this.position.addUpdateRange(first*3,(last-first+1)*3);this.position.needsUpdate=true;
 }

 setVisible(value){this.visible=Boolean(value);this.write(this.visible?this.displayValues:new Map());}

 reset(){this.records.clear();this.displayValues.clear();this.write(new Map());this.visible=true;this.interpolationMs=0;this.frame=-1;}

 inspect(){
  let maximum=0;for(const index of this.changed)maximum=Math.max(maximum,Math.abs(Math.round((this.position.getZ(index)-this.baseHeights[index])*1000)));return {active:[...this.records.values()].map(({definition})=>({key:definition.key,source:definition.source,x:definition.x,y:definition.y,begin:definition.begin,until:definition.until,durationMs:definition.durationMs,radius:definition.radius,depth:definition.depth,count:definition.count,spaceWaveBasisPoints:Math.round(definition.spaceWave*10000),timeWaveBasisPoints:Math.round(definition.timeWave*10000),startRatioBasisPoints:Math.round(definition.startRatio*10000)})),changedVertices:this.changed.size,maximumDisplacementMilli:maximum,nativeSpatialFunctionDerived:true,nativeRuntimeObserved:false,clockProfile:"normalized-count-one-progress-pending-native-clock-proof"};
 }
}
