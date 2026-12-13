function shopPoint(id,x=0,z=64){
 const shop=world.objects.find(o=>o.shop?.id===id);
 return clientPoint(shop.x+x,shop.y,z);
}
function shopHit(point){
 const p=world.framePoint(...point),object=world.pick(p.x,p.y);
 return {point,hit:object?.shop?.id??object?.type??null,field:document.elementFromPoint(...point)===world.canvas};
}
async function shopFocus(id,zoom=1650,gold=4000){
 const object=world.objects.find(o=>o.shop?.id===id);
 stream.state.hero(0).gold=gold;
 world.distance=zoom;center(object.x,object.y);
 await pickFrames();
 const target=shopHit(shopPoint(id)),points=[];
 if(object.type==="nC38")for(const x of [-34,0,34])for(const z of [16,68,120])points.push(shopHit(shopPoint(id,x,z)));
 const box=object.instance.nativeBounds;
 return {target,points,model:object.model,center:world.cameraTarget,bounds:[box.min.toArray(),box.max.toArray()],scale:object.scale,hero:clientPoint(world.hero.x,world.hero.y)};
}
function shopRead(){
 const object=world.selected,shop=object?.shop,hero=stream.state.hero(0);
 const slots=Array.from(document.querySelectorAll(".dota-commands [data-command]"),button=>{
  const action=button.dataset.command,offer=shop?.offers.find(v=>action==="buy-"+v.itemId)??shop?.proxyOnlyOffers.find(v=>action==="recipe-"+v.proxyId);
  const canvas=button.querySelector("canvas"),source=offer?.icon&&world.assets.image(offer.icon),rect=button.getBoundingClientRect();
  return {action,disabled:button.disabled,filter:getComputedStyle(button).filter,button:button.style.gridArea,icon:offer?.icon??null,pixels:Boolean(source&&canvas&&canvas.toDataURL()===source.toDataURL()),point:[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)]};
 });
 return {shop:shop?.id??null,selected:object?.type,tip:document.querySelector(".dota-command-tip:not([hidden])")?.innerText,gold:hero.gold,inventory:hero.inventory.map(v=>v?.id??null),slots,operations:operations.length,last:operations.at(-1),pointer:pointers.at(-1),selection:window.dota.inspect().selection};
}
Object.assign(window.registeredEffects,{shopFocus,shopRead,shopPoint});
