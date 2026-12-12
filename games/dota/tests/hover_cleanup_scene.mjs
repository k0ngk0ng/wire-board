let hoverMoves=0;
let hoverDataset=null;
document.addEventListener("pointermove",event=>{if(event.isTrusted)hoverMoves++;},true);
const hoverFrames=async(count=3)=>{for(let i=0;i<count;i++)await new Promise(resolve=>requestAnimationFrame(resolve));};
function hoverLookup(role){
 const match=stream.state;
 if(role==="owner")return field.dynamic.get(match.hero(0)?.id);
 if(role==="enemy")return field.dynamic.get(match.hero(1)?.id);
 if(role==="courier")return [...field.dynamic.values()].find(obj=>obj.unit?.skillState?.itemCourier);
 if(role==="shop")return world.objects.find(obj=>obj.shop?.id==="u");
 return field.ground.get(role);
}
function hoverRefresh(){
 const match=stream.state;
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 sync();
}
async function hoverState(){
 await hoverFrames();
 const tip=document.querySelector(".dota-unit-tip"),input=window.dota.inspect().input,point=input.pointer;
 const obj=hoverDataset.pick(point.x,point.y);
 const name=obj&&(obj.unit||obj.isTavern||obj.seller||obj.shop||obj.groundItem)?obj.displayName??obj.name:null;
 const match=stream.state;
 const buttons=[...document.querySelectorAll("[data-item]")].map(button=>{
  const title=button.dataset.tooltipTitle,label=button.getAttribute("aria-label");
  if(button.hasAttribute("title")||!label)throw Error("Invalid inventory tooltip on "+button.dataset.item);
  if(!button.querySelector("canvas"))return "";
  if(title?.split("\n")[0]!==label)throw Error("Inventory tooltip mismatch on "+button.dataset.item);
  return title;
 });
 return {frame:match.frame,moves:hoverMoves,revision:world.cameraRevision,pointer:point,picks:{...hoverDataset.count},visible:!tip.hidden&&!!tip.getClientRects().length,text:tip.hidden?null:tip.textContent,dom:tip.textContent,expected:name,hit:obj?.battleId??obj?.groundItem?.id??null,inventory:match.hero(0)?.inventory.map(entry=>entry?.id??null),buttons,ground:[...field.ground.values()].map(value=>value.name),enemyRendered:!!hoverLookup("enemy"),enemyAlive:match.hero(1)?.hp>0,ownerAlive:match.hero(0)?.hp>0,ownerVisible:hoverLookup("owner")?.instance.visible??false,enemyVisible:!!(match.hero(0)&&match.visibleTo(match.hero(0).team,match.hero(1))),courier:hoverLookup("courier")?.name??null};
}
async function hoverPoint(role){
 await hoverFrames();
 const obj=hoverLookup(role);
 if(!obj)throw Error("Missing selectable hover target "+role);
 return {point:clickable(obj),name:obj.displayName??obj.name,id:obj.battleId??obj.groundItem?.id??null};
}
function hoverPlace(role,x,y){
 const unit=stream.state.hero(role==="owner"?0:1);
 Object.assign(unit,worldPoint(x,y),{nextAttack:100000,order:{type:"hold"},idleAggro:false,facing:0});
 unit.route=[];unit.cursor=0;
}
Object.assign(window.registeredEffects,{
 hoverState,hoverPoint,
 startHover(){
  if(hoverDataset)return true;
  hoverDataset={pick:world.pick.bind(world),count:{all:0,single:0}};
  world.pick=(x,y,candidates)=>{
   const key=candidates?.length===1?"single":"all";
   hoverDataset.count[key]++;
   return hoverDataset.pick(x,y,candidates);
  };
  return true;
 },
 async hoverMap(){
  hoverPlace("owner",-640,960);
  hoverPlace("enemy",-320,960);
  hoverRefresh();
  center(-540,960);
  return hoverState();
 },
 async hoverDrops(ids){
  const match=stream.state,owner=match.hero(0),result=[];
  for(const itemId of ids){
   const entry=match.itemRules.newEntry(itemId,0),drop={id:match.nextId++,owner:owner.id,itemId,charges:entry.charges,x:owner.x+110*fixed,y:owner.y};
   match.drops.push(drop);result.push(drop.id);
  }
  hoverRefresh();
  await hoverFrames();
  return {ids:result,first:await hoverPoint(result[0])};
 },
 async hoverShop(){
  const shop=hoverLookup("shop");
  hoverPlace("owner",shop.x+114,shop.y);
  hoverRefresh();
  center(shop.x,shop.y);
  return hoverPoint("shop");
 },
 async shopIncome(){
  const self=stream.state.hero(0),command=document.querySelector('[data-command^="buy-"]:not(:disabled)'),item=document.querySelector('[data-item="0"]');
  const gold=self.gold;
  self.gold++;
  sync();
  await hoverFrames();
  return {before:gold,after:self.gold,command:!!command?.isConnected,item:!!item?.isConnected};
 },
 async hoverEvent(kind){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  if(kind==="away")match.forcePosition(enemy,-72*fixed,960*fixed);
  else if(kind==="fog")match.forcePosition(owner,-6200*fixed,-6200*fixed);
  else if(kind==="hide")enemy.invisible=true;
  else if(kind==="show")enemy.invisible=false;
  else if(kind==="enemyDeath")match.damage(owner,enemy,enemy.hp,"pure");
  else if(kind==="ownerDeath")match.damage(enemy,owner,owner.hp,"pure");
  else if(kind==="courierDeath"){
   const unit=hoverLookup("courier").unit;
   match.damage(enemy,unit,unit.hp,"pure");
  }else if(kind==="equip"){
   owner.inventory[0]=match.itemRules.newEntry("I05J",0);
   match.syncInventory(owner);
  }else if(kind==="separate")match.forcePosition(owner,-950*fixed,960*fixed);
  else throw Error("Unknown hover condition "+kind);
  hoverRefresh();
  return hoverState();
 },
 async hoverIdle(){
  await hoverFrames(12);
  return hoverState();
 }
});
