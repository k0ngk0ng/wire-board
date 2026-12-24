import data from "../shared/animation-data.json" with {type:"json"};
import {catalog} from "../shared/catalog.mjs";

const terrainIndexes={badlands:0,space:1,installation:2,ashworld:3,jungle:4,desert:5,ice:6,twilight:7};
export class ClassicConstruction{
 constructor(metadata,sprites){this.metadata=metadata;this.sprites=sprites;this.states=new Map();}
 random(state,limit){state.seed=(Math.imul(state.seed,22695477)+1)>>>0;return (state.seed>>>16&32767)%limit;}
 execute(state,terrain){
  if(state.ended)return;if(state.wait){state.wait--;return;}
  for(let steps=0;steps<4096;steps++){
   const instruction=data.program[state.pc];if(!instruction)throw Error("施工图像程序地址不符");const op=instruction[0];state.pc=instruction[1];
   if(op===0||op===1)state.frame=instruction[2]+(op===1?terrainIndexes[terrain]??4:0);
   else if(op===2)state.x=instruction[2];else if(op===3)state.y=instruction[2];else if(op===4){state.x=instruction[2];state.y=instruction[3];}
   else if(op===5||op===6){const duration=op===5?instruction[2]:instruction[2]+this.random(state,256)%(instruction[3]-instruction[2]+1);if(duration<1)throw Error("施工图像等待不符");state.wait=duration-1;return;}
   else if(op===7)state.pc=instruction[2];
   else if(op===22){state.ended=true;return;}
   else if(op===30){if(this.random(state,256)<=instruction[2])state.pc=instruction[3];}
   else if(op===50)state.hidden=true;else if(op===51)state.hidden=false;
   else if(op===53){state.returnAddress=state.pc;state.pc=instruction[2];}
   else if(op===54){if(!state.returnAddress){state.ended=true;return;}state.pc=state.returnAddress;state.returnAddress=0;}
   else if(op===48){state.wait=10;return;}
  }
  throw Error("施工图像程序没有停止点");
 }
 visual(game,unit,imageId,animation,age){
  const key=unit.id+":"+unit.kind+":"+imageId+":"+animation,seed=(Math.imul(game.initialSeed??1161,1103515245)^Math.imul(unit.id,2654435761)^imageId)>>>0;let state=this.states.get(key);
  if(!state||state.age>age||state.origin!==seed){const entries=data.scripts[data.images[imageId][0]];state={origin:seed,seed,pc:entries[animation]||entries[0],returnAddress:0,wait:0,frame:0,x:0,y:0,age:-1,ended:false,hidden:false};if(this.states.size>=4096)this.states.delete(this.states.keys().next().value);this.states.set(key,state);}
  while(state.age<age){state.age++;this.execute(state,game.map.terrain);}return state;
 }
 presentation(game,unit){
  const kind=this.metadata.kinds[unit.kind],spec=catalog[unit.kind];if(!kind||!unit.remaining||!spec.w)return null;
  const elapsed=Math.max(0,Math.min(spec.time,spec.time-unit.remaining)),stage=kind.race==="protoss"?0:Math.min(3,Math.floor(elapsed*5/spec.time)),ownImage=stage===3||!kind.constructionImage||![102,103,104,105,325,327,329,330].includes(kind.constructionImage),imageId=kind.race==="protoss"?211:ownImage?kind.imageId:kind.constructionImage,animation=kind.race==="protoss"?0:stage===3?15:[0,13,14][stage],age=kind.race==="protoss"?elapsed:Math.max(0,elapsed-Math.ceil(stage*spec.time/5)),state=this.visual(game,unit,imageId,animation,age);
  let name,frame=state.frame,entry;
  if(kind.race!=="protoss"&&ownImage){name="body-"+unit.kind;entry=this.sprites[unit.kind];}
  else if(kind.race==="protoss"){name="protoss-warp";frame-=2;}
  else if([325,327,329,330].includes(imageId))name=imageId===325?"terran-large":imageId===327?"terran-medium":"terran-small";
  else if(frame>=1&&frame<=9){name="zerg-small";frame=frame<3?0:frame-2;}
  else if(frame>=13&&frame<=18){name="zerg-medium";frame-=13;}
  else if(frame>=22&&frame<=27){name="zerg-large";frame-=22;}
  else throw Error("施工图像缺少原始帧映射："+unit.kind+" / "+imageId+" / "+frame);
  entry??=this.metadata.atlases[name];if(state.hidden)return null;if(!entry?.frames[frame])throw Error("施工图像帧超出图集："+unit.kind+" / "+frame);
  return {entry,frame,atlas:name,imageId,nativeFrame:state.frame,stage:kind.race==="protoss"?"warp":stage,offsetX:state.x,offsetY:state.y,animation};
 }
}
