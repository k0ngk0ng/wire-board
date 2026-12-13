async function portalArrange(count){
 const m=stream.state,h=m.hero(0),t=m.structures.find(unit=>unit.key==="I80");
 for(const u of m.units.values()){
  if(u.kind!=="hero"&&u!==t)u.hp=0;
  u.idleAggro=false;u.order={type:"hold"};u.nextAttack=9999;
 }
 Object.assign(h,worldPoint(-1930,-1720));
 h.inventory[0]=m.itemRules.newEntry("I05I",0);h.inventory[0].charges=count;h.mana=h.maxMana;
 m.syncInventory(h);m.unitBodies.invalidate();m.vision.update(m,true);
 center(-1610,-1810);await pickFrames();
 return {slot:portalSlot(),target:clientPoint(-1190,-1740),hero:pointOf(h),mana:h.mana,models:m.data.itemCatalog.I05I.active.effects};
}
function pointOf(unit){return [unit.x,unit.y];}
function portalSlot(){
 const button=document.querySelector('.dota-inventory [data-cooldown-slot="0"]');
 if(!button)return null;
 const icon=button.querySelector("canvas");
 const r=button.getBoundingClientRect();
 const original=world.assets.image(stream.data.itemCatalog.I05I.icon);
 return {center:[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)],disabled:button.disabled,icon:icon?.toDataURL()===original.toDataURL(),count:button.querySelector(".dota-command-count")?.textContent??null};
}
async function portalObserve(action=0){
 if(action==="restore"){
  const checkpoint=stream.state.checkpoint();
  field.visuals.reset();install(JSON.parse(JSON.stringify(checkpoint)));sync();
 }else if(action==="replace"||action==="buy"){
  const m=stream.state,h=m.hero(0),shop=m.shops.find(v=>v.id===(action==="buy"?"II0":"I00"));
  Object.assign(h,worldPoint(...shop.xy));h.gold=4000;sync();
  stream.send("buy",{arg:m.itemIds.indexOf(action==="buy"?"I05I":"I04G"),target:shop.orderId});
 }else if(action){
  stream.state.advance(action);sync();
 }
 await pickFrames();
 const m=stream.state,h=m.hero(0);
 return {button:Boolean(document.querySelector('.dota-inventory [data-item="0"]')),started:m.started,groupDeadline:h.itemCooldowns?.A0CX??0,slot:portalSlot(),clock:window.dota.inspectCooldown("item",0),frame:m.frame,hero:pointOf(h),mana:h.mana,item:h.inventory[0],at:h.teleport?.at,channel:h.skillState.channel?.ability,mode:window.dota.inspect().targeting.intent,ops:operations.length,op:operations.at(-1),pointer:pointers.at(-1),splat:field.visuals.abilitySplats.inspect().filter(row=>row.ubersplat==="SCTP"),models:field.visuals.inspect().attachments.map(item=>({path:item.path,sequence:item.sequence}))};
}
Object.assign(window.registeredEffects,{portalArrange,portalObserve});
