const spiritKeys=[];
for(const kind of ["keydown","keyup"])document.addEventListener(kind,event=>spiritKeys.push({kind,key:event.key,trusted:event.isTrusted,shift:event.shiftKey}),true);

function splitSetup(){
 const match=stream.state,hero=match.hero(0),target=match.hero(1);
 const itemId=match.data.abilities.A0MQ.scepter.nativeInventoryItemId;
 hero.inventory[0]={id:itemId,charges:0,acquiredAtMs:0};
 match.syncInventory(hero);
 Object.assign(hero,worldPoint(-1000,832),{nextAttack:10000,idleAggro:false,order:{type:"hold"},route:[],cursor:0,facing:0});
 Object.assign(target,worldPoint(-660,832),{nextAttack:10000,idleAggro:false,order:{type:"hold"},route:[],cursor:0});
 match.unitBodies.invalidate();match.vision.update(match,true);center(-830,832);
 spiritKeys.length=0;
 return {itemId,ability:match.rank(hero,3).nativeAbility,target:target.id};
}

function spiritAim(id){
 const object=field.dynamic.get(id);
 if(!object)throw Error("Expected a visible summoned unit "+id);
 return clickable(object);
}

function spiritState(id){
 const match=stream.state,owner=match.hero(0),unit=match.units.get(id);
 const commands=match.ownedAbilities(owner.actor,id),buttons=[...document.querySelectorAll('[data-command^="unit-cast-"]')];
 const icons=buttons.map(button=>{
  const command=Number(button.dataset.command.slice("unit-cast-".length));
  const descriptor=commands.find(value=>value.command===command);
  if(!descriptor)throw Error("Stale selected-spirit command "+command+" for "+id);
  const definition=match.data.abilities[descriptor.abilityId],expected=world.assets.image(definition.icon),canvas=button.querySelector("canvas");
  if(!canvas||canvas.width!==expected.width||canvas.height!==expected.height)throw Error("Missing original command artwork for "+descriptor.abilityId);
  const comparison=document.createElement("canvas");comparison.width=canvas.width;comparison.height=canvas.height;
  comparison.getContext("2d").drawImage(expected,0,0);
  const rgba=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
  const a=rgba(canvas),b=rgba(comparison);let pixels=0,channels=0;
  for(let i=0;i<a.length;i++){if(a[i]!==b[i])channels++;if(i%4===3&&a[i]>0)pixels++;}
  const rect=button.getBoundingClientRect();
  return {...descriptor,disabled:button.disabled,grid:button.style.gridArea,pixels,channels,icon:definition.icon,label:button.getAttribute("aria-label"),center:[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)]};
 });
 const events=match.events.filter(value=>["brewmasterOwnedCast","brewmasterBoulder","brewmasterClap","brewmasterHaze","brewmasterDispel","queuedOrderStart","queuedOrderRejected","rejected"].includes(value.kind));
 return {id,frame:match.frame,available:commands,icons,selected:world.selected?.battleId,paused:isPaused(match,match.hero(1)),height:match.hero(1).skillState.nativeFlyHeightFixed??0,mana:unit.mana,invisible:match.isInvisible(unit),
  queue:unit.skillState?.orderQueue??[],cast:owner.skillState.brewmaster.casts.find(entry=>entry.source===id)??null,events,keys:spiritKeys,operations:[...operations],targeting:window.dota.inspect().targeting};
}

function waitSpirit(id,kind,ability){
 const match=stream.state;
 for(let index=0;index<=80;index++){
  const event=match.events.find(entry=>entry.source===id&&entry.kind===kind&&(!ability||entry.ability===ability));
  if(event)return event;
  if(index<80)advance();
 }
 throw Error("Missing "+kind+"/"+ability+" for "+id+" in "+JSON.stringify(spiritState(id)));
}

window.brewProbe={splitSetup,spiritState,spiritAim,waitSpirit,pointAim:()=>clientPoint(-660,832)};
