import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const morphlingAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=morphlingAudio.platform;

function morphlingIcon(slot,model){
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

function morphlingInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.morphling.abilities.map((id,slot)=>morphlingIcon(slot===2?5:slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

async function morphlingState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),instance=field.dynamic.get(hero.id).instance;
 await new Promise(resolve=>requestAnimationFrame(resolve));
 const stats=match.stats(hero);
 return {frame:match.frame,agi:stats.AGI,str:stats.STR,hp:hero.hp,maxHp:hero.maxHp,enemyHp:enemy.hp,errors:morphlingAudio.inspect().errors,
  opacity:instance.nativeOpacityByte,x:hero.x,y:hero.y,stunUntil:enemy.stunUntil,returning:Boolean(hero.skillState?.morphling?.replica),
  texts:match.events.filter(e=>e.floatingText).map(e=>e.text)};
}

async function morphlingImage(){
 const unit=[...stream.state.units.values()].find(value=>value.hp>0&&value.ability==="A0G8");
 if(!unit)throw Error("Replicate produced no image");
 for(let attempt=0;attempt<12;attempt++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const mesh=field.dynamic.get(unit.id)?.instance;
  if(!mesh)continue;
  const sample=pixels([{kind:"image",mesh}]);
  if(sample.pixels>=4)return {...sample,model:mesh.source.path,owner:unit.ownerActor,controllable:unit.controllable};
  advance();
 }
 throw Error("No visible image for Replicate");
}

Object.assign(window.registeredEffects,{morphlingIcon,morphlingInitial,morphlingState,morphlingImage});
