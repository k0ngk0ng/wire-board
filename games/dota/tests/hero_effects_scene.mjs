import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit,heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {abilityCommand,spellCommands,spellTarget,autocastState}from "../shared/ability-commands.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {DotaSound}from "../web/sound.mjs";
import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";
import {ModelSoundEvents}from "../web/model-sounds.mjs";
import {MissFeedback}from "../web/miss-feedback.mjs";
import {fixed}from "../shared/navigation.mjs";
import {isPaused}from "../shared/status.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {nativeModelTree}from "../web/model.mjs";

const errors=[];
window.addEventListener("error",event=>errors.push(event.error?.stack??event.message));
window.addEventListener("unhandledrejection",event=>errors.push(String(event.reason)));
const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector("canvas"),assets,scene);
 await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 new ResizeObserver(()=>world.resize()).observe(root);
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands}),toggleDispatches=[];
 const field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 let frozenVisuals=false,frozenTerrainRipples=false;
 const animate=field.animate.bind(field);field.animate=elapsed=>{animate(frozenVisuals?0:elapsed);if(frozenTerrainRipples)field.visuals.terrainRipples.sample(0);};
 const texts=new MissFeedback(root,world,data.attackRules.text);
 const previewAudio=createHeroEffectsAudio(root),sound=new DotaSound(root,previewAudio.platform);await sound.prepare(assets,data.sounds);
 world.sound=sound;
 world.modelSounds=new ModelSoundEvents(data.modelSounds,(key,event)=>sound.modelEvent(key,event));
 const parameters=new URLSearchParams(location.search),key=parameters.get("hero")??"skeletonKing",roster=parameters.get("players")==="10"?[key,"sniper",...heroes.filter(value=>value!==key&&value!=="sniper").slice(0,8)]:[key,"sniper"];
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel",roster.length===10?{playerTeams:[0,1,1,1,1,1,0,0,0,0]}:{});
 for(const [actor,picked]of roster.entries()){match.apply({actor,type:"pick",arg:heroes.indexOf(picked),sequence:1,frame:match.frame+1});match.advance();}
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
 let seen=match.eventId,checkpoint,treeFixture,hudControls=null,hudRecipient="enemy";
 const operations=[],apply=match.apply.bind(match);
 match.apply=operation=>{const accepted=apply(operation);if(accepted)operations.push({...operation,bytes:encodeOperation(operation).byteLength});return accepted;};
 const sync=()=>{
  match.vision.update(match,true);field.lastFrame=-1;field.sync(match,0);field.fog.update(match,0);
  for(const event of match.events)if(event.n>seen){field.effect(event,match);if(event.kind==="skillText"||event.kind==="interfaceError"||event.floatingText)texts.event(event,match);seen=event.n;}
  sound.sync(match,0,world);
  texts.update(match);
  if(hudControls)hud.update(match,0,world.hero,"",hudControls);
 };
 sync();world.setSelected(world.hero);world.selectPortrait(world.hero);
 root.querySelector(".dota-loading").hidden=true;
 world.onFrame=time=>{field.sync(match,0);texts.update(match);hud.autocastOverlay?.render(time);hud.cooldownOverlay?.render(time);};
 const baseline=match.checkpoint(),baselineCamera=[...world.cameraTarget];
 const issueActorOrder=(actor,type,fields={})=>{const bytes=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});if(!match.apply(decodeOperation(bytes)))throw Error("Actual encoded fixture operation was rejected");return bytes.byteLength;};
 const castActorSkill=(actor,slot,targetActor=1,recipient="enemy")=>{
  const current=match.hero(actor),descriptor=abilityCommand(match,current,slot),targetKind=spellTarget(match,current,slot),victim=recipient==="self"?current:recipient==="ally"?ranged:match.hero(targetActor),previous=match.eventId;
  const type=descriptor.immediateOrder?"abilityOrder":targetKind==="point"||targetKind==="unit-or-point"&&recipient==="point"?"groundCast":"cast",fields=type==="groundCast"?{arg:slot,x:Math.round(victim.x/fixed),y:Math.round(victim.y/fixed)}:{arg:slot,target:targetKind==="none"?0:victim.id};
  issueActorOrder(actor,type,fields);
  if(descriptor.immediateOrder){match.advance();sync();return match.frame;}
  for(let n=0;n<80&&!match.events.some(event=>event.n>previous&&event.kind==="cast"&&event.source===current.id);n++){match.advance();sync();}
  if(!match.events.some(event=>event.n>previous&&event.kind==="cast"&&event.source===current.id))throw Error("Real HUD cast did not reach effect");return match.frame;
 };
 const uiCast=slot=>castActorSkill(0,slot,1,hudRecipient);
 hudControls={intent:()=>null,send:operation=>{issueActorOrder(0,operation.type,operation);match.advance();sync();},target:()=>{},openSkills:()=>{},cast:uiCast,autocast:slot=>{const state=autocastState(match,match.hero(0),slot);issueActorOrder(0,state.enabled?"autocastOff":"autocastOn",{arg:slot});match.advance();sync();},learn:slot=>{issueActorOrder(0,"learn",{arg:slot});match.advance();sync();},back:()=>{},use:()=>{},notify:()=>{},focus:()=>{}};
 const learnActorSkill=(actor,slot)=>{const current=match.hero(actor),rank=Math.max(1,current.skills[slot]);current.skills[slot]=rank-1;current.points=Math.max(1,current.points);issueActorOrder(actor,"learn",{arg:slot});match.advance();match.updateVitals(current);sync();return match.frame;};
 const equipItem=(id,slot=0)=>{const current=match.hero(0);current.inventory[slot]=id===null?null:match.itemRules.newEntry(id,0);match.syncInventory(current);match.updateVitals(current,id!==null);sync();return match.frame;};
 const inspectAutocastCommand=slot=>{hud.update(match,0,world.hero,"",hudControls);if(!hud.autocastOverlay)throw Error("Original MDX autocast overlay is not initialized");return hud.autocastOverlay.inspect(slot);};
 window.addEventListener("keydown",event=>{if(event.repeat)return;const command=spellCommands(match,match.hero(0)).find(value=>String(data.abilities[value.abilityId].hotkey??"").toLowerCase()===event.key.toLowerCase()&&root.querySelector('[data-command="cast-'+value.command+'"]:not(:disabled)'));if(command){event.preventDefault();root.querySelector('[data-command="cast-'+command.command+'"]').click();}});
 window.heroEffectsTest={
  freezeTerrainRipples:()=>{frozenTerrainRipples=true;field.visuals.terrainRipples.sample(0);return field.visuals.terrainRipples.inspect();},
  terrainState:()=>{
   const geometry=world.terrain.surfaceMesh.geometry,hash=values=>{let result=2166136261;for(const value of new Uint8Array(values.buffer,values.byteOffset,values.byteLength))result=Math.imul(result^value,16777619)>>>0;return result.toString(16).padStart(8,"0");},current=match.hero(0),points=[[current.x/fixed,current.y/fixed],[current.x/fixed+300,current.y/fixed],[current.x/fixed+428,current.y/fixed+128]];return {geometry:hash(geometry.getAttribute("position").array),surface:hash(world.terrain.surfaceZ),uv:["cell","tileIds","variants","terrainLight"].map(name=>hash(geometry.getAttribute(name).array)),vision:points.map(([x,y])=>match.vision.height(Math.round(x*fixed),Math.round(y*fixed))),walkable:points.map(([x,y])=>match.nav.walkable(x,y))};
  },
  inspectLocustTarget:enabled=>{
   const target=match.hero(1);target.nativeAbilities=(target.nativeAbilities??[]).filter(value=>value!=="Aloc");if(enabled)target.nativeAbilities.push("Aloc");sync();field.drawBars();const object=field.dynamic.get(target.id),middle=(object.hitBox.min.z+object.hitBox.max.z)*object.scale/2,point=world.project(object,middle);let pickable=false;for(const dx of [-12,0,12])for(const dy of [-12,0,12])if(world.pick(point[0]+dx,point[1]+dy,[object])?.battleId===target.id)pickable=true;const bar=world.project(object,138),barBody=field.overlay.getContext("2d").getImageData(Math.round(bar[0])-25,Math.round(bar[1])-1,50,6).data,miniX=Math.floor((target.x/fixed+8192)/64),miniY=Math.floor((8192-target.y/fixed)/64),miniBody=field.minimap.getContext("2d").getImageData(miniX-3,miniY-3,7,7).data;let barPixels=0,minimapPixels=0;for(let index=0;index<barBody.length;index+=4)if(barBody[index]===223&&barBody[index+1]===71&&barBody[index+2]===53)barPixels++;for(let index=0;index<miniBody.length;index+=4)if(miniBody[index]===239&&miniBody[index+1]===76&&miniBody[index+2]===57)minimapPixels++;return {enabled,visible:object.instance.visible,scriptVisible:match.visibleTo(0,target),pickable,barPixels,minimapPixels};
  },
  inspectActor:actor=>match.hero(actor),
  inspectOperations:()=>operations.map(operation=>({...operation})),
  inspectEvents:(afterEventId=0)=>match.events.filter(event=>event.n>afterEventId),
  inspectUnitStats:id=>match.stats(match.units.get(id)),
  inspectPoint:(x,y)=>({x,y,walkable:match.nav.walkable(x,y),height:match.vision.height(Math.round(x*fixed),Math.round(y*fixed))}),
  inspectTargeting:(slot,targetActor=1)=>{const current=match.hero(0),target=match.hero(targetActor);return {visible:match.visibleTo(current.team,target),canCast:match.canCast(current,slot,target),target:target.id};},
  setSeed:value=>{if(!Number.isSafeInteger(value))throw Error("Fixture seed must be an integer");match.seed=value;return match.frame;},
  setHudRecipient:recipient=>{if(!["enemy","self","ally","point"].includes(recipient))throw Error("Unknown fixture HUD recipient");hudRecipient=recipient;return recipient;},
  issueActorOrder:(actor,type,fields={})=>{const bytes=issueActorOrder(actor,type,fields);match.advance();sync();return {bytes,frame:match.frame};},
  castActorSkill,
  learnSkill:slot=>learnActorSkill(0,slot),
  learnActorSkill,
  equipItem,
  inspectAutocastCommand,
  inspectAutocastFrame:inspectAutocastCommand,
  inspectCooldown:(kind,slot)=>hud.cooldownOverlay.inspect(kind,slot),
  faceHero:value=>{if(!Number.isSafeInteger(value))throw Error("Fixture facing must use integer milliradians");match.hero(0).facing=value;sync();return value;},
  nearbyActor:(actor,dx,dy)=>{const current=match.hero(0),unit=match.hero(actor);Object.assign(unit,worldPoint(current.x/fixed+dx,current.y/fixed+dy),{hp:2000000,maxHp:2000000,idleAggro:false,order:{type:"hold"},nextAttack:0});match.unitBodies.invalidate();sync();return unit.id;},
  setHeroMana:value=>{match.hero(0).mana=Math.min(value,match.hero(0).maxMana);sync();return match.frame;},
  configureSkills:skills=>{const current=match.hero(0),previous=current.skills;current.skills=[...skills];for(let slot=0;slot<skills.length;slot++)if(skills[slot]!==previous[slot])heroKit(current.key).onLearn?.(match,current,slot);match.updateVitals(current);sync();return match.frame;},
  configureActorSkills:(actor,skills)=>{match.hero(actor).skills=[...skills];match.updateVitals(match.hero(actor));sync();return match.frame;},
  equipScepter:()=>{const current=match.hero(0),definition=data.abilities[data.heroes[current.key].abilities[3]],id=definition.scepter.itemIds[0];current.inventory[0]=match.itemRules.newEntry(id,0);match.syncInventory(current);sync();return match.frame;},
  hurtEnemy:amount=>{const before=match.hero(1).hp,value=match.damage(match.hero(0),match.hero(1),amount,"pure");sync();return {before,amount:value,after:match.hero(1).hp};},
  inspectOrdinaryFlights:()=>match.effects.filter(effect=>effect.kind==="attack").map(effect=>({...effect,secondary:Boolean(effect.secondary)})),
  inspectAbilityCommand:(slot,recipient="enemy")=>{hudRecipient=recipient;const current=match.hero(0),definition=data.abilities[abilityCommand(match,current,slot).abilityId],presentation=heroKit(current.key).abilityPresentation?.(match,current,slot),path=presentation?.icon??definition.icon;hud.update(match,0,world.hero,"",hudControls);const button=root.querySelector('[data-command="cast-'+slot+'"]'),canvas=button?.querySelector("canvas"),original=assets.image(path),actual=canvas?.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data,expected=original.getContext("2d").getImageData(0,0,original.width,original.height).data;return {active:button?.dataset.active==="true",disabled:button?.disabled,name:button?.getAttribute("aria-label"),grid:button?.style.gridArea,originalPixelsMatch:Boolean(actual&&actual.length===expected.length&&actual.every((value,index)=>value===expected[index]))};},
  paintAbilityToggle:active=>{
   const current=match.hero(0),definition=data.abilities[data.heroes[current.key].abilities[0]],icon=active?"replaceabletextures\\commandbuttons\\btncancel.blp":definition.icon,kit=heroKit(current.key),beforeChecksum=match.checksum();
   kit.abilityPresentation=(view,unit,slot)=>slot===0?{icon,name:active?"Cancel":definition.name,description:active?"Cancel":"",active}:undefined;
   hud.update(match,0,world.hero,"",{intent:()=>null,send:()=>{},target:()=>{},openSkills:()=>{},cast:slot=>toggleDispatches.push(slot),learn:()=>{},back:()=>{},use:()=>{}});
   const button=root.querySelector('[data-command="cast-0"]'),canvas=button?.querySelector("canvas"),original=assets.image(icon),actual=canvas?.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data,expected=original.getContext("2d").getImageData(0,0,original.width,original.height).data;
   return {active:button?.dataset.active==="true",pressed:button?.getAttribute("aria-pressed"),originalPixelsMatch:Boolean(actual&&actual.length===expected.length&&actual.every((value,index)=>value===expected[index])),beforeChecksum,afterChecksum:match.checksum(),grid:button?.style.gridArea,originalGrid:(definition.button[1]+1)+" / "+(definition.button[0]+1),name:button?.getAttribute("aria-label"),originalHotkey:definition.hotkey,disabled:button?.disabled,count:button?.querySelector(".dota-command-count")?.textContent??null};
  },
  inspectToggleDispatches:()=>[...toggleDispatches],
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
  inspect:()=>({frame:match.frame,started:match.started,heroStats:match.stats(match.hero(0)),hero:match.hero(0),target:match.hero(1),ranged:match.units.get(ranged.id),night:match.isNight(),sight:match.sight(match.hero(0)),effects:field.visuals.inspect(),texts:texts.inspect(),soundEvents:world.modelSounds.inspect(),playedSounds:sound.played,explicitSounds:sound.recent??[],soundVariants:[...sound.clips].map(([key,clips])=>({key,count:Array.isArray(clips)?clips.length:1,expected:data.sounds[key].length})),audioState:sound.context?.state,platformAudio:previewAudio.inspect(),animation:field.dynamic.get(hero.id).instance.source.model.sequences[field.dynamic.get(hero.id).instance.sequenceIndex].name,portraitAnimation:world.portrait?.source.model.sequences[world.portrait.sequenceIndex].name,checksum:match.checksum(),errors:[...errors,...world.errors,...field.visuals.emitters.errors]}),
  restore:()=>{field.visuals.reset();match.restore(checkpoint);seen=match.eventId;sync();},
  death:()=>{match.damage(match.hero(1),match.hero(0),match.hero(0).hp*2,"pure");sync();return match.frame;},
  hide:()=>{Object.assign(match.hero(1),worldPoint(6000,6000));sync();},
  reset:()=>{frozenTerrainRipples=false;hudRecipient="enemy";field.visuals.reset();texts.clear();match.restore(baseline);seen=match.eventId;world.cameraTarget=[...baselineCamera];world.updateCamera();sync();},
  save:()=>{checkpoint=match.checkpoint();return match.checksum();},
  freezeVisuals:elapsedMs=>{frozenVisuals=true;for(const item of field.visuals.attachments.values())item.mesh.elapsed=elapsedMs;field.animate(0);return elapsedMs;},
  resumeVisuals:()=>{frozenVisuals=false;},
  castSkill:(slot,recipient="enemy")=>{
   const current=match.hero(0),victim=spellTarget(match,current,slot)==="none"?null:recipient==="ally"?ranged:recipient==="self"?current:match.hero(1);
   current.mana=current.maxMana;current.cooldowns[abilityCommand(match,current,slot).cooldownSlot]=0;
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
  setupAxe:()=>{
   const current=match.hero(0),victim=match.hero(1);Object.assign(victim,worldPoint(current.x/fixed+200,current.y/fixed),{hp:1000000,maxHp:1000000,nextAttack:0,order:{type:"hold"}});heroKit(current.key).onLearn?.(match,current,2);sync();return match.frame;
  },
  setupTree:(mode="side")=>{
   for(const tree of data.destructibles.entries){
    if(Math.abs(tree.x)>7000*fixed||Math.abs(tree.y)>7000*fixed)continue;
    const x=tree.x/fixed,y=tree.y/fixed;
    for(const [dx,dy]of [[256,0],[-256,0],[0,256],[0,-256]])if(match.nav.walkable(x+dx,y+dy)&&match.nav.walkable(mode==="line"?x+dx/2:x+dx+200,mode==="line"?y+dy/2:y+dy)){
     const tx=mode==="line"?x+dx/2:x+dx+200,ty=mode==="line"?y+dy/2:y+dy;
     if(mode==="line"&&match.vision.height(Math.round((x+dx)*fixed),Math.round((y+dy)*fixed))!==match.vision.height(Math.round(tx*fixed),Math.round(ty*fixed)))continue;
     Object.assign(match.hero(0),worldPoint(x+dx,y+dy));Object.assign(match.hero(1),worldPoint(tx,ty));match.unitBodies.invalidate();sync();
     if(mode==="line"&&!match.canCast(match.hero(0),0,match.hero(1)))continue;
     treeFixture=tree;world.cameraTarget=[x,y];world.updateCamera();sync();return tree;
    }
   }
   throw Error("No original tree with adjacent walkable skill fixture");
  },
  killTree:()=>{const count=match.killTreesInSquare(treeFixture.x,treeFixture.y,0);sync();return count;},
  inspectTree:()=>{const staticObject=world.doodads?.get(treeFixture.id),dynamic=field.treeEffects?.get(treeFixture.id);return {id:treeFixture.id,staticVisible:staticObject?.instance.visible,model:dynamic?.path,sequence:dynamic?.mesh.source.model.sequences[dynamic.mesh.sequenceIndex].name,elapsedMs:Math.round(dynamic?.mesh.elapsed??0),destroyed:match.destroyedTrees,checksum:match.checksum(),errors:[...errors,...world.errors,...field.visuals.emitters.errors]};},
  triggerHelix:()=>{
   const current=match.hero(0),victim=match.hero(1);match.seed=11;match.apply({actor:1,type:"attack",target:current.id,sequence:match.sequences[1]+1,frame:match.frame+1});
   for(let n=0;n<60&&!(current.animationOverride?.until>match.frame);n++){match.advance();sync();}return match.frame;
  },
  moveHero:(dx,dy)=>{const current=match.hero(0);match.apply({actor:0,type:"move",x:Math.round(current.x/256)+dx,y:Math.round(current.y/256)+dy,sequence:match.sequences[0]+1,frame:match.frame+1});match.advance();sync();return match.frame;},
  prepareCulling:()=>{const current=match.hero(0),victim=match.hero(1);match.clearOrder(victim);victim.nextAttack=100000;Object.assign(victim,worldPoint(current.x/256+100,current.y/256));victim.hp=match.rank(current,3).threshold*100;sync();return match.frame;},
  learnAura:()=>{const current=match.hero(0);heroKit(current.key).onLearn?.(match,current,2);sync();return match.frame;},
  castPoint:(slot,dx=900,dy=0)=>{
   const current=match.hero(0);current.mana=current.maxMana;current.cooldowns[abilityCommand(match,current,slot).cooldownSlot]=0;
   const before=match.eventId;match.apply({actor:0,type:"groundCast",arg:slot,x:Math.round(current.x/fixed)+dx,y:Math.round(current.y/fixed)+dy,sequence:match.sequences[0]+1,frame:match.frame+1});
   for(let n=0;n<80&&!match.events.some(event=>event.n>before&&event.kind==="cast");n++){match.advance();sync();}
   const cast=match.events.find(event=>event.n>before&&event.kind==="cast");if(!cast)throw Error("Original point spell did not execute");return cast.frame;
  },
  swapError:()=>{
   const current=match.hero(0),victim=match.hero(1);current.x=treeFixture.x;current.y=treeFixture.y;victim.team=current.team;match.clearOrder(current);current.cooldowns[3]=0;const mana=current.mana,cooldown=current.cooldowns[3],before=match.eventId;
   match.apply({actor:0,type:"cast",arg:3,target:victim.id,sequence:match.sequences[0]+1,frame:match.frame+1});for(let n=0;n<20;n++){match.advance();sync();}
   return {manaBefore:mana,mana:current.mana,cooldownBefore:cooldown,cooldown:current.cooldowns[3],events:match.events.filter(event=>event.n>before),sounds:sound.recent??[],texts:texts.inspect()};
  },
  foreignSkillSound:()=>{const before=sound.played;for(const event of match.events)if(event.kind==="skillSound"&&event.audienceActor===0)sound.event(event,match,1,world);return {before,after:sound.played};},
  setTargetBuffs:ids=>{match.hero(1).buffs=[...ids];sync();return match.frame;},
  pauseCombat:()=>{for(const unit of match.players){match.clearOrder(unit);unit.idleAggro=false;}sync();return match.frame;},
  attackUntil:(kind,keepOrder=false)=>{
   const current=match.hero(0),victim=match.hero(1),before=match.eventId;match.apply({actor:0,type:"attack",target:victim.id,sequence:match.sequences[0]+1,frame:match.frame+1});
   for(let n=0;n<80&&!match.events.some(event=>event.n>before&&event.kind===kind);n++){match.advance();sync();}if(!keepOrder){match.clearOrder(current);current.idleAggro=false;}if(!match.events.some(event=>event.n>before&&event.kind===kind))throw Error("Actual attack did not reach the expected event");return match.frame;
  },
  enemyAttackUntil:(kind,limit=80)=>{const current=match.hero(0),victim=match.hero(1),before=match.eventId;victim.nextAttack=0;issueActorOrder(1,"attack",{target:current.id});for(let n=0;n<limit&&!match.events.some(event=>event.n>before&&event.kind===kind&&event.source===victim.id);n++){match.advance();sync();}match.clearOrder(victim);victim.idleAggro=false;if(!match.events.some(event=>event.n>before&&event.kind===kind&&event.source===victim.id))throw Error("Actual enemy attack did not reach the expected event");return match.frame;},
  viewEffects:team=>{field.visuals.sync(match,team);const result=field.visuals.inspect();field.visuals.sync(match,0);return result;},
  attackFromWind:()=>{
   const current=match.hero(0),victim=match.hero(1);Object.assign(victim,worldPoint(current.x/fixed+100,current.y/fixed));victim.hp=victim.maxHp=1000000;match.vision.update(match,true);const before=match.eventId;
   match.apply({actor:0,type:"attack",target:victim.id,sequence:match.sequences[0]+1,frame:match.frame+1});for(let n=0;n<80&&!match.events.some(event=>event.n>before&&event.kind==="windWalkBackstab");n++){match.advance();sync();}match.clearOrder(current);current.idleAggro=false;return match.events.filter(event=>event.n>before);
  },
  killEnemy:()=>{match.damage(match.hero(0),match.hero(1),match.hero(1).hp*2,"pure");sync();return match.events.filter(event=>event.kind==="bountyGold");},
  foreignGold:(receiver={actor:1,team:0,observer:false},events=match.events.filter(event=>event.kind==="bountyGold"))=>{
   const before=texts.inspect().length,burstsBefore=field.visuals.bursts.length,previous={actor:field.actor,localActor:field.localActor,observer:field.observer};
   Object.assign(field,{actor:receiver.team,localActor:receiver.actor,observer:receiver.observer});
   try{for(const event of events){texts.event(event,match);field.effect(event,match);}return {before,after:texts.inspect().length,burstsBefore,burstsAfter:field.visuals.bursts.length,round:match.round,currentEventId:match.eventId,victimsPresent:events.map(event=>match.units.has(event.target)),captured:events.map(event=>({n:event.n,target:event.target,source:event.source,frame:event.frame,round:match.round}))};}finally{Object.assign(field,previous);}
  },
  setEnemyMana:value=>{match.hero(1).mana=value;sync();return match.frame;},
  setEnemyHealth:value=>{match.hero(1).hp=match.hero(1).maxHp=value;sync();return match.frame;},
  setEnemyCurrentHealth:value=>{match.hero(1).hp=Math.min(value,match.hero(1).maxHp);sync();return match.frame;},
  setEnemyTeam:team=>{match.hero(1).team=team;sync();return match.frame;},
  setHeroHealth:value=>{match.hero(0).hp=Math.min(value,match.hero(0).maxHp);sync();return match.frame;},
  hurtHero:(amount,type="pure")=>{const before=match.hero(0).hp,full=match.damage(match.hero(1),match.hero(0),amount,type);sync();return {before,amount:full,after:match.hero(0).hp};},
  loopSound:(key,token,options={})=>{sound.event({kind:"skillSound",source:match.hero(0).id,key,loop:true,token,global:true,...options,...(options.atCamera?{x:world.cameraTarget[0],y:world.cameraTarget[1]}:{})},match,0,world);},
  stopSound:token=>{sound.event({kind:"skillSoundStop",token},match,0,world);},
  inspectLoops:()=>({audioMs:Math.round((sound.context?.currentTime??0)*1000),played:sound.played,loops:[...sound.loops.values()].map(entry=>({token:entry.token,key:entry.key,nativeLoop:entry.voice?.loop??false,durationMs:Math.round((entry.clip.buffer?.duration??0)*1000),gainMilli:Math.round((entry.gain?.gain.value??0)*1000)})),errors:[...errors,...world.errors]}),
  primeDaggerCritical:()=>{match.seed=0;return match.frame;},
  nearbyEnemy:(dx=600,dy=0)=>{const current=match.hero(0);Object.assign(match.hero(1),worldPoint(current.x/fixed+dx,current.y/fixed+dy));sync();return match.frame;},
  inspectUnitAppearance:actor=>{const unit=match.hero(actor),object=field.dynamic.get(unit.id),instance=object.instance;return {frame:match.frame,unit,model:object.model,scaleMilli:Math.round(object.scale*1000),vertexColor:object.vertexColor,paused:isPaused(match,unit),heightAboveTerrainFixed:Math.round((instance.position.z-world.height(object.x,object.y))*fixed),materialColorsMilli:instance.bindings.filter(binding=>!binding.geoset).map(binding=>binding.mesh.material.color.toArray().map(value=>Math.round(value*1000))),elapsedMs:Math.round(instance.elapsed),sequence:instance.source.model.sequences[instance.sequenceIndex]?.name,oneShot:instance.effectOneShot};},
  inspectForm:(actor=0)=>{const unit=match.hero(actor),object=field.dynamic.get(unit.id),instance=object?.instance,definition=field.appearance(unit),portrait=actor===0?world.portrait:null;world.unitShadows.update();return {definition,body:instance?{model:object.model,sequence:instance.source.model.sequences[instance.sequenceIndex]?.name,elapsedMs:Math.round(instance.elapsed),position:instance.position.toArray(),scaleMillionths:Math.round(instance.scale.x*1000000),heightAboveTerrainFixed:Math.round((instance.position.z-world.height(object.x,object.y))*fixed)}:null,portrait:portrait?{path:world.portraitPath??world.portraitKey.split(":")[0],key:world.portraitKey,cameraAspectMillionths:Math.round(world.portraitCamera.aspect*1000000),canvas:{width:world.canvas.width,height:world.canvas.height},sequence:portrait.source.model.sequences[portrait.sequenceIndex]?.name,elapsedMs:Math.round(portrait.elapsed),independentInstance:portrait!==instance,independentSkeleton:portrait.skeleton!==instance?.skeleton}:null,shadows:world.unitShadows.inspect().records.filter(record=>record.id===unit.id)};},
  inspectBody:(recipient="hero")=>{const unit=recipient==="hero"?match.hero(0):recipient==="enemy"?match.hero(1):recipient==="ally"?ranged:match.units.get(recipient),object=field.dynamic.get(unit.id),definition=field.appearance(unit),stats=match.stats(unit),portrait=unit.id===match.hero(0).id?world.portrait:null;return {model:object?.model,portraitModel:portrait?world.portraitKey.split(":")[0]:null,baseScaleMillionths:Math.round(Number(definition.modelScale??1)*1000000),scaleMillionths:Math.round((object?.instance.scale.x??0)*1000000),portraitScaleMillionths:Math.round((portrait?.scale.x??0)*1000000),modelScaleBasisPoints:stats.modelScaleBasisPoints??10000,radius:definition.collision??0,collision:definition.collision??0,range:stats.range,sight:match.sight(unit),pathingDisabled:unit.pathingDisabled??false,attachmentOwnerScalesMillionths:[...field.visuals.attachments.values()].filter(item=>item.target===unit.id).map(item=>Math.round(item.mesh.scale.x*1000000))};},
  inspectLightningUV:()=>[...field.visuals.lightnings.links.values()].map(link=>({type:link.definition.type,uvFinite:link.mesh.geometry.attributes.uv.array.every(Number.isFinite),positionFinite:link.mesh.geometry.attributes.position.array.every(Number.isFinite)})),
  inspectSummons:()=>[...match.units.values()].filter(unit=>unit.kind==="summoned").map(unit=>{const object=field.dynamic.get(unit.id),instance=object?.instance;return {unit,model:object?.model,sequence:instance?.source.model.sequences[instance.sequenceIndex]?.name};}),
  killSummon:id=>{const unit=match.units.get(id);match.damage(match.hero(1),unit,unit.hp*2,"pure");sync();return match.frame;},
  moveSummon:(id,dx,dy)=>{const unit=match.units.get(id);match.apply({actor:unit.ownerActor,type:"unitMove",unit:id,x:Math.round(unit.x/fixed)+dx,y:Math.round(unit.y/fixed)+dy,sequence:match.sequences[unit.ownerActor]+1,frame:match.frame+1});match.advance();sync();return match.frame;},
  primeNativeCritical:(ability,counter)=>{const unit=match.hero(0);unit.skillState.nativeCriticalPrd??={};unit.skillState.nativeCriticalPrd[ability]={counter};return match.frame;},
  audienceText:(definition,audience,receiver)=>{const previous={actor:field.actor,localActor:field.localActor,observer:field.observer};Object.assign(field,{actor:receiver.team,localActor:receiver.actor,observer:receiver.observer});texts.clear();texts.event({kind:"graveCountdown",source:match.hero(0).id,target:match.hero(0).id,text:"5.0",frame:match.frame,floatingText:definition,...audience},match);const result=texts.inspect();Object.assign(field,previous);return result;},
  audienceSound:(audience,receiver)=>{const previous={actor:field.actor,localActor:field.localActor,observer:field.observer};Object.assign(field,{actor:receiver.team,localActor:receiver.actor,observer:receiver.observer});const before=sound.played;sound.event({kind:"skillSound",source:match.hero(0).id,key:"stormBoltImpact",global:true,...audience},match,receiver.actor,world);const result={before,after:sound.played};Object.assign(field,previous);return result;},
  minimapPixel:team=>{
   const current=match.hero(0),reveal={team,from:match.frame,until:match.frame+1},previous=current.skillState.directSightReveals;current.skillState.directSightReveals=[...(previous??[]),reveal];match.vision.updated=-1;match.vision.cached=null;match.vision.update(match,true);field.lastFrame=-1;field.sync(match,team);field.drawBars();
   const x=Math.floor((current.x/fixed+8192)/64),y=Math.floor((8192-current.y/fixed)/64),pixels=field.minimap.getContext("2d").getImageData(x-2,y-2,5,5).data;let ownPixels=0,enemyPixels=0;
   for(let index=0;index<pixels.length;index+=4){if(pixels[index]===255&&pixels[index+1]===243&&pixels[index+2]===101)ownPixels++;if(pixels[index]===239&&pixels[index+1]===76&&pixels[index+2]===57)enemyPixels++;}
   if(previous===undefined)delete current.skillState.directSightReveals;else current.skillState.directSightReveals=previous;match.vision.updated=-1;match.vision.cached=null;sync();field.drawBars();return {team,ownPixels,enemyPixels,fixture:"Declared direct sight of the hero location without moving the enemy hero into Blur radius"};
  },
  inspectPresentation:()=>{const current=match.hero(0),object=field.dynamic.get(current.id),instance=object.instance;return {frame:match.frame,heroOpacityByte:instance.nativeOpacityByte??255,materialOpacityThousandths:Math.round(Math.max(...instance.bindings.map(binding=>binding.mesh.material.opacity))*1000),animation:instance.source.model.sequences[instance.sequenceIndex].name,shadows:field.visuals.inspect().attachments.filter(item=>item.kind==="unit"),hero:current,checksum:match.checksum(),errors:[...errors,...world.errors,...field.visuals.emitters.errors]};},
  immuneLaguna:()=>{
   const current=match.hero(0),victim=match.hero(1);victim.buffs=["B014"];current.cooldowns[3]=0;const mana=current.mana,before=match.eventId;
   match.apply({actor:0,type:"cast",arg:3,target:victim.id,sequence:match.sequences[0]+1,frame:match.frame+1});for(let n=0;n<20;n++){match.advance();sync();}return {manaBefore:mana,mana:current.mana,cooldown:current.cooldowns[3],events:match.events.filter(event=>event.n>before),texts:texts.inspect()};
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
   const meshes=[...field.visuals.attachments.values(),...field.visuals.skillEffects.values(),...field.visuals.flights.values(),...field.visuals.bursts,...(field.visuals.lightnings?.links.values()??[]),...(field.treeEffects?.values()??[])].filter(item=>phase==="secondary"?match.effects.some(effect=>effect.secondary&&effect.source===item.source&&effect.begin===item.begin&&effect.at===item.end&&effect.x/fixed===item.sx&&effect.y/fixed===item.sy):item.phase===phase||item.kind===phase||item.path===phase).map(item=>item.mesh);
   if(phase==="summoned")for(const object of field.dynamic.values())if(object.unit.kind==="summoned")meshes.push(object.instance);
   if(phase==="hero")meshes.push(field.dynamic.get(match.hero(0).id).instance);
   if(phase==="target-hero")meshes.push(field.dynamic.get(match.hero(1).id).instance);
   if(phase==="portrait"&&world.portrait)meshes.push(world.portrait);
   const hidden=new Set(meshes.flatMap(mesh=>nativeModelTree(mesh)));
   world.unitShadows.update();
   const shadow=phase==="hero-shadow"?world.unitShadows.records.find(record=>record.id===match.hero(0).id):null,batch=shadow?world.unitShadows.batches.get(shadow.texture+":"+shadow.onWater):null,shadowIndex=shadow?world.unitShadows.records.filter(record=>record.texture===shadow.texture&&record.onWater===shadow.onWater).findIndex(record=>record.id===shadow.id):-1,shadowAttribute=batch?.mesh.geometry.getAttribute("position"),shadowOffset=shadowIndex*48,shadowValues=shadowAttribute?.array.slice(shadowOffset,shadowOffset+48);
   const emitters=field.visuals.emitters,particles=emitters.particles,states=emitters.states;
   const visibility=meshes.map(mesh=>mesh.visible),terrainRipple=phase==="terrain-ripple"?field.visuals.terrainRipples:null;
   const draw=()=>{renderer.setScissorTest(false);renderer.setViewport(0,0,width,height);renderer.clear();field.fog.render();if(world.portrait){const box=[Math.round(width*0.207),Math.round(height*0.041),Math.round(width*0.1),Math.round(height*0.192)];renderer.setScissorTest(true);renderer.setScissor(...box);renderer.setViewport(...box);renderer.clearDepth();renderer.render(world.portraitScene,world.portraitCamera);}};
   draw();gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,before);if(terrainRipple)terrainRipple.setVisible(false);
   for(const mesh of meshes)mesh.visible=false;
   if(shadowAttribute){for(let index=0;index<16;index++)shadowAttribute.setXYZ(shadowIndex*16+index,shadowValues[0],shadowValues[1],shadowValues[2]);shadowAttribute.needsUpdate=true;}
   emitters.particles=particles.filter(particle=>!hidden.has(particle.record.state.instance));emitters.states=new Set([...states].filter(state=>!hidden.has(state.instance)));emitters.draw();
   draw();gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,after);
   if(terrainRipple)terrainRipple.setVisible(true);
   meshes.forEach((mesh,index)=>mesh.visible=visibility[index]);if(shadowAttribute){shadowAttribute.array.set(shadowValues,shadowOffset);shadowAttribute.needsUpdate=true;}emitters.particles=particles;emitters.states=states;emitters.draw();draw();
   let pixels=0,maximum=0;
   for(let index=0;index<before.length;index+=4){const change=Math.max(...[0,1,2].map(channel=>Math.abs(before[index+channel]-after[index+channel])));if(change>8)pixels++;maximum=Math.max(maximum,change);}
   return {pixels,maximum,phase,scope:terrainRipple?"Only original ground vertex displacement, same frame toggled":"Only the selected original skill model and its own particles, same frame toggled"};
  },
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
