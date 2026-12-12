import {isPaused}from "../shared/status.mjs";
import {isMagicImmune}from "../shared/spell-protection.mjs";

function inventoryState(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 if(!hero||!enemy)return {frame:match.frame,operations:operations.length};
 const stats=match.stats(hero);
 return {frame:match.frame,hero:hero.id,enemy:enemy.id,enemyX:enemy.x,enemyY:enemy.y,enemyHp:enemy.hp,paused:isPaused(match,enemy),invulnerable:Boolean(enemy.invulnerable),
  height:enemy.skillState?.nativeFlyHeightFixed??match.blueprint(enemy).defaultFlyHeightFixed??0,ids:hero.inventory.map(entry=>entry?.id??null),
  stats:[stats.STR,stats.AGI,stats.INT],scale:stats.modelScaleBasisPoints??10000,immune:isMagicImmune(match,hero),mana:hero.mana,maxMana:hero.maxMana,hp:hero.hp,
  itemCooldowns:hero.itemCooldowns,warcryUntil:hero.cooldowns[2],item:match.events.findLast(event=>event.kind==="item"&&event.source===hero.id)??null,
  operations:operations.length,lastOperation:operations.at(-1),targeting:window.dota.inspect().targeting,selection:world.selected?.battleId};
}

function equip(items){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 if(items.length!==6||items.some(id=>!match.data.itemCatalog[id]?.active?.family))throw Error("Equipment test needs the registered active item data");
 hero.inventory=items.map(id=>match.itemRules.newEntry(id,(match.frame-match.started)*50));
 match.syncInventory(hero);
 for(const unit of [hero,enemy]){
  const stats=match.stats(unit);
  Object.assign(unit,{hp:stats.hp,maxHp:stats.hp,mana:stats.mana,maxMana:stats.mana,nextAttack:10000,idleAggro:false,order:{type:"hold"},route:[],cursor:0,facing:unit===enemy?3142:0});
 }
 match.unitBodies.invalidate();match.vision.update(match,true);center(-1020,832);
 return inventoryState();
}

function inspectSlots(){
 const match=stream.state,hero=match.hero(0),root=document.querySelector(".dota-game"),bounds=root.getBoundingClientRect();
 return hero.inventory.map((entry,slot)=>{
  const item=match.data.itemCatalog[entry.id],button=document.querySelector('.dota-inventory [data-item="'+slot+'"]'),canvas=button?.querySelector("canvas");
  const original=world.assets.image(item.icon);
  if(!canvas||canvas.width!==original.width||canvas.height!==original.height)throw Error("Inventory canvas missing for "+item.id);
  const expected=document.createElement("canvas");
  expected.width=original.width;expected.height=original.height;expected.getContext("2d").drawImage(original,0,0);
  const colors=image=>image.getContext("2d").getImageData(0,0,image.width,image.height).data;
  const a=colors(expected),b=colors(canvas);
  let channels=0,pixels=0;
  for(let index=0;index<a.length;index++){if(a[index]!==b[index])channels++;if(index%4===3&&b[index])pixels++;}
  const rect=button.getBoundingClientRect(),center=[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)];
  const quarter=[Math.round((rect.left-bounds.left)*root.offsetWidth/bounds.width*4),Math.round((rect.top-bounds.top)*root.offsetHeight/bounds.height*4),Math.round(rect.width*root.offsetWidth/bounds.width*4),Math.round(rect.height*root.offsetHeight/bounds.height*4)];
  return {id:entry.id,slot,title:button.dataset.tooltipTitle,label:button.getAttribute("aria-label"),nativeTitle:button.hasAttribute("title"),icon:item.icon,text:button.innerText,channels,pixels,quarter,center,hittable:button.contains(document.elementFromPoint(...center))};
 });
}

function invalidPoint(){
 for(const [x,y]of [[-850,1140],[-940,490],[-1020,1140],[-1440,980],[-460,820]]){
  const point=clientPoint(x,y),frame=world.framePoint(...point);
  if(document.elementFromPoint(...point)===world.canvas&&!world.pick(frame.x,frame.y)?.unit)return point;
 }
 throw Error("No empty terrain to test target rejection");
}

async function sampleEffect(path){
 let sample={pixels:0,maximum:0,roots:0};
 for(let index=0;index<20;index++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const rows=models(path);
  if(!rows.length)continue;
  sample=pixels(rows);
  if(sample.pixels>=4&&sample.maximum>12)break;
 }
 return {...sample,frame:stream.state.frame};
}

window.equipmentProbe={equip,inventoryState,inspectSlots,invalidPoint,sampleEffect};
