import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {hexForm}from "./status.mjs";
import {isScriptUnitRetained}from "./script-unit-references.mjs";

export const deathPhaseProfile="complete-mdx-death-then-original-misc-preview";

function animations(definition){
 if(Array.isArray(definition.deathVisual?.animations))return {values:definition.deathVisual.animations,fallback:null};
 return {values:Object.entries(definition.nativeSequences??{}).filter(([name])=>/^(?:death|decay|dissipate)\b/i.test(name)).map(([name,value])=>({index:null,name,...value})),fallback:"legacy-nativeSequences-without-deathVisual"};
}
function schedule(match,appearance,begin){
 const source=animations(appearance),alternate=appearance.animationProperties.includes("alternate"),values=source.values.filter(value=>/\balternate\b/i.test(value.name)===alternate&&Number.isSafeInteger(value.durationMs)&&value.durationMs>0),find=pattern=>values.find(value=>pattern.test(value.name)),death=find(/^death\b/i),phases=[];
 function add(phase,animation,duration,field){if(!animation)return;const phaseDurationMs=Number.isSafeInteger(duration)&&duration>0?duration:animation.durationMs,start=phases.at(-1)?.until??begin;phases.push({phase,sequence:animation.name,sequenceIndex:animation.index??null,sequenceBeginMs:animation.beginMs??null,sequenceEndMs:animation.endMs??null,sequenceDurationMs:animation.durationMs,phaseDurationMs,begin:start,until:start+ticks(phaseDurationMs),timingField:field??"MDX.SEQS.duration",timingFallback:field&&(!Number.isSafeInteger(duration)||duration<=0)?"source-field-missing-use-mdx-duration":source.fallback});}
 add("death",death,death?.durationMs);
 if(!death||!Number.isSafeInteger(appearance.deathVisual?.deathType)||!(appearance.deathVisual.deathType&2))return phases;
 const timing=match.data.rules.nativeDeath??{},dissipate=find(/^dissipate\b/i);
 if(dissipate)add("dissipate",dissipate,timing.dissipateMs,"Misc.DissipateTime");
 else{
  const flesh=find(/^decay\s+flesh\b/i),bone=find(/^decay\s+bone\b/i),generic=find(/^decay(?:\s+alternate)?$/i);
  add("decay-flesh",flesh,timing.decayMs,"Misc.DecayTime");add("decay-bone",bone,timing.boneDecayMs,"Misc.BoneDecayTime");
  if(!flesh&&!bone)add("decay",generic,appearance.kind==="structure"?timing.structureDecayMs:timing.boneDecayMs,appearance.kind==="structure"?"Misc.StructureDecayTime":"Misc.BoneDecayTime");
 }
 return phases;
}
function currentPhase(record,index){const phase=record.phases[index];return {...record,...phase,phaseIndex:index,key:`corpse:${record.deathId}:${phase.phase}`};}

function rootedFacingMilliRadians(unit,definition){
 const degrees=definition.rootFacing;if(unit.kind!=="structure"||definition.nativeRootAbility!=="Aro1"&&definition.nativeRootAbility!=="Aro2"||definition.rootedTurning!==false||!Array.isArray(definition.animationProperties)||!definition.animationProperties.includes("alternate")||!Number.isSafeInteger(degrees)||degrees<0||degrees>=360)return undefined;
 return Math.round(degrees*Math.PI/180*1000);
}

export function captureUnitDeathAppearance(match,unit){
 const base=match.blueprint(unit),form=hexForm(match,unit)??(unit.key==="sven"&&unit.strengthUntil>match.frame?match.data.abilities.A1WH?.transform:null),definition=form?{...base,...form}:base,source=form?.model&&form.model!==base.model?form:definition,facingMilliRadians=rootedFacingMilliRadians(unit,definition);
 return structuredClone({kind:unit.kind,model:definition.model??null,modelScale:definition.modelScale??1,modelScaleBasisPoints:match.stats(unit).modelScaleBasisPoints??10000,vertexColor:definition.vertexColor??null,animationProperties:definition.animationProperties??[],defaultFlyHeightFixed:definition.defaultFlyHeightFixed??Math.round((definition.defaultFlyHeight??0)*fixed),deathMs:definition.deathMs,deathVisual:source.deathVisual,nativeSequences:source.nativeSequences,...(facingMilliRadians===undefined?{}:{facingMilliRadians})});
}

export function markUnitDeath(match,unit,appearance=captureUnitDeathAppearance(match,unit)){
 const duration=Number.isSafeInteger(appearance.deathMs)&&appearance.deathMs>=0?appearance.deathMs:1000;unit.diedAt=match.frame;unit.removeAt=match.frame+ticks(duration);unit.deathSerial=(unit.deathSerial??0)+1;match.unitBodies.invalidate();
 if(!appearance.model)return;
 const phases=schedule(match,appearance,match.frame);if(!phases.length)return;
 const record={kind:"unit",source:unit.id,...(unit.ownerHeroId!==undefined?{ownerHeroId:unit.ownerHeroId}:{}),team:unit.team,hidden:unit.hidden??false,deathId:`${match.round}:${unit.id}:${match.frame}:${unit.deathSerial}`,diedAt:match.frame,deathMs:duration,model:appearance.model,scale:Number(appearance.modelScale)*appearance.modelScaleBasisPoints/10000,vertexColor:appearance.vertexColor,animationProperties:appearance.animationProperties,playerColor:unit.playerColor??(unit.team===0?0:6),loop:false,x:unit.x,y:unit.y,height:(unit.skillState?.nativeFlyHeightFixed??appearance.defaultFlyHeightFixed??0)/fixed,facingMilliRadians:appearance.facingMilliRadians??unit.facing??0,phaseProfile:deathPhaseProfile,nativeTimingObserved:false,phases};
 match.corpses.push(currentPhase(record,0));
}

export function updateUnitDeathVisuals(match){
 for(const unit of match.units.values())if(unit.hp>0&&unit.diedAt!==undefined){delete unit.diedAt;delete unit.removeAt;}
 const next=[];for(const record of match.corpses){if((match.units.get(record.source)?.hp??0)>0)continue;if(!record.phases){if(record.until>match.frame)next.push(record);continue;}const index=record.phases.findIndex(phase=>phase.begin<=match.frame&&phase.until>match.frame);if(index>=0)next.push(index===record.phaseIndex?record:currentPhase(record,index));}match.corpses=next;
}

export function removeDeadUnits(match){
 for(const unit of match.units.values())if(["creep","summoned","neutral","roshan"].includes(unit.kind)&&unit.hp===0&&unit.removeAt!==undefined&&unit.removeAt<=match.frame&&!isScriptUnitRetained(match,unit.id)&&!match.effects.some(effect=>effect.source===unit.id||effect.target===unit.id))match.units.delete(unit.id);
}
