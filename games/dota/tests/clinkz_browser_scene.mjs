import {Battlefield}from "../web/battlefield.mjs";
import {OperationStream}from "../web/synchronization.mjs";
import {isInvisible}from "../shared/detection.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {fixed}from "../shared/navigation.mjs";

let field,stream,creepId=0;
const prepare=Battlefield.prototype.prepare,install=OperationStream.prototype.installCheckpoint;
Battlefield.prototype.prepare=async function(){field=this;return prepare.call(this);};
OperationStream.prototype.installCheckpoint=function(checkpoint){stream=this;return install.call(this,checkpoint);};

function state(){
 const match=stream.state,hero=match.hero(0),object=field.dynamic.get(hero.id);
 return {key:hero.key,source:hero.id,frame:match.frame,model:object?.instance.source.path,visible:object?.instance.visible,skills:hero.skills,invisible:isInvisible(match,hero),enemyVisible:match.visibleTo(1,hero),phasing:hero.skillState?.unitCollisionPhasingUntil>match.frame,pactLife:hero.skillState?.clinkz?.pactLife??0,creepHp:match.units.get(creepId)?.hp??0};
}

function arrange(){
 window.registeredEffects.arrange();
 const match=stream.state,hero=match.hero(0),creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===hero.team&&unit.role==="melee");
 creepId=creep.id;Object.assign(creep,worldPoint(-870,650),{hp:creep.maxHp,idleAggro:false,order:{type:"hold"},stunUntil:match.frame+1000});
 match.unitBodies.invalidate();match.vision.update(match,true);
 field.lastFrame=-1;stream.onChange(match,match);
 return state();
}

function targetCreep(){
 const world=field.world,object=field.dynamic.get(creepId),bounds=object.hitBox??object.instance.nativeBounds;
 const unit=stream.state.units.get(creepId);
 object.x=object.goalX=unit.x/fixed;object.y=object.goalY=unit.y/fixed;
 object.instance.position.set(object.x,object.y,world.height(object.x,object.y)+object.flyHeight);
 for(const h of [Math.round((bounds.min.z+bounds.max.z)*object.scale/2),30,55,12]){
  const projected=world.project(object,h);
  for(const dy of [0,-8,8,-20,20])for(const dx of [0,-8,8,-20,20]){
   const p=world.clientPoint(projected[0]+dx,projected[1]+dy),x=Math.round(p.x),y=Math.round(p.y),frame=world.framePoint(x,y);
   if(document.elementFromPoint(x,y)===world.canvas&&world.pick(frame.x,frame.y)===object)return [x,y];
  }
 }
 throw Error("No visible target pixel for allied creep");
}

function icon(slot,path){
 const canvas=document.querySelector('[data-command="cast-'+slot+'"] canvas'),image=field.world.assets.image(path),expected=document.createElement("canvas");
 expected.width=image.width;expected.height=image.height;
 expected.getContext("2d").drawImage(image,0,0);
 if(canvas.width!==expected.width||canvas.height!==expected.height)throw Error("Native icon dimensions differ");
 const get=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
 const actual=get(canvas),original=get(expected);
 let differingChannels=0,paintedPixels=0;
 for(let i=0;i<actual.length;i++){if(actual[i]!==original[i])differingChannels++;if(i%4===3&&actual[i])paintedPixels++;}
 return {path,differingChannels,paintedPixels,width:canvas.width,height:canvas.height};
}

window.clinkzBrowser={arrange,state,targetCreep,icon};
await import("./registered_hero_effects_scene.mjs");
