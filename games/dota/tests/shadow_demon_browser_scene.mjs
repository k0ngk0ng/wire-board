import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const shadowDemonAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=shadowDemonAudio.platform;

function shadowDemonIcon(slot,model){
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

function shadowDemonInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.shadowDemon.abilities.map((id,slot)=>shadowDemonIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

function shadowDemonState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),current=hero.skillState?.shadowDemon;
 return {frame:match.frame,enemyHp:enemy.hp,errors:shadowDemonAudio.inspect().errors,hidden:Boolean(enemy.hidden),
  stacks:enemy.skillState?.nativeIntegers?.[627]??0,curse:current?.curses?.length??0,purges:current?.purges?.length??0,
  release:document.querySelector('[data-command="cast-5"]')!==null,
  text:match.events.filter(e=>e.floatingText).map(e=>e.text),
  sounds:match.events.filter(e=>e.kind==="skillSound"&&e.source===hero.id).map(e=>e.key)};
}

async function shadowDemonImages(){
 const match=stream.state;
 for(let i=0;i<60&&match.hero(1).hidden;i++)advance();
 const images=[...match.units.values()].filter(unit=>unit.ability==="A1S5"&&unit.hp>0);
 if(images.length!==2)throw Error("Disruption did not summon two images");
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return images.map(unit=>{
  const mesh=field.dynamic.get(unit.id).instance;
  return {...pixels([{kind:"image",mesh}]),model:mesh.source.path,owner:unit.ownerActor};
 });
}

Object.assign(window.registeredEffects,{shadowDemonIcon,shadowDemonInitial,shadowDemonState,shadowDemonImages});
