import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const darkSeerAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=darkSeerAudio.platform;

function darkSeerIcon(slot,model){
 const canvas=document.querySelector('[data-command="cast-'+slot+'"] canvas'),original=world.assets.image(model);
 const expected=document.createElement("canvas");
 expected.width=original.width;expected.height=original.height;
 expected.getContext("2d").drawImage(original,0,0);
 if(canvas.width!==expected.width||canvas.height!==expected.height)throw Error("Native command dimensions differ");
 const channels=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
 const a=channels(canvas),b=channels(expected);
 let differences=0;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])differences++;
 return differences;
}

function darkSeerInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.darkSeer.abilities.map((id,slot)=>darkSeerIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

function darkSeerState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 return {frame:match.frame,speed:match.stats(hero).speed,enemyHp:enemy.hp,errors:darkSeerAudio.inspect().errors,
  sounds:match.events.filter(e=>e.kind==="skillSound"&&e.source===hero.id).map(e=>({key:e.key,global:e.global,x:e.x,y:e.y})),
  shells:hero.skillState?.darkSeer?.shells?.length??0,wall:hero.skillState?.darkSeer?.walls?.[0]};
}

async function darkSeerSelf(){
 const object=field.dynamic.get(stream.state.hero(0).id);
 for(let i=0;i<60;i++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  if(Math.hypot(object.x-object.goalX,object.y-object.goalY)<1)return clickable(object);
 }
 throw Error("Dark Seer movement interpolation did not settle");
}

async function darkSeerCross(){
 const match=stream.state,target=match.hero(1),wall=match.hero(0).skillState.darkSeer.walls[0];
 const x=Math.round(wall.x/fixed)+(target.x>=wall.x?-160:160),y=Math.round(wall.y/fixed);
 const operation={actor:target.actor,type:"move",x,y,sequence:match.sequences[target.actor]+1,frame:match.frame+1};
 if(!match.apply(decodeOperation(encodeOperation(operation))))throw Error("Enemy crossing movement rejected");
 for(let i=0;i<50;i++){
  advance();
  const image=[...match.units.values()].find(unit=>unit.ability==="A0QL"&&unit.hp>0);
  if(!image)continue;
  const object=field.dynamic.get(image.id);
  if(!object)throw Error("Replica is missing from the renderer");
  for(let sample=0;sample<10;sample++){
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const frame=pixels([{kind:"replica",mesh:object.instance}]);
   if(frame.pixels>=4)return {...frame,model:object.instance.source.path,opacity:object.instance.nativeOpacityByte,owner:image.ownerActor};
  }
 }
 throw Error("No visible replica after the enemy crossed the wall");
}

Object.assign(window.registeredEffects,{darkSeerInitial,darkSeerState,darkSeerSelf,darkSeerCross});
