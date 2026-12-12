import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const pugnaAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=pugnaAudio.platform;

function pugnaIcon(slot,model){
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

function pugnaInitial(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),object=field.dynamic.get(hero.id);
 const body=pixels([{kind:"body",mesh:object.instance}]);
 hero.nextAttack=enemy.nextAttack=match.frame+10000;
 const iconDifferences=match.data.heroes.pugna.abilities.map((id,slot)=>pugnaIcon(slot,match.data.abilities[id].icon));
 return {model:object.instance.source.path,portrait:world.portrait.source.path,bodyPixels:body.pixels,enemyHp:enemy.hp,skills:[...hero.skills],iconDifferences};
}

function pugnaState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 return {frame:match.frame,loops:[...world.sound.loops.values()].map(value=>value.key),errors:pugnaAudio.inspect().errors,
  ethereal:Boolean(enemy.skillState?.ethereal),channeling:Boolean(hero.skillState?.channel),enemyHp:enemy.hp};
}

async function pugnaWard(){
 const unit=[...stream.state.units.values()].find(value=>value.ability==="A09D");
 const mesh=field.dynamic.get(unit.id).instance;
 for(let n=0;n<12;n++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const sample=pixels([{kind:"summon",mesh}]);
  if(sample.pixels>=4||n===11)return {...sample,model:mesh.source.path};
 }
}

function pugnaFlare(){
 const match=stream.state,enemy=match.hero(1);
 enemy.skills[0]=1;
 const op=decodeOperation(encodeOperation({type:"groundCast",arg:0,actor:enemy.actor,sequence:match.sequences[enemy.actor]+1,frame:match.frame+1,x:-360,y:832}));
 if(!match.apply(op))throw Error("Mana flare setup cast rejected");
 for(let i=0;i<40;i++){
  advance();
  const event=match.events.find(value=>value.kind==="pugnaManaFlare"&&value.target===enemy.id);
  if(event)return event;
 }
 throw Error("Missing Nether Ward spell response");
}

async function pugnaLine(type){
 for(let i=0;i<12;i++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const link=[...field.visuals.lightnings.links.values()].find(value=>value.definition.type===type);
  if(!link)continue;
  const sample=pixels([{kind:"lightning",mesh:link.mesh}]);
  if(sample.pixels>=4||i===11)return {...sample,type,texture:link.definition.texture};
 }
 throw Error("Missing lightning "+type);
}

Object.assign(window.registeredEffects,{pugnaInitial,pugnaState,pugnaWard,pugnaFlare,pugnaLine});
