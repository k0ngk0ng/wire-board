function soundPosition(instance,node,origin){
 const bone=instance.bones?.[node.objectId],pivot=instance.source.model.pivotPoints?.[node.objectId];
 if(bone&&pivot){
  const point=bone.position.clone().fromArray(pivot).applyMatrix4(bone.matrixWorld);
  if([point.x,point.y,point.z].every(Number.isFinite))return {x:point.x,y:point.y,z:point.z};
 }
 return origin&&[origin.x,origin.y,origin.z].every(Number.isFinite)?{x:origin.x,y:origin.y,z:origin.z}:null;
}

export class ModelSoundEvents{
 constructor(bindings,play){
  this.bindings=bindings??{};this.play=play;this.cursors=new WeakMap();this.seen=new Set();this.recent=[];
 }

 sample(instance,token,recovered=false,origin){
  const model=instance.source.model,sequence=model.sequences[instance.sequenceIndex];
  if(!sequence)return;
  const now=Math.max(0,Math.round(instance.elapsed)),cursor=this.cursors.get(instance);
  const same=cursor?.token===token&&cursor.sequence===instance.sequenceIndex;
  const before=same&&now>=cursor.elapsed?cursor.elapsed:recovered?now:-1;
  this.cursors.set(instance,{token,sequence:instance.sequenceIndex,elapsed:now});
  if(before===now)return;
  const candidates=[];
  for(const node of model.eventObjects){
   if(!/^SND/i.test(node.name))continue;
   const event=node.name.slice(4).trim(),binding=this.bindings[event];
   if(!binding)continue;
   const global=node.globalSequenceId>=0,begin=global?0:sequence.interval[0];
   const duration=Math.max(1,Math.round(global?model.globalSequences[node.globalSequenceId]:sequence.interval[1]-begin));
   const loops=global||!sequence.nonLooping&&!instance.effectOneShot;
   for(const frame of node.tracks){
    const offset=frame-begin;
    if(offset<0||offset>duration)continue;
    let cycle=loops?Math.max(0,Math.floor((before-offset)/duration)+1):0;
    for(let count=0;count<32;count++,cycle++){
     const at=offset+cycle*duration;
     if(at>now||!loops&&cycle>0)break;
     if(at<=before)continue;
     const position=soundPosition(instance,node,origin);
     candidates.push({event,key:binding.key,token,atMs:at,sequence:instance.sequenceIndex,...(position?{origin:position}:{})});
    }
   }
  }
  candidates.sort((a,b)=>a.atMs-b.atMs||a.event.localeCompare(b.event));
  for(const event of candidates){
   const identity=[event.token,event.sequence,event.event,event.atMs].join(":");
   if(this.seen.has(identity))continue;
   this.seen.add(identity);if(this.seen.size>2048)this.seen.delete(this.seen.values().next().value);
   this.recent.push(event);if(this.recent.length>64)this.recent.shift();
   this.play(event.key,event);
  }
 }

 reset(){this.cursors=new WeakMap();this.seen.clear();this.recent=[];}
 inspect(){return [...this.recent];}
}
