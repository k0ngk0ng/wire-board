import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const levelAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=levelAudio.platform;
const levelModel="abilities\\spells\\other\\levelup\\levelupcaster.mdx";
const levelKey="model:AHER";
const atFixed=point=>point.toArray().map(value=>Math.round(value*fixed));
let levelBaseline=0;
const observedPlayers=new WeakSet(),levelSoundNodes=[];

function observeLevelSounds(){
  const player=world.modelSounds;
  levelSoundNodes.length=0;
  if(observedPlayers.has(player))return;
  observedPlayers.add(player);
  const play=player.play;
  player.play=function(sound,event){
    if(sound===levelKey){
      const active=[...field.visuals.skillEffects.values()].find(row=>row.path===levelModel&&row.soundToken===event.token);
      if(active){
        const mesh=active.mesh,model=mesh.source.model;
        const node=model.eventObjects.find(item=>item.name==="SNDXAHER");
        const pivot=new THREE.Vector3().fromArray(model.pivotPoints[node.objectId]);
        mesh.updateMatrixWorld(true);
        const position=pivot.clone().applyMatrix4(mesh.bones[node.objectId].matrixWorld);
        levelSoundNodes.push({token:event.token,node:node.objectId,at:event.atMs,root:atFixed(mesh.position),
          pivot:pivot.toArray().map(value=>Math.round(value*10000)),position:atFixed(position)});
      }
    }
    return play.call(this,sound,event);
  };
}

async function levelArena(scenario){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1),spell=scenario==="double";
  if(match.phase!=="playing"||owner?.key!==(spell?"sniper":"sven"))throw Error("Choose the expected hero first");
  const range=spell?1325:108;
  panelPosition(owner,-640-range,960);
  panelPosition(enemy,-640,960);
  owner.nextAttack=0;
  if(spell){
    panelPosition(match.hero(2),-748,960);
    for(const unit of match.players){
      const level=unit===owner?6:10;
      Object.assign(unit,{level,points:level,xp:unit===owner?2450:5400,gold:1000});
      match.updateVitals(unit);
    }
  }
  if(scenario==="attack")owner.xp=80;
  if(spell||scenario==="attack")enemy.hp=200;
  panelRefresh();
  center(-640-Math.round(range/2),960);
  await panelPaint();
  levelBaseline=world.sound.played;
  observeLevelSounds();
  return {identity:stream.identity,target:enemy.id,source:owner.id,point:clickable(field.dynamic.get(enemy.id)),
    clip:world.sound.clips.get(levelKey)?.map(({key,path,ready})=>({key,path,ready})),before:await rewardState()};
}

function levelAnchor(unitId){
  const object=field.dynamic.get(unitId);
  if(!object)return null;
  const instance=object.instance,model=instance.source.model;
  const origin=model.attachments.find(point=>/^origin\b/i.test(point.name));
  instance.updateMatrixWorld(true);
  const anchor=origin?new THREE.Vector3().fromArray(model.pivotPoints[origin.objectId]).applyMatrix4(instance.bones[origin.objectId].matrixWorld):instance.position;
  return {attachment:origin?.name??"origin",position:atFixed(anchor),scale:Math.round(object.scale*1000)};
}

function levelObservation(){
  const match=stream.state,items=[];
  for(const item of field.visuals.skillEffects.values()){
    if(item.path!==levelModel)continue;
    const mesh=item.mesh,model=mesh.source.model,sequence=model.sequences[mesh.sequenceIndex];
    items.push({target:item.target,source:item.source,phase:item.phase,model:mesh.source.path,point:item.point,attachment:item.attachment,
      anchor:levelAnchor(item.target),position:atFixed(mesh.position),scale:Math.round(mesh.scale.x*1000),
      elapsed:Math.round(mesh.elapsed),sequence:sequence.name,interval:[...sequence.interval],oneShot:mesh.effectOneShot,
      nonLooping:Boolean(sequence.nonLooping),soundToken:item.soundToken,
      tracks:model.eventObjects.filter(node=>/^SND/.test(node.name)).map(node=>({name:node.name,offsets:[...node.tracks].map(at=>at-sequence.interval[0])}))});
  }
  const audio=levelAudio.inspect();
  return {frame:match.frame,items,models:models(levelModel).length,
    events:match.events.filter(event=>event.kind==="level"||event.kind==="skillSound"&&event.key===levelKey),
    modelSounds:world.modelSounds.inspect().filter(row=>row.event==="AHER"),soundNodes:levelSoundNodes.slice(),
    played:world.sound.recent.filter(row=>row.key===levelKey&&row.sequence>levelBaseline),
    prepared:audio.prepared,unlocked:audio.unlocked,errors:audio.errors,
    quick:window.dota.inspectHeroPoints?.()??null,feedback:[...document.querySelectorAll(".dota-feedback")].map(node=>node.textContent).filter(Boolean)};
}

async function levelPixels(){
  let sample;
  const initial=levelObservation();
  if(initial.items.length){
    for(let index=0;index<60;index++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const rows=models(levelModel);
      if(!rows.length)break;
      if(Math.round(rows[0].mesh.elapsed)<250&&index<59)continue;
      sample=pixels(rows);
      if(sample.pixels>=4&&sample.maximum>12)break;
    }
  }
  return {initial,sample,visible:levelObservation(),panel:await rewardState()};
}

async function levelImpact(){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1),order=structuredClone(owner.windup);
  for(let n=0;enemy.hp>0&&n<100;n++)advance();
  if(enemy.hp>0)throw Error("Lethal hit missing "+JSON.stringify(operations));
  const events=match.events.filter(event=>["cast","impact","strike","death","level","bountyGold"].includes(event.kind));
  const result=await levelPixels();
  sync();
  await panelPaint();
  return {...result,events,order,repeated:levelObservation()};
}

function levelTimeline(){
  const match=stream.state,hero=match.hero(0);
  const start=performance.now();
  let elapsed=0;
  Object.defineProperty(performance,"now",{configurable:true,value:()=>start+elapsed});
  const sample=(time)=>{
    while(elapsed<time){
      const dt=Math.min(time-elapsed,50);
      elapsed+=dt;
      field.animate(dt);
    }
    return levelObservation();
  };
  try{
    match.giveExperience(hero,199,"script");
    sync();
    const below=sample(0);
    const bar=document.querySelector('[data-unit-field="experience"]');
    below.xp={value:bar.getAttribute("aria-valuenow"),max:bar.getAttribute("aria-valuemax"),checksum:panelPixels(bar.querySelector("canvas")).checksum};
    match.giveExperience(hero,701,"script");
    sync();
    const begin=sample(0),early=sample(32),sound=sample(33);
    panelPosition(hero,-960,960);
    panelRefresh();
    const moved=sample(600),last=sample(1866),end=sample(1867),later=sample(2000);
    return {below,begin,early,sound,moved,last,end,later};
  }finally{
    delete performance.now;
  }
}

async function levelMaximum(){
  const match=stream.state,hero=match.hero(0);
  match.giveExperience(hero,31500,"script");
  sync();
  const before=levelObservation();
  match.giveExperience(hero,1,"script");
  sync();
  return {before,after:levelObservation(),panel:await rewardState()};
}

async function levelEnemy(){
  const match=stream.state,enemy=match.hero(1);
  match.giveExperience(enemy,200,"script");
  sync();
  return levelPixels();
}

async function levelFog(){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  const view=()=>({visible:match.visibleTo(0,enemy),rendered:field.dynamic.has(enemy.id),...levelObservation()});
  panelPosition(owner,-6200,-6200);
  panelRefresh();
  await panelPaint();
  const lost=view();
  match.giveExperience(enemy,300,"script");
  sync();
  await panelPaint();
  const hidden=view();
  panelPosition(owner,-748,960);
  panelRefresh();
  await panelPaint();
  return {lost,hidden,restored:view(),panel:await rewardState()};
}

async function levelRestore(){
  const before=levelObservation();
  const proof=await replay(0);
  await panelPaint();
  return {before,proof,after:levelObservation(),panel:await rewardState()};
}

function levelQuickFrame(){
  const hero=stream.state.hero(0),button=document.querySelector(".dota-hero-icon"),box=button.getBoundingClientRect();
  const layer=name=>button.querySelector('[data-hero-points="'+name+'"]');
  const effect=layer("effect"),overlay=layer("overlay"),count=layer("count");
  const display=window.dota.inspectHeroPoints?.()??null;
  let pixels=null,art=null;
  if(panelRect(effect)){
    const copy=document.createElement("canvas");
    copy.width=effect.width;
    copy.height=effect.height;
    copy.getContext("2d").drawImage(effect,0,0);
    pixels=panelPixels(copy);
  }
  if(panelRect(overlay))art=panelPixels(overlay,"ui\\widgets\\console\\human\\commandbutton\\human-button-lvls-overlay.blp");
  return {display,pixels,art,count:panelRect(count)?count.textContent:null,rects:[button,effect,overlay,count].map(panelRect),
    fontQ4:panelRect(count)?Math.round(parseFloat(getComputedStyle(count).fontSize)*4):null,
    color:panelRect(count)?getComputedStyle(count).color:null,
    point:[Math.round(box.x+box.width/2),Math.round(box.y+box.height/2)],selected:world.selected?.battleId,
    camera:world.cameraTarget.map(x=>Math.round(x*fixed)),position:[hero.x,hero.y],hp:hero.hp,points:hero.points,skills:hero.skills};
}

async function levelQuick(kind){
  const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
  let death;
  if(kind==="focus")center(-240,960);
  if(kind==="death"){
    hero.hp=200;
    enemy.nextAttack=0;
    const op=decodeOperation(encodeOperation({actor:1,type:"attack",target:hero.id,frame:match.frame+1,sequence:match.sequences[1]+1}));
    if(!match.apply(op))throw Error("Opponent attack rejected");
    for(let n=0;n<100&&hero.hp>0;n++)advance();
    death=match.events.find(event=>event.kind==="death"&&event.target===hero.id);
  }
  await panelPaint();
  const first=levelQuickFrame(),samples=[first];
  if(kind==="loop"||kind==="motion"){
    const start=Math.round(performance.now()),duration=kind==="loop"?2150:220;
    for(let n=0;n<600&&Math.round(performance.now())-start<duration;n++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(n%6===5)samples.push(levelQuickFrame());
    }
    samples.push(levelQuickFrame());
  }
  return {first,death,samples,observed:levelObservation()};
}

Object.assign(window.registeredEffects,{levelArena,levelImpact,levelTimeline,levelMaximum,levelEnemy,levelFog,levelRestore,levelObservation,levelQuick});

window.registeredEffects.revivePixels=async function(){
 const game=stream.state,hero=game.hero(0),start=game.frame;
 if(hero.hp>0)throw Error("Death not reached");
 const model="abilities\\spells\\human\\revivehuman\\revivehuman.mdx";
 while(hero.hp===0&&game.frame-start<1200)game.advance();
 sync();
 const rows=()=>[...field.visuals.skillEffects.values()].filter(item=>item.phase==="respawn");
 let sample;
 for(let i=0;i<60;i++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const effects=models(model);
  if(!effects.length)break;
  if(Math.round(effects[0].mesh.elapsed)<250)continue;
  sample=pixels(effects);
  if(sample.pixels>=4&&sample.maximum>12)break;
 }
 const one=rows()[0];
 const result={hp:hero.hp,frame:game.frame,at:game.events.filter(event=>event.kind==="respawn"&&event.source===hero.id).map(e=>e.frame),
   count:rows().length,model:one?.path,point:one?.point,target:one?.target,sample};
 sync();result.again=rows().length;
 return result;
};

async function skillMenuState(stage){
  const match=stream.state,hero=match.hero(0);
  if(stage==="last"){
    Object.assign(hero,{level:1,skills:[0,1,1,0],points:2,attributeRank:1});
    match.updateVitals(hero);
    sync();
  }
  await panelPaint();
  const button=document.querySelector('[data-command="skills"]');
  const count=button?.querySelector(".dota-command-count"),overlay=button?.querySelector('[data-hero-points="overlay"]');
  const rect=overlay?.getBoundingClientRect(),style=count&&getComputedStyle(count);
  const command=world.sceneData.commands.CmdSelectSkill;
  return {points:hero.points,skills:[...hero.skills],attributes:hero.attributeRank,quick:document.querySelector('.dota-hero-icon [data-hero-points="count"]')?.textContent??null,
    rects:[button,overlay,count].map(panelRect),count:count?.textContent??null,button:button?.style.gridArea??null,
    point:rect?[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)]:null,
    source:button?panelPixels(button.querySelector("canvas"),command.icon):null,
    overlay:overlay?panelPixels(overlay,match.data.levelUp.quick.numberOverlay):null,
    style:style&&[style.fontFamily,style.fontSize,style.color,style.backgroundColor,style.textShadow],
    learning:[...document.querySelectorAll("[data-command^=learn-]")].map(b=>({command:b.dataset.command,available:!b.disabled,count:Boolean(b.querySelector(".dota-command-count,[data-hero-points]"))})),
    back:Boolean(document.querySelector("[data-command=back]"))};
}

Object.assign(window.registeredEffects,{skillMenuState});
