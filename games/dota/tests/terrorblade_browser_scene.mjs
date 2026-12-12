import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const terrorbladeAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=terrorbladeAudio.platform;

function terrorbladeIcon(slot,model){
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

function terrorbladeInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.terrorblade.abilities.map((id,slot)=>terrorbladeIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

async function terrorbladeState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),instance=field.dynamic.get(hero.id).instance;
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return {frame:match.frame,enemyHp:enemy.hp,hp:hero.hp,errors:terrorbladeAudio.inspect().errors,form:match.blueprint(hero).id,
  alternate:instance.alternate,sequence:instance.source.model.sequences[instance.sequenceIndex]?.name,range:match.stats(hero).range,scale:instance.scale.x,
  sounds:match.events.filter(e=>e.kind==="skillSound"&&e.source===hero.id).map(e=>e.key)};
}

async function terrorbladeImage(ability){
 const unit=[...stream.state.units.values()].find(value=>value.hp>0&&value.ability===ability);
 if(!unit)throw Error("Image was not summoned for "+ability);
 for(let attempt=0;attempt<12;attempt++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const mesh=field.dynamic.get(unit.id)?.instance;
  if(!mesh)continue;
  const sample=pixels([{kind:"image",mesh}]);
  if(sample.pixels>=4)return {...sample,model:mesh.source.path,opacity:mesh.nativeOpacityByte,owner:unit.ownerActor,controllable:unit.controllable};
  advance();
 }
 throw Error("No visible summoned image for "+ability);
}

Object.assign(window.registeredEffects,{terrorbladeInitial,terrorbladeState,terrorbladeImage});
