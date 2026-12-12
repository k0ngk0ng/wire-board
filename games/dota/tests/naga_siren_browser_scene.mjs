import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const nagaSirenAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=nagaSirenAudio.platform;

function nagaSirenIcon(slot,model){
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

function nagaSirenInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.nagaSiren.abilities.map((id,slot)=>nagaSirenIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

function nagaSirenState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 return {frame:match.frame,enemyHp:enemy.hp,errors:nagaSirenAudio.inspect().errors,
  cameraDistance:world.distance,listenerDistance:Math.hypot(world.camera.position.x-enemy.x/fixed,world.camera.position.y-enemy.y/fixed,world.camera.position.z-world.height(enemy.x/fixed,enemy.y/fixed)),
  loops:[...world.sound.loops.values()].map(item=>item.key),sleeping:match.isSleeping(enemy),invulnerable:enemy.invulnerable,
  rooted:enemy.skillState?.roots?.some(entry=>entry.until>match.frame)??false,song:hero.skillState?.nagaSiren?.song?.count??0};
}

function nagaSirenZoom(distance){
 world.zoomAt((world.frameWidth??1600)/2,(world.frameHeight??1200)/2,distance/world.distance);
 sync();
 return nagaSirenState();
}

async function nagaSirenImages(){
 const match=stream.state;
 for(let n=0;n<10&&match.hero(0).hidden;n++)advance();
 const copies=[...match.units.values()].filter(unit=>unit.hp>0&&unit.ability==="A063");
 if(copies.length!==3)throw Error("Mirror Image did not summon three copies");
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return copies.map(unit=>{
  const mesh=field.dynamic.get(unit.id).instance;
  return {...pixels([{kind:"mirror",mesh}]),model:mesh.source.path,owner:unit.ownerActor};
 });
}

Object.assign(window.registeredEffects,{nagaSirenInitial,nagaSirenState,nagaSirenImages,nagaSirenIcon,nagaSirenZoom});
