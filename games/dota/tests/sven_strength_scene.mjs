import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";

const strengthAudio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=strengthAudio.platform;
const strengthModel="war3mapimported\\battlecrycaster.mdx";
const strengthKey="model:ABTR";
const strengthFixed=point=>point.toArray().map(value=>Math.round(value*fixed));
const strengthNodes=[],strengthPlayers=new WeakSet();
let strengthActor,strengthStart,strengthBaseline;

function strengthObserve(){
  const player=world.modelSounds;
  strengthBaseline=world.sound.played;
  strengthNodes.length=0;
  if(strengthPlayers.has(player))return;
  strengthPlayers.add(player);
  const play=player.play;
  player.play=function(sound,event){
    if(sound===strengthKey){
      const active=[...field.visuals.skillEffects.values()].find(row=>row.path===strengthModel&&row.soundToken===event.token);
      if(active){
        const mesh=active.mesh,model=mesh.source.model;
        const node=model.eventObjects.find(item=>item.name==="SNDXABTR");
        mesh.updateMatrixWorld(true);
        const pivot=new THREE.Vector3().fromArray(model.pivotPoints[node.objectId]);
        const point=pivot.clone().applyMatrix4(mesh.bones[node.objectId].matrixWorld);
        strengthNodes.push({token:event.token,node:node.objectId,at:event.atMs,root:strengthFixed(mesh.position),
          pivot:pivot.toArray(),position:strengthFixed(point)});
      }
    }
    return play.call(this,sound,event);
  };
}

function strengthEffects(){
  const items=[];
  for(const item of field.visuals.skillEffects.values()){
    if(item.path!==strengthModel)continue;
    const mesh=item.mesh,model=mesh.source.model,sequence=model.sequences[mesh.sequenceIndex];
    const object=field.dynamic.get(item.target),instance=object?.instance,original=instance?.source.model;
    const ref=original?.attachments.find(point=>/^overhead\b/i.test(point.name));
    let anchor=null;
    if(ref){
      instance.updateMatrixWorld(true);
      const pivot=new THREE.Vector3().fromArray(original.pivotPoints[ref.objectId]);
      anchor={name:ref.name,pivot:pivot.toArray(),position:strengthFixed(pivot.applyMatrix4(instance.bones[ref.objectId].matrixWorld)),
        scale:Math.round(object.scale*1000)};
    }
    items.push({source:item.source,target:item.target,phase:item.phase,path:mesh.source.path,point:item.point,attachment:item.attachment,
      position:strengthFixed(mesh.position),scale:Math.round(mesh.scale.x*1000),anchor,elapsed:Math.round(mesh.elapsed),
      sequence:sequence.name,interval:[...sequence.interval],oneShot:mesh.effectOneShot,nonLooping:Boolean(sequence.nonLooping),soundToken:item.soundToken,
      tracks:model.eventObjects.filter(node=>/^SND/.test(node.name)).map(node=>({name:node.name,offsets:[...node.tracks].map(at=>at-sequence.interval[0])}))});
  }
  const audio=strengthAudio.inspect();
  return {items,models:models(strengthModel).length,played:world.sound.recent.filter(row=>row.key===strengthKey&&row.sequence>strengthBaseline),
    nodes:strengthNodes.slice(),sounds:world.modelSounds.inspect().filter(row=>row.event==="ABTR"),
    prepared:audio.prepared,unlocked:audio.unlocked,errors:audio.errors,
    events:stream.state.events.filter(event=>event.kind==="skillSound"&&event.key===strengthKey)};
}

function strengthPanel(){
  const attack=document.querySelector('[data-unit-field="attack"]'),bonus=attack?.querySelector("span");
  const status=[...document.querySelectorAll('canvas[data-unit-icon="status"]')].filter(panelRect).map(icon=>({
    buff:icon.dataset.buff,path:icon.dataset.path,...panelPixels(icon,icon.dataset.path)
  }));
  return {selection:world.selected?.battleId,value:attack?.dataset.value,text:attack?.innerText,base:attack?.firstChild?.textContent.trim(),bonus:bonus?.innerText.trim(),
    color:bonus?getComputedStyle(bonus).color:null,status};
}

function strengthView(){
  const match=stream.state,hero=match.hero(strengthActor),object=field.dynamic.get(hero.id);
  const players=match.players.map(unit=>{
    const stats=match.stats(unit);
    return {key:unit.key,id:unit.id,x:unit.x,y:unit.y,hp:unit.hp,mana:unit.mana,maxMana:unit.maxMana,level:unit.level,points:unit.points,
      ultimate:unit.skills[3],cooldown:unit.cooldowns[3],attack:[stats.min,stats.max],item:unit.inventory[5]?.id,weapon:unit.inventory[0]?.id};
  });
  return {frame:match.frame,players,visible:match.visibleTo(0,hero),rendered:Boolean(object?.instance.visible),
    body:object?.instance.source.path,id:object?.appearance?.type??object?.appearance?.id,portrait:world.portrait?.source.path,portraitFrames:world.portraitFrames,
    elapsed:Math.round(world.portrait?.elapsed??0),panel:strengthPanel(),effects:strengthEffects()};
}

function strengthOrder(type,args={}){
  const match=stream.state;
  const op=decodeOperation(encodeOperation({actor:1,type,frame:match.frame+1,sequence:match.sequences[1]+1,...args}));
  if(!match.apply(op))throw Error("Rejected "+JSON.stringify(op));
  advance();
  return op;
}

async function strengthArena(name){
  const match=stream.state;
  strengthActor=name==="enemy"||name==="hidden"?1:0;
  const hero=match.hero(strengthActor),enemy=match.hero(1-strengthActor),ally=match.hero(2);
  if(match.phase!=="playing"||hero.key!=="sven"||enemy.key!=="sniper"||ally.key!=="lina")throw Error("Expected three heroes");
  panelPosition(hero,-640,960);
  panelPosition(enemy,-295,960);
  panelPosition(ally,-920,960);
  Object.assign(hero,{level:6,xp:2000,points:6});
  if(name.startsWith("scepter")){
    hero.inventory[5]=match.itemRules.newEntry("I0R7",0);
    if(name==="scepter-expiry")hero.inventory[0]=match.itemRules.newEntry("I045",0);
    match.syncInventory(hero);
  }
  match.updateVitals(hero);
  hero.hp=hero.maxHp;
  hero.mana=hero.maxMana;
  panelRefresh();
  center(-640,960);
  await panelPaint();
  strengthObserve();
  const point=clickable(field.dynamic.get(hero.id));
  return {point,allyPoint:clickable(field.dynamic.get(ally.id)),identity:stream.identity,actor:strengthActor,source:hero.id,initial:strengthView(),
    clip:world.sound.clips.get(strengthKey)?.map(({key,path,ready})=>({key,path,ready}))};
}

async function strengthRemote(hidden){
  const learn=strengthOrder("learn",{arg:3});
  if(hidden){
    panelPosition(stream.state.hero(1),6200,6200);
    panelRefresh();
    await panelPaint();
  }
  const before=strengthView(),cast=strengthOrder("cast",{arg:3});
  return {before,learn,cast};
}

async function strengthCast(){
  const match=stream.state,hero=match.hero(strengthActor);
  const points={};
  let cast,priorMana=hero.mana;
  for(let i=0;i<=100;i++){
    cast=match.events.find(event=>event.kind==="cast"&&event.skill===3&&event.source===hero.id);
    if(cast)break;
    priorMana=hero.mana;
    advance();
  }
  if(!cast)throw Error("No cast "+JSON.stringify(operations));
  strengthStart=cast.frame;
  for(const frame of [0,5,6,7]){
    while(match.frame<strengthStart+frame)advance();
    points[frame]=strengthView();
  }
  let sample;
  for(let n=0;n<45;n++){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const rows=models(strengthModel);
    if(!rows.length)break;
    if(rows[0].mesh.elapsed<180&&n<44)continue;
    sample=pixels(rows);
    if(sample.pixels>=4&&sample.maximum>12)break;
  }
  const visible=strengthView(),body=field.dynamic.get(hero.id)?.instance;
  const bodyPixels=body?.visible?pixels([{kind:"body",mesh:body}]):null;
  await panelPaint();
  const painted=strengthView();
  const mask=strengthActor?null:window.dota.inspectCooldown("ability",3);
  return {priorMana,cast,points,sample,visible,bodyPixels,painted,mask:mask&&{until:mask.untilFrame,pixels:mask.maskPixels}};
}

async function strengthAlly(){
  center(-780,960);
  await panelPaint();
  return clickable(field.dynamic.get(stream.state.hero(2).id));
}

async function strengthAt(offset){
  if(stream.state.frame>strengthStart+offset)throw Error("Missed frame "+offset);
  while(stream.state.frame<strengthStart+offset)stream.step();
  sync();
  await panelPaint();
  return strengthView();
}

async function strengthRadius(){
  const match=stream.state,hero=match.hero(0),ally=match.hero(2),ranges={7:strengthView()};
  for(const [offset,range] of [[16],[17],[47,923],[48,924],[87],[126],[127],[128,280],[136],[137],[167]]){
    if(range){
      while(match.frame<strengthStart+offset-1)stream.step();
      panelPosition(ally,hero.x/fixed+range,hero.y/fixed);
      panelRefresh();
      center(hero.x/fixed+range/2,hero.y/fixed);
    }
    ranges[offset]=await strengthAt(offset);
  }
  return {ranges,point:clickable(field.dynamic.get(hero.id))};
}

async function strengthRestore(){
  const before=strengthView(),proof=await replay(3);
  await panelPaint();
  return {before,proof,after:strengthView()};
}

async function strengthExpiry(){
  const match=stream.state;
  while(match.frame<strengthStart+499)stream.step();
  sync();
  await panelPaint();
  const last=strengthView();
  advance();
  await panelPaint();
  return {last,end:strengthView()};
}

async function strengthDeath(){
  const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
  hero.hp=100;
  enemy.nextAttack=0;
  const order=strengthOrder("attack",{target:hero.id});
  for(let n=0;n<100&&hero.hp>0;n++)advance();
  const event=match.events.find(value=>value.kind==="death"&&value.target===hero.id);
  const corpse=match.corpses.find(value=>value.source===hero.id);
  await panelPaint();
  const item=[...field.visuals.attachments.values()].find(item=>item.corpse&&item.source===hero.id);
  const visible=item?.mesh.visible,mesh=item?.mesh;
  return {order,event,corpse:corpse?.model,phase:corpse?.phase,sequence:mesh?.source.model.sequences[mesh.sequenceIndex].name,
    path:mesh?.source.path,sample:visible?pixels([{mesh,kind:"corpse"}]):null,after:strengthView()};
}

async function strengthFog(hidden){
  const hero=stream.state.hero(1);
  panelPosition(hero,...(hidden?[6200,6200]:[-640,960]));
  panelRefresh();
  advance();
  await panelPaint();
  return strengthView();
}

Object.assign(window.registeredEffects,{strengthArena,strengthRemote,strengthCast,strengthAlly,strengthView,strengthAt,strengthRadius,strengthRestore,strengthExpiry,strengthDeath,strengthFog});
