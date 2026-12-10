import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit,heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {DotaSound}from "../web/sound.mjs";
import {ModelSoundEvents}from "../web/model-sounds.mjs";
import {MissFeedback}from "../web/miss-feedback.mjs";

const errors=[];
window.addEventListener("error",event=>errors.push(event.message));
window.addEventListener("unhandledrejection",event=>errors.push(String(event.reason)));
const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector("canvas"),assets,scene);
 await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 let frozenVisuals=false;
 const animate=field.animate.bind(field);field.animate=elapsed=>animate(frozenVisuals?0:elapsed);
 const texts=new MissFeedback(root,world,data.attackRules.text);
 const sound=new DotaSound(root);await sound.prepare(assets,data.sounds);
 world.modelSounds=new ModelSoundEvents(data.modelSounds,key=>sound.play(key));
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 const key=new URLSearchParams(location.search).get("hero")??"skeletonKing";
 for(const [actor,picked]of [[0,key],[1,"sniper"]]){match.apply({actor,type:"pick",arg:heroes.indexOf(picked),sequence:1,frame:match.frame+1});match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);
 let origin;
 for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64){
  if(match.nav.walkable(x,y)&&match.nav.walkable(x+600,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+600)*256,y*256)){origin=[x,y];break;}
 }
 if(!origin)throw Error("Missing original-map hero effect fixture");
 Object.assign(hero,worldPoint(...origin),{level:16,skills:[1,1,1,1],idleAggro:false,order:{type:"hold"}});
 Object.assign(target,worldPoint(origin[0]+600,origin[1]),{level:16,idleAggro:false,order:{type:"hold"}});
 match.updateVitals(hero);match.updateVitals(target);heroKit(hero.key).onLearn?.(match,hero,1);
 const definition=data.creeps.sentinel.ranged,ranged=baseUnit(match.nextId++,"creep",0,definition.id,[origin[0]+220,origin[1]+100],definition.hp);
 Object.assign(ranged,{role:"ranged",lane:"middle",order:{type:"hold"},idleAggro:false,nextAttack:100000,nextPath:100000});match.units.set(ranged.id,ranged);
 world.cameraTarget=[origin[0]+260,origin[1]];world.updateCamera();
 let seen=match.eventId,checkpoint;
 const sync=()=>{
  match.vision.update(match,true);field.lastFrame=-1;field.sync(match,0);field.fog.update(match,0);
  for(const event of match.events)if(event.n>seen){field.effect(event,match);if(event.kind==="skillText")texts.event(event,match);seen=event.n;}
  texts.update(match);
 };
 sync();world.setSelected(world.hero);world.selectPortrait(world.hero);
 root.querySelector(".dota-loading").hidden=true;
 world.onFrame=()=>{field.sync(match,0);texts.update(match);};
 const baseline=match.checkpoint();
 window.heroEffectsTest={
  advance:count=>{for(let n=0;n<count;n++){match.advance();sync();}},
  cast:()=>{
   match.apply({actor:0,type:"cast",arg:0,target:target.id,sequence:match.sequences[0]+1,frame:match.frame+1});
   for(let n=0;n<40&&!match.effects.some(effect=>effect.kind==="spell");n++){match.advance();sync();}
   if(!match.effects.some(effect=>effect.kind==="spell"))throw Error("Hero projectile was not launched");
   return match.frame;
  },
  impact:()=>{
   for(let n=0;n<60&&!match.events.some(event=>event.kind==="impact"&&event.source===hero.id);n++){match.advance();sync();}
   checkpoint=match.checkpoint();return match.frame;
  },
  inspect:()=>({frame:match.frame,hero:match.hero(0),target:match.hero(1),ranged:match.units.get(ranged.id),night:match.isNight(),sight:match.sight(match.hero(0)),effects:field.visuals.inspect(),texts:texts.inspect(),soundEvents:world.modelSounds.inspect(),playedSounds:sound.played,audioState:sound.context?.state,animation:field.dynamic.get(hero.id).instance.source.model.sequences[field.dynamic.get(hero.id).instance.sequenceIndex].name,checksum:match.checksum(),errors:[...errors,...world.errors,...field.visuals.emitters.errors]}),
  restore:()=>{field.visuals.reset();match.restore(checkpoint);seen=match.eventId;sync();},
  death:()=>{match.damage(match.hero(1),match.hero(0),match.hero(0).hp*2,"pure");sync();return match.frame;},
  hide:()=>{Object.assign(match.hero(1),worldPoint(6000,6000));sync();},
  reset:()=>{field.visuals.reset();match.restore(baseline);seen=match.eventId;sync();},
  save:()=>{checkpoint=match.checkpoint();return match.checksum();},
  freezeVisuals:elapsedMs=>{frozenVisuals=true;for(const item of field.visuals.attachments.values())item.mesh.elapsed=elapsedMs;field.animate(0);return elapsedMs;},
  resumeVisuals:()=>{frozenVisuals=false;},
  castSkill:(slot,recipient="enemy")=>{
   const current=match.hero(0),victim=heroKit(current.key).target(slot)==="none"?null:recipient==="ally"?ranged:recipient==="self"?current:match.hero(1);
   current.mana=current.maxMana;current.cooldowns[slot]=0;
   match.apply({actor:0,type:"cast",arg:slot,target:victim?.id??0,sequence:match.sequences[0]+1,frame:match.frame+1});
   const begin=match.eventId;
   for(let n=0;n<80&&!match.events.some(event=>event.n>begin&&event.kind==="cast"&&event.source===current.id);n++){match.advance();sync();}
   const cast=match.events.find(event=>event.n>begin&&event.kind==="cast"&&event.source===current.id);
   if(!cast)throw Error("Original hero spell did not execute");
   return cast.frame;
  },
  setupLich:()=>{
   const victim=match.hero(1);victim.hp=victim.maxHp=1000000;
   const definition=data.creeps.scourge.melee,extra=baseUnit(match.nextId++,"creep",1,definition.id,[origin[0]+340,origin[1]+30],10000);
   Object.assign(extra,{role:"melee",lane:"middle",order:{type:"hold"},idleAggro:false,nextAttack:100000,nextPath:100000});match.units.set(extra.id,extra);
   if(!match.visibleTo(0,extra))throw Error("Original chain bounce fixture is outside sight");sync();return extra.id;
  },
  hideEnemies:()=>{for(const unit of match.units.values())if(unit.team===1&&unit.kind!=="structure")Object.assign(unit,worldPoint(6000,6000));sync();},
  runChain:()=>{
   const first=match.eventId,begin=match.frame;
   while(match.hero(0).skillState?.lich?.chains.length&&match.frame-begin<1000){match.advance();sync();}
   return match.events.filter(event=>event.n>first&&event.kind==="impact"&&event.skill===3);
  },
  visualPixels:(phase="fire")=>{
   const renderer=world.renderer,gl=renderer.getContext(),width=world.canvas.width,height=world.canvas.height;
   const before=new Uint8Array(width*height*4),after=new Uint8Array(before.length);
   const meshes=[...field.visuals.attachments.values(),...field.visuals.skillEffects.values()].filter(item=>item.phase===phase||item.kind===phase).map(item=>item.mesh),hidden=new Set(meshes);
   const emitters=field.visuals.emitters,particles=emitters.particles,states=emitters.states;
   const visibility=meshes.map(mesh=>mesh.visible);
   renderer.setScissorTest(false);renderer.setViewport(0,0,width,height);renderer.clear();field.fog.render();gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,before);
   for(const mesh of meshes)mesh.visible=false;
   emitters.particles=particles.filter(particle=>!hidden.has(particle.record.state.instance));emitters.states=new Set([...states].filter(state=>!hidden.has(state.instance)));emitters.draw();
   renderer.clear();field.fog.render();gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,after);
   meshes.forEach((mesh,index)=>mesh.visible=visibility[index]);emitters.particles=particles;emitters.states=states;emitters.draw();renderer.clear();field.fog.render();
   let pixels=0,maximum=0;
   for(let index=0;index<before.length;index+=4){const change=Math.max(...[0,1,2].map(channel=>Math.abs(before[index+channel]-after[index+channel])));if(change>8)pixels++;maximum=Math.max(maximum,change);}
   return {pixels,maximum,phase,scope:"Only the selected original skill model and its own particles, same frame toggled"};
  },
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
