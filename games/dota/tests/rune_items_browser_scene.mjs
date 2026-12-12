const drawRuneFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
function runeState(){
  const match=stream.state,hero=match.hero(0);
  return {frame:match.frame,id:hero.id,x:hero.x/fixed,y:hero.y/fixed,gold:hero.gold,xp:hero.xp,
    lastHits:hero.lastHits,denies:hero.denies,bottle:hero.inventory[0]?.id??null,
    drops:match.drops.map(drop=>drop.id),credit:match.events.filter(event=>event.kind==="bountyGold"||event.kind==="deny"),
    pickups:match.events.filter(event=>event.kind==="pickup").length,tags:window.dota.inspectMisses()};
}

async function arrangeReward(scenario){
  const match=stream.state,hero=match.hero(0),rune=scenario==="rune"||scenario==="bottle";
  if(hero?.key!=="sven"||match.phase!=="playing")throw Error("Choose Sven through his tavern first");
  const drop=match.drops.find(item=>item.itemId==="I0RC"&&item.nativeBooleans?.[835]);
  if(!drop)throw Error("No natural opening bounty rune");
  const x=rune?drop.x/fixed-110:-960,y=rune?drop.y/fixed:832;
  Object.assign(hero,worldPoint(x,y),{idleAggro:false,order:{type:"hold"},nextAttack:0});
  let target=drop;
  if(!rune){
    const side=scenario==="deny"?hero.team:1-hero.team;
    target=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===side&&unit.role==="melee"&&unit.hp>0);
    if(!target)throw Error("No native melee creep");
    Object.assign(target,worldPoint(x+108,y),{hp:200,idleAggro:false,order:{type:"hold"},nextAttack:1000});
  }
  if(scenario==="bottle"){
    hero.inventory[0]=match.itemRules.newEntry("I0AM",0);
    match.syncInventory(hero);
  }
  match.unitBodies.invalidate();match.vision.update(match,true);center(x+54,y);
  for(let index=0;index<20;index++){
    await drawRuneFrame();
    const object=(rune?field.ground:field.dynamic).get(target.id);
    if(!object?.instance.visible||Math.abs(object.x-target.x/fixed)>3||Math.abs(object.y-target.y/fixed)>3)continue;
    const screen=clickable(object);
    return {...runeState(),target:{id:target.id,x:target.x/fixed,y:target.y/fixed,screen,model:object.model}};
  }
  throw Error("Target is not selectable");
}

async function reward(scenario){
  const match=stream.state,deny=scenario==="deny",kind=deny?"deny":"bountyGold",path=match.data.combatFeedback.bounty.effect.model;
  const event=awaitEvent(kind);
  await drawRuneFrame();
  const result={...runeState(),event,effects:[],models:[],passive:Math.floor((event.frame-match.started)/Math.ceil(match.data.rules.passiveGold.periodMs/50))*match.data.rules.passiveGold.normal};
  const corpse=match.corpses.find(row=>row.source===event.target&&row.diedAt===event.frame);
  if(corpse)result.corpse={position:[corpse.x/fixed,corpse.y/fixed],model:corpse.model,phase:corpse.phase};
  for(let index=0;index<12;index++){
    await drawRuneFrame();
    const rows=models(path),effects=field.visuals.inspect();
    result.effects=[...effects.bursts,...effects.skillEffects].filter(item=>item.path===path);
    if(!rows.length||deny)break;
    const measured=pixels(rows);
    result.models.push(measured);
    if(measured.pixels>=4&&measured.maximum>12)break;
  }
  result.tags=window.dota.inspectMisses();
  return result;
}

function otherViewers(){
  const match=stream.state,credit=match.events.find(event=>event.kind==="bountyGold"),previous=stream.actor;
  const counts=()=>[window.dota.inspectMisses().length,field.visuals.recent.filter(effect=>effect.path===credit.effect.model).length];
  const views=[];
  let next=match.events.at(-1).n;
  try {
    for(const actor of [1,-1]){
      const before=counts();
      stream.actor=actor;
      const authority=Object.create(match);
      authority.events=[{...credit,n:++next}];
      stream.onChange(match,authority);
      const after=counts();
      views.push({actor,addedLabels:after[0]-before[0],addedEffects:after[1]-before[1]});
    }
  }finally{stream.actor=previous;sync();}
  return views;
}
Object.assign(window.registeredEffects,{arrangeReward,runeState,reward,otherViewers});
