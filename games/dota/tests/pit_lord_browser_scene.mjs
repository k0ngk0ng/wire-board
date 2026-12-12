import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const pitLordAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=pitLordAudio.platform;

function pitLordIcon(slot,model){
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

function pitLordInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.pitLord.abilities.map((id,slot)=>pitLordIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

function pitLordState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),current=hero.skillState.pitLord;
 return {frame:match.frame,enemyHp:enemy.hp,errors:pitLordAudio.inspect().errors,loops:[...world.sound.loops.values()].map(item=>item.key),
  sounds:match.events.filter(e=>e.kind==="skillSound"&&e.source===hero.id).map(e=>({key:e.key,global:e.global,x:e.x,y:e.y})),
  rooted:enemy.skillState?.roots?.some(entry=>entry.until>match.frame)??false,rift:current.rift?.target??0,
  aura:enemy.skillState?.buffs?.includes("B01L")??false,cancel:document.querySelector('[data-command="cast-5"]')!==null};
}

async function pitLordDestination(){
 const match=stream.state;
 const creep=[...match.units.values()].find(unit=>unit.team===0&&unit.kind==="creep"&&unit.role==="melee");
 Object.assign(creep,worldPoint(-1000,1020),{hp:creep.maxHp,nextPath:10000,nextAttack:10000,idleAggro:false,route:[],cursor:0,order:{type:"hold"}});
 match.unitBodies.invalidate();match.vision.update(match,true);sync();
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return {unit:creep.id,point:clickable(field.dynamic.get(creep.id))};
}

Object.assign(window.registeredEffects,{pitLordIcon,pitLordInitial,pitLordState,pitLordDestination});
