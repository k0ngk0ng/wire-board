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

async function shopOverlap(zoom,offset,withSummon=false){
 const m=stream.state,hero=m.hero(0),shop=world.objects.find(o=>o.shop?.id==="I00");
 world.distance=zoom;
 Object.assign(hero,worldPoint(shop.x+offset,shop.y),{idleAggro:false,nextAttack:9999,order:{type:"hold"}});
 let companion;
 if(withSummon)companion=m.spawnSummoned(hero,{...m.data.creeps.sentinel.melee,hp:3400},[shop.x+180,shop.y],{controllable:true});
 m.unitBodies.invalidate();m.vision.update(m,true);center(shop.x,shop.y);
 const object=field.dynamic.get(hero.id);
 object.x=hero.x/fixed;object.y=hero.y/fixed;object.instance.position.set(object.x,object.y,world.height(object.x,object.y));
 await pickFrames();
 const spheres=pickShapes(object);
 const positions=spheres.map(s=>{
  const point=s.center.clone().project(world.camera);
  const loc=world.clientPoint((1+point.x)*world.frameWidth/2,(1-point.y)*world.frameHeight/2);
  return [Math.round(loc.x),Math.round(loc.y)];
 });
 const body=positions.sort((a,b)=>a[1]-b[1])[0]??clientPoint(object.x,object.y,80);
 return {hero:hero.id,feet:clientPoint(object.x,object.y,0),body,spheres:spheres.length,shop:shopPoint("I00"),summon:companion?.id,other:companion&&clientPoint(companion.x/fixed,companion.y/fixed),ops:operations.length};
}
Object.assign(window.registeredEffects,{shopOverlap});
