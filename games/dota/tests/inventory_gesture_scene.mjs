import {inventoryActor}from "../shared/inventory-orders.mjs";
const gestureInputs=[];
window.addEventListener("error",event=>gestureInputs.push({kind:"error",message:event.message}));
window.addEventListener("blur",event=>{
  gestureInputs.push({kind:"blur",trusted:event.isTrusted,at:Math.round(event.timeStamp),slot:event.target?.dataset?.item??null,active:document.hasFocus(),window:event.target===window,intent:window.dota?.inspect().targeting});
},true);
let pressStart=0;
let firstVisible=null;
let gestureSession;
const gestureRoutes=[];
let incomeSample=null;
for(const kind of ["pointerdown","pointermove","pointerup","pointercancel","contextmenu"]){
  window.addEventListener(kind,event=>{
    if(kind==="pointerdown"){pressStart=event.timeStamp;firstVisible=null;}
    const sample={kind,device:event.pointerType,trusted:event.isTrusted,button:event.button,x:Math.round(event.clientX),y:Math.round(event.clientY),at:Math.round(event.timeStamp),elapsed:Math.round(event.timeStamp-pressStart)};
    sample.slot=event.target.closest?.("[data-item]")?.dataset.item??null;
    sample.element=event.target.className;
    gestureInputs.push(sample);
    if(kind==="pointerdown"&&event.pointerType==="touch"&&sample.slot==="0"&&!incomeSample){
      const match=stream.state,hero=match.hero(0),start=match.frame,initial=hero.gold,button=event.target.closest("[data-item]");
      incomeSample={initial,start};
      setTimeout(()=>{
        while(match.frame-start<24&&hero.gold===initial)stream.step();
        sync();
        Object.assign(incomeSample,{gold:hero.gold,frame:match.frame,retained:button.isConnected,elapsed:Math.round(performance.now()-event.timeStamp),intent:window.dota.inspect().targeting.intent});
      },40);
    }
    if(kind!=="pointermove")setTimeout(()=>{
      sample.prevented=event.defaultPrevented;
      sample.intent=window.dota.inspect().targeting;
    },0);
  },true);
}
const gestureFrames=async()=>{for(let i=0;i<3;i++)await new Promise(resolve=>requestAnimationFrame(resolve));};
new MutationObserver(()=>{
  const icon=document.querySelector("canvas.dota-carried-item");
  if(firstVisible===null&&icon&&!icon.hidden&&icon.getClientRects().length)firstVisible=Math.round(performance.now()-pressStart);
}).observe(document.querySelector(".dota-game"),{subtree:true,childList:true,attributeFilter:["hidden","class"]});
function itemVisual(canvas,id){
  if(!canvas||!id||canvas.hidden||!canvas.getClientRects().length)return null;
  const item=stream.state.data.itemCatalog[id],native=world.assets.image(item.icon);
  const style=getComputedStyle(canvas),r=canvas.getBoundingClientRect();
  const expected=document.createElement("canvas");
  expected.width=canvas.width;expected.height=canvas.height;
  const ctx=expected.getContext("2d");
  ctx.drawImage(native,0,0,canvas.width,canvas.height);
  const ref=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const actual=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
  let pixels=0,channels=0;
  for(let i=0;i<ref.length;i++){
    if(i%4===3&&actual[i])pixels++;
    if(ref[i]!==actual[i])channels++;
  }
  return {id,path:item.icon,pixels,channels,original:[native.width,native.height],raster:[canvas.width,canvas.height],center:[r.x+r.width/2,r.y+r.height/2],dimensions:[r.width,r.height],visibility:style.visibility,opacity:style.opacity,pointerEvents:style.pointerEvents};
}
function gestureSlots(unit){
  const root=document.querySelector(".dota-game"),bounds=root.getBoundingClientRect();
  return [...document.querySelectorAll(".dota-inventory [data-item]")].map(button=>{
    const slot=Number(button.dataset.item),rect=button.getBoundingClientRect(),id=unit?.inventory?.[slot]?.id;
    const center=[Math.round(rect.left+rect.width/2),Math.round(rect.top+rect.height/2)];
    const quarter=[(rect.left-bounds.left)*4,(rect.top-bounds.top)*4,rect.width*4,rect.height*4].map(value=>Math.round(value*root.offsetWidth/bounds.width));
    return {slot,id:id??null,center,quarter,hit:button.contains(document.elementFromPoint(...center)),icon:itemVisual(button.querySelector("canvas"),id)};
  });
}
function gestureCourier(match){
  return [...match.units.values()].find(unit=>unit.kind==="summoned"&&unit.ownerActor===0&&unit.skillState?.itemCourier);
}
function gestureUnit(unit){
  if(!unit)return null;
  return {id:unit.id,key:unit.key,x:unit.x,y:unit.y,gold:unit.gold,inventory:unit.inventory,itemCooldowns:unit.itemCooldowns,order:unit.order?.type??null};
}
async function gestureState(){
  await gestureFrames();
  const match=stream.state,hero=match.hero(0),inspect=window.dota.inspect();
  const targeting=inspect.targeting,carried=targeting.carried;
  const icon=document.querySelector(".dota-game canvas.dota-carried-item:not([hidden])");
  return {targeting,frame:match.frame,camera:inspect.camera.target,selection:world.selected?.battleId,owner:gestureUnit(hero),courier:gestureUnit(gestureCourier(match)),
    actor:{phase:match.phase,id:stream.actor,hp:hero.hp,valid:!!inventoryActor(match,stream.actor,hero.id),selected:inspect.selection?.units},
    drops:match.drops.map(({id,itemId,charges,x,y})=>({id,itemId,charges,x,y})),slots:gestureSlots(world.selected?.unit),operations:operations.length,last:operations.at(-1),
    firstVisible,icon:itemVisual(icon,carried?.itemId),shown:!!(icon&&!icon.hidden&&icon.getClientRects().length),layout:inspect.layout.display};
}
async function gestureSetup(){
  const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
  hero.inventory=["I045","I02O","I08O","I05F","I05J",null].map(id=>id?match.itemRules.newEntry(id,(match.frame-match.started)*50):null);
  match.syncInventory(hero);
  Object.assign(hero,worldPoint(-1120,960),{facing:0,nextAttack:100000,order:{type:"hold"},idleAggro:false});
  Object.assign(enemy,worldPoint(-600,960),{facing:3142,nextAttack:100000,order:{type:"hold"},idleAggro:false});
  match.unitBodies.invalidate();match.vision.update(match,true);
  center(-1270,960);
  gestureRoutes.length=0;
  gestureInputs.length=0;
  incomeSample=null;
  beginGestureReplay();
  return gestureState();
}
function beginGestureReplay(){
  const match=stream.state;
  if(!gestureSession){
    const original=stream.socket.send;
    stream.socket.send=bytes=>{
      gestureSession.wire.push({before:stream.state.frame,bytes:[...new Uint8Array(bytes)]});
      return original(bytes);
    };
  }
  gestureSession={start:JSON.stringify(match.checkpoint()),wire:[],checksum:match.checksum()};
}
async function replayGesture(){
  const original=stream.state,peer=new DotaMatch(stream.grid,stream.data,"duel");
  peer.restore(JSON.parse(gestureSession.start));
  const initial=peer.checksum();
  for(const packet of gestureSession.wire){
    while(peer.frame<packet.before)peer.advance();
    if(peer.frame!==packet.before||!peer.apply(decodeOperation(Uint8Array.from(packet.bytes).buffer)))throw Error("Inventory replay rejected an original order");
    peer.advance();
  }
  while(peer.frame<original.frame)peer.advance();
  const record=async match=>({checksum:match.checksum(),frame:match.frame,digest:await digestState(match),hero:gestureUnit(match.hero(0)),courier:gestureUnit(gestureCourier(match)),drops:match.drops});
  return {wire:gestureSession.wire,checkpoint:gestureSession.checksum,restored:initial,live:await record(original),replay:await record(peer)};
}
function verifyGestureRoute(x,y){
  const match=stream.state,hero=match.hero(0),nav=match.nav;
  const start=[hero.x/fixed,hero.y/fixed],end=[x,y];
  const forward=nav.routeFor(hero,x,y),back=nav.routeFor(worldPoint(x,y),...start);
  if(!nav.walkable(...start)||!nav.walkable(x,y)||!forward.length||!back.length)throw Error("Blocked inventory fixture "+JSON.stringify({start,end}));
  gestureRoutes.push({start,end,forward,back});
}
function gestureGround(x,y){
  const point=clientPoint(x,y),frame=world.framePoint(...point);
  if(document.elementFromPoint(...point)!==world.canvas||world.pick(frame.x,frame.y))throw Error("Occupied world point "+x+","+y);
  const hit=world.groundAt(frame.x,frame.y);
  verifyGestureRoute(Math.round(hit.x),Math.round(hit.y));
  return {point,x:Math.round(hit.x),y:Math.round(hit.y)};
}
async function gesturePoint(id){
  for(let attempt=0;attempt<45;attempt++){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const object=field.dynamic.get(id)??field.ground.get(id);
    if(!object?.instance.visible)continue;
    if(Math.abs(object.goalX-object.x)>2||Math.abs(object.goalY-object.y)>2)continue;
    if(object.groundItem)verifyGestureRoute(object.x,object.y);
    try{return clickable(object);}catch(error){if(attempt===44)throw error;}
  }
  throw Error("No reachable world object "+id);
}
function gestureWait(kind){
  const match=stream.state,hero=match.hero(0),gone=()=>!hero.inventory[5];
  const done=()=>{
    if(kind==="drop")return match.drops.some(drop=>drop.itemId==="I045");
    if(kind==="walk")return hero.x>-1130*fixed;
    if(kind==="pickup")return hero.inventory.some(item=>item?.id==="I045");
    if(kind==="courier")return Boolean(gestureCourier(match));
    if(kind==="handoff")return gestureCourier(match).inventory.some(item=>item?.id==="I05F");
    if(kind==="sell")return gone();
    throw Error("Unsupported wait "+kind);
  };
  const start=match.frame,route=[];
  while(!done()&&match.frame-start<160){
    route.push([match.frame,hero.x,hero.y,hero.order?.type]);
    stream.step();
  }
  sync();
  return {done:done(),start,finish:match.frame,route,events:match.events.slice(-12).map(event=>({kind:event.kind,source:event.source,target:event.target,frame:event.frame,itemId:event.itemId,gold:event.gold}))};
}
async function gestureTransfer(kind){
  const match=stream.state,owner=match.hero(0),courier=gestureCourier(match);
  const shop=world.objects.find(object=>object.shop?.id==="u");
  const target=kind==="shop"?shop:null;
  const x=target?target.x+170:-1120,y=target?target.y:960;
  const set=(unit,px,py)=>Object.assign(unit,worldPoint(px,py),{order:{type:"hold"},action:"stand",route:[],cursor:0,target:0,nextAttack:100000,idleAggro:false});
  set(owner,x,y);
  if(!target)set(courier,x+300,y);
  match.unitBodies.invalidate();match.vision.update(match,true);
  center(x,y);
  verifyGestureRoute(target?target.x:x+300,y);
  beginGestureReplay();
  await gestureFrames();
  if(target)return {id:match.shops.find(row=>row.id===target.shop.id).orderId,point:clickable(target)};
  return {id:courier.id,point:await gesturePoint(courier.id),model:field.dynamic.get(courier.id).model};
}
Object.assign(window.registeredEffects,{
  gestureSetup,gestureState,gestureGround,gesturePoint,gestureWait,gestureTransfer,replayGesture,
  gestureInputs:()=>gestureInputs,gestureRoutes:()=>gestureRoutes,gestureWire:()=>gestureSession.wire.at(-1),
  gestureIncome:()=>incomeSample,
  gestureCooldown:slot=>window.dota.inspectCooldown("item",slot),
});
