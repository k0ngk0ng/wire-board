export function nativeModelTree(instance){
 const result=[],seen=new Set(),visit=current=>{if(!current||seen.has(current))return;seen.add(current);result.push(current);for(const entry of current.nativeAttachments??[])visit(entry.instance);};visit(instance);return result;
}

export function initializeModelAttachments(instance,factory,team,overrides,ancestry){
 instance.nativeAttachments=[];
 for(const definition of instance.source.model.attachments??[]){
  if(!definition.path?.trim())continue;
  const bone=instance.bones[definition.objectId];if(!bone)continue;
  const child=factory.create(definition.path,team,overrides,ancestry);if(!child)continue;
  child.nativeAttachmentOwner=instance;setAttachmentKey(child,(instance.nativeAttachmentKey?instance.nativeAttachmentKey+"/":"")+definition.objectId);child.position.fromArray(instance.source.model.pivotPoints[definition.objectId]??[0,0,0]);bone.add(child);
  instance.nativeAttachments.push({definition,instance:child,bone});
 }
}

function setAttachmentKey(instance,key){instance.nativeAttachmentKey=key;for(const entry of instance.nativeAttachments??[])setAttachmentKey(entry.instance,key+"/"+entry.definition.objectId);}

function visibleAge(instance,definition,frame,sequence,visibility){
 const animation=definition.animations?.find(value=>value.name==="KATV"),elapsed=Math.max(0,Math.round(instance.nativeAttachmentAgeMs??instance.elapsed));if(!animation||!animation.frames.length)return elapsed;
 const global=animation.globalSequenceId>=0,begin=global?0:sequence?.interval[0]??0,duration=Math.max(1,global?instance.source.model.globalSequences[animation.globalSequenceId]:((sequence?.interval[1]??1)-begin)),cycle=global||!instance.effectOneShot?Math.floor(elapsed/duration):0,time=global?elapsed%duration:frame,keys=Array.from(animation.frames).map((value,index)=>({frame:value,value:Math.round(animation.values[index][0]*10000)})).filter(value=>value.frame>=begin&&value.frame<=begin+duration);
 if(!keys.some(value=>value.value<=0))return elapsed;
 let start=begin,previous=keys[0]?.value??10000;
 for(const key of keys){if(key.frame>time)break;if(key.value>0&&previous<=0)start=key.frame;previous=key.value;}
 return visibility>0?Math.max(0,elapsed-cycle*duration-(start-begin)):elapsed;
}

function childSequence(instance,age){
 const sequences=instance.source.model.sequences,birth=sequences.findIndex(value=>/^birth\b/i.test(value.name)),stand=sequences.findIndex(value=>/^stand\b/i.test(value.name)),duration=birth>=0?Math.max(0,sequences[birth].interval[1]-sequences[birth].interval[0]):0;
 if(birth>=0&&age<duration){instance.sequenceIndex=birth;instance.elapsed=age;instance.effectOneShot=true;}
 else if(stand>=0){instance.sequenceIndex=stand;instance.elapsed=Math.max(0,age-duration);instance.effectOneShot=Boolean(sequences[stand].nonLooping);}
 else{instance.sequenceIndex=Math.max(0,birth);instance.elapsed=age;instance.effectOneShot=true;}
}

export function updateModelAttachments(instance,camera,sample,frame,sequence){
 for(const entry of instance.nativeAttachments??[]){
  const definition=entry.definition,child=entry.instance,visibility=Math.max(0,Math.min(10000,Math.round(sample(definition,"KATV",frame,instance.nativeGlobalElapsedMs??instance.elapsed,instance.source.model.globalSequences,[1],sequence?.interval)[0]*10000))),age=visibleAge(instance,definition,frame,sequence,visibility);
  child.visible=instance.visible&&visibility>0;child.nativeAttachmentAgeMs=age;child.nativeGlobalElapsedMs=age;child.nativeOpacityByte=Math.round((instance.nativeOpacityByte??255)*visibility/10000);child.nativeTint=instance.nativeTint;childSequence(child,age);child.updateAnimation(0,camera);
 }
}
