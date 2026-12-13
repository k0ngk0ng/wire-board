const fogPaint=async()=>{for(let i=0;i<3;i++)await new Promise(resolve=>requestAnimationFrame(resolve));};
let fogPos;

async function fogState(count=0){
 const m=stream.state,h=m.hero(0),enemy=m.hero(1),{x,y,tower}=fogPos;
 if(count==="damage")m.damage(enemy,h,300,"pure");
 else if(count)m.advance(count);
 sync();await fogPaint();
 const tip=document.querySelector(".dota-unit-tip"),client=window.dota.inspect();
 return {frame:m.frame,hero:[h.x,h.y],seen:m.vision.stateAt(0,x*fixed,y*fixed),observedEnemy:m.visibleTo(0,enemy),
  enemyModel:field.dynamic.has(enemy.id),enemyId:enemy.id,towerVisible:tower&&m.visibleTo(0,tower),mana:h.mana,
  charges:h.charges,order:h.order?.type??null,walkable:m.nav.walkable(h.x/fixed,h.y/fixed),cooldown:h.itemCooldowns.AIbk??0,
  mode:client.targeting.mode,intent:client.targeting.intent,tip:tip.hidden?null:tip.textContent,pick:client.selection?.id,
  cast:m.events.filter(event=>event.kind==="cast"&&event.source===h.id),operations:operations.slice(),
  trees:m.destructibles.dead.size};
}

async function fogSetup(scenario){
 const m=stream.state,h=m.hero(0),enemy=m.hero(1),tower=scenario==="tower"?m.structures.find(u=>u.key==="C00"):null;
 const [sx,sy,x,y]=scenario==="trees"?[3008,-2832,2816,-3456]:tower?[-768,-64,1056,-96]:[-768,-64,-320,-128];
 fogPos={x,y,tower};
 for(const u of m.units.values()){
  if(u.kind!=="hero"&&u!==tower)u.hp=0;
  u.idleAggro=false;u.nextAttack=99999;u.order={type:"hold"};
 }
 if(!m.forcePosition(h,x*fixed,y*fixed)||m.vision.stateAt(0,x*fixed,y*fixed)!==2)throw Error("Initial vision failed");
 m.forcePosition(enemy,x*fixed,y*fixed);m.forcePosition(h,sx*fixed,sy*fixed);
 h.inventory[0]=m.itemRules.newEntry("I04H",0);m.syncInventory(h);h.mana=h.maxMana;
 center(x,y);await fogPaint();
 const rect=document.querySelector(".dota-minimap").getBoundingClientRect();
 const slot=document.querySelector('[data-item="0"]').getBoundingClientRect();
 const projected=tower?clickable(field.static.get(tower.id)):clientPoint(x,y);
 const logical=world.framePoint(...projected),anchor=world.groundAt(logical.x,logical.y);
 const minimap=[Math.round(rect.left+(x+8192)*rect.width/16384),Math.round(rect.top+(8192-y)*rect.height/16384)];
 return {before:await fogState(),screen:projected,minimap,slot:[Math.round(slot.x+slot.width/2),Math.round(slot.y+slot.height/2)],
  wanted:[x,y],pointer:[Math.round(anchor.x),Math.round(anchor.y)],pointWalkable:m.nav.walkable(x,y),
  ground:[m.vision.height(h.x,h.y),m.vision.height(enemy.x,enemy.y)],tower:tower?.id??null,staticPick:world.pick(logical.x,logical.y)?.battleId??null};
}
Object.assign(window.registeredEffects,{fogSetup,fogState});
