async function rewardDraft(hero){
  const match=new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:[0,1,0]});
  match.round=++round;
  key=hero;
  const picks=[];
  for(const [actor,name] of [[1,key==="sven"?"sniper":"sven"],[2,"lina"]]){
    const op=decodeOperation(encodeOperation({actor,type:"pick",arg:heroes.indexOf(name),sequence:1,frame:1}));
    if(!match.apply(op))throw Error("Unable to pick "+name);
    picks.push(op);
  }
  match.advance();
  install(match.checkpoint());
  operations.length=pointers.length=keys.length=0;
  const tavern=world.taverns.find(item=>item.type===match.data.heroes[key].tavern);
  center(tavern.x,tavern.y);
  await panelPaint();
  return {identity:stream.identity,picks,tavern:clickable(tavern),type:tavern.type};
}

async function rewardArena(role,range){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1),ally=match.hero(2);
  if(match.phase!=="playing"||owner?.key!==key||ally?.key!=="lina")throw Error("Tavern pick did not start a match");
  const sniper=owner.key==="sniper",x=-640,y=960;
  let target=enemy;
  if(role==="hero"){
    for(const [unit,level,xp] of [[owner,sniper?6:1,sniper?2450:90],[enemy,4,900],[ally,sniper?1:4,sniper?0:900]]){
      Object.assign(unit,{level,xp,points:level,gold:1000});
      match.updateVitals(unit);
    }
    panelPosition(owner,x-range,y);
    owner.nextAttack=0;
    panelPosition(ally,x+(sniper?-108:1325),y);
  }else{
    target=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===enemy.team&&unit.role===role&&unit.hp>0);
    if(!target||match.wave!==1)throw Error("Missing first-wave creep "+role);
  }
  match.clearOrder(target);
  panelPosition(target,x,y);
  if(role!=="hero")target.nextPath=match.frame+20;
  target.hp=200;
  panelRefresh();
  center(x-Math.round(range/2),y);
  await panelPaint();
  const object=field.dynamic.get(target.id);
  if(!object?.instance.visible||!match.visibleTo(owner.team,target))throw Error("Missing visible target "+role);
  const definition=match.blueprint(target);
  return {id:target.id,type:definition.id,experience:definition.experience,point:clickable(object),x,y,hp:target.hp,wave:match.wave};
}

async function rewardState(){
  const panel=await panelState(),match=stream.state;
  const players=match.players.map(unit=>({
    id:unit.id,actor:unit.actor,team:unit.team,key:unit.key,name:unit.properName,x:unit.x/fixed,y:unit.y/fixed,
    hp:unit.hp,mana:unit.mana,level:unit.level,xp:unit.xp,points:unit.points,gold:unit.gold,
    reliable:unit.skillState.buyback?.reliableGold??0,kills:unit.kills,deaths:unit.deaths,assists:unit.assists,lastHits:unit.lastHits,
    ultimate:unit.skills[3],cooldown:unit.cooldowns[3]
  }));
  const read=selector=>{
    const node=document.querySelector(selector);
    return panelRect(node)?node.innerText.trim():null;
  };
  const xp=panel.fields.experience;
  const hud={selection:panel.selected?.battleId,unit:panel.unit,name:panel.name,details:panel.details,
    health:panel.health,mana:panel.mana,gold:read('[data-resource="gold"]'),points:read('[data-command="skills"] .dota-command-count'),
    values:Object.fromEntries(["attack","armor","str","agi","int"].map(name=>[name,panel.fields[name]?.text])),
    xp:xp?{value:xp.value,max:xp.max,checksum:xp.image?.checksum,pixels:xp.image?.pixels}:null};
  return {players,hud,frame:match.frame,started:match.started,firstBlood:match.firstBloodClaimed,factionKills:match.factionKills,
    factionGold:match.factionGold,feedback:window.dota.inspectMisses(),intent:panel.intent};
}

function rewardLabels(){
  return [...document.querySelectorAll(".dota-miss-text")].filter(panelRect).map(node=>({
    text:node.innerText,rect:panelRect(node),color:getComputedStyle(node).color
  }));
}

async function rewardGraphics(){
  const path=stream.data.combatFeedback.bounty.effect.model;
  let effects=[],sample;
  for(let n=0;n<12;n++){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const rows=models(path),visuals=field.visuals.inspect();
    effects=[...visuals.bursts,...visuals.skillEffects].filter(item=>item.path===path);
    if(!rows.length)break;
    sample=pixels(rows);
    if(sample.pixels>=4&&sample.maximum>12)break;
  }
  return {effects,sample,labels:rewardLabels()};
}

async function rewardImpact(target){
  const match=stream.state,source=match.hero(0),victim=match.units.get(target),start=match.frame;
  const copy=new DotaMatch(stream.grid,stream.data,"duel");
  copy.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  const windup=structuredClone(source.windup),frames=[[match.checksum(),copy.checksum()]];
  const release={};
  while(victim.hp>0&&match.frame-start<100){
    const mana=source.mana;
    copy.advance();
    advance();
    frames.push([match.checksum(),copy.checksum()]);
    const spell=match.effects.find(shot=>shot.source===source.id&&shot.target===target&&shot.kind==="spell");
    if(spell&&!release.shot){
      await panelPaint();
      const mask=window.dota.inspectCooldown("ability",3);
      Object.assign(release,{shot:structuredClone(spell),manaBefore:mana,manaAfter:source.mana,hp:victim.hp,
        cooldown:source.cooldowns[3],maskPixels:mask?.maskPixels,untilFrame:mask?.untilFrame,
        flights:field.visuals.inspect().flights.filter(item=>item.source===source.id)});
    }
  }
  if(victim.hp>0)throw Error("Target survived "+JSON.stringify({target,windup,operations}));
  const graphics=await rewardGraphics();
  const relevant=event=>event.frame>=start&&["strike","cast","impact","death","level","bountyGold","assist","rejected"].includes(event.kind);
  return {start,frames,windup,release,graphics,events:match.events.filter(relevant),restoredEvents:copy.events.filter(relevant),
    hp:victim.hp,x:victim.x/fixed,y:victim.y/fixed,feedback:document.querySelector(".dota-feedback")?.innerText,after:await rewardState()};
}

async function rewardRestore(){
  const match=stream.state;
  for(let n=0;n<40;n++)stream.step();
  sync();
  await panelPaint();
  const fadeStart=rewardLabels();
  for(let n=0;n<19;n++)stream.step();
  sync();
  await panelPaint();
  const fading=window.dota.inspectMisses(),lastVisible=rewardLabels();
  advance();
  const before=await rewardState(),proof=await replay(3),after=await rewardState();
  const repeated=stream.state.events.filter(event=>event.kind==="bountyGold"||event.kind==="level");
  return {fadeStart,lastVisible,fading,before,proof,after,repeated};
}

Object.assign(window.registeredEffects,{rewardDraft,rewardArena,rewardState,rewardImpact,rewardRestore});
