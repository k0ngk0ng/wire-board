let victimId;

function placeVictim(){
 const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
 const rear=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===enemy.team&&unit.role==="melee");
 if(!rear)throw Error("Missing opposing melee creep");
 victimId=rear.id;
 for(const [unit,x]of [[enemy,-790],[rear,-520]]){
  Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},route:[],cursor:0,nextAttack:100000,nextPath:100000,idleAggro:false,hp:unit.maxHp,target:0});
 }
 owner.nextAttack=100000;
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 center(-790,832);
 return status();
}

function status(){
 const match=stream.state,owner=match.hero(0),enemy=match.hero(1),rear=match.units.get(victimId);
 const current=owner.skillState?.templarAssassin;
 return {...state(0),eventId:match.eventId,range:match.stats(owner).range,shield:current?.refraction,
  invisible:match.isInvisible(owner),targetArmor:match.stats(enemy).armor100,behind:rear?.id,behindHp:rear?.hp,
  cooldowns:[...owner.cooldowns],traps:(current?.traps??[]).map(id=>{
   const trap=match.units.get(id);
   return {id,born:trap.bornAt,invisible:match.isInvisible(trap),visibleToFoe:match.visibleTo(enemy.team,trap),model:field.dynamic.get(id)?.instance.source.path};
  }),selection:window.dota.inspect().selection,controls:[...document.querySelectorAll("[data-command]")].map(btn=>[btn.dataset.command,btn.disabled,btn.style.gridArea])};
}

function waitEvent(kind,from){
 const match=stream.state;
 for(let n=0;n<=45;n++){
  const event=match.events.find(value=>value.kind===kind&&value.source===match.hero(0).id&&value.n>from);
  if(event)return event;
  advance();
 }
 throw Error("Missing "+kind+" after "+from+" in "+JSON.stringify(trace()));
}

async function unitPixels(id){
 for(let n=0;n<18;n++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const mesh=field.dynamic.get(id)?.instance;
  if(!mesh?.visible)continue;
  const sample=pixels([{kind:"unit",mesh}]);
  if(sample.pixels>=4&&sample.maximum>12)return {...sample,frame:stream.state.frame,path:mesh.source.path};
 }
 throw Error("Missing visible unit "+id);
}

function attack(){
 stream.state.hero(0).nextAttack=0;
 return aim("unit");
}

function ground(){
 const point=clientPoint(-700,1040);
 const logical=world.framePoint(...point);
 if(document.elementFromPoint(...point)!==world.canvas||world.pick(logical.x,logical.y))throw Error("Expected unobstructed ground at "+point);
 return point;
}

function skip(count){
 if(!Number.isSafeInteger(count)||count<1)throw Error("Expected a positive number of simulation steps");
 if(count>10)stream.state.advance(count-10);
 return window.registeredEffects.step(Math.min(count,10));
}

window.templarAssassinBrowser={placeVictim,status,waitEvent,unitPixels,attack,ground,skip,select:id=>clickable(field.dynamic.get(id)),trace:()=>({...trace(),activePointers:window.dota.inspect().input.pointers})};
