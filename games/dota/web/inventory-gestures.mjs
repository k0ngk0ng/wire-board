const holdMs=450;
const iconSize=56;
const touch=event=>event.pointerType==="touch"||event.pointerType==="pen";
const distance=(start,event)=>Math.hypot(event.clientX-start.x,event.clientY-start.y);
const prevent=event=>{event.preventDefault();event.stopImmediatePropagation();};

export function bindInventoryGestures(root,handlers){
 const doc=root.ownerDocument,win=doc.defaultView,bag=root.querySelector(".dota-inventory");
 const pointers=new Map(),suppressed=new Map(),listeners=[];
 const originalTouch=bag.style.touchAction,originalCallout=bag.style.webkitTouchCallout;
 bag.style.touchAction="none";bag.style.webkitTouchCallout="none";
 let canvas=null,source=null,point=null,disposed=false,cancelling=false;
 function listen(node,name,fn){
  node.addEventListener(name,fn,{capture:true,passive:false});
  listeners.push(()=>node.removeEventListener(name,fn,true));
 }
 function buttonAt(node){
  const button=node?.closest?.("button[data-item]");
  return button&&bag.contains(button)&&!button.disabled&&/^[0-5]$/.test(button.dataset.item)?button:null;
 }
 function position(){
  if(!canvas||!point)return;
  const width=root.clientWidth||1600,height=root.clientHeight||1200;
  const left=Math.max(0,Math.min(width-iconSize,point.x+8));
  const top=Math.max(0,Math.min(height-iconSize,point.y+8));
  canvas.style.transform="translate3d("+left+"px,"+top+"px,0)";
 }
 function update(x,y){
  if(disposed||!Number.isFinite(x)||!Number.isFinite(y))return;
  point={x,y};
  if(canvas&&!canvas.hidden)position();
 }
 function follow(x,y){
  const rect=root.getBoundingClientRect();
  if(rect.width>0&&rect.height>0)update((x-rect.left)*(root.clientWidth||1600)/rect.width,(y-rect.top)*(root.clientHeight||1200)/rect.height);
 }
 function refresh(){
  if(disposed)return;
  const active=handlers.active(),image=active&&handlers.image();
  if(!active)for(const entry of pointers.values())if(entry.taken)entry.blocked=true;
  if(!image||!(image.naturalWidth??image.width)||!(image.naturalHeight??image.height)){
   if(canvas)canvas.hidden=true;
   source=null;return;
  }
  if(!canvas){
   canvas=doc.createElement("canvas");
   canvas.className="dota-carried-item";canvas.setAttribute("aria-hidden","true");
   Object.assign(canvas.style,{position:"absolute",top:"0",left:"0",width:iconSize+"px",height:iconSize+"px",objectFit:"contain",zIndex:"6",pointerEvents:"none"});
   root.append(canvas);
  }
  if(source!==image){
   canvas.width=image.naturalWidth||image.width;
   canvas.height=image.naturalHeight||image.height;
   canvas.getContext("2d").drawImage(image,0,0);
   source=image;
  }
  if(canvas.hidden||!canvas.style.transform)position();
  canvas.hidden=false;
 }
 function cancel(){
  if(!cancelling&&handlers.active()){
   cancelling=true;
   try{handlers.cancel();}finally{cancelling=false;}
  }
  refresh();
 }
 function release(entry){
  win.clearTimeout(entry.timer);entry.timer=null;
  entry.captured=false;
  if(bag.hasPointerCapture?.(entry.id))bag.releasePointerCapture(entry.id);
 }
 function suppress(entry){
  suppressed.set(entry.id,{x:entry.x,y:entry.y,lastX:entry.lastX,lastY:entry.lastY,until:win.performance.now()+800});
 }
 function reset(){
  if(disposed)return;
  for(const entry of pointers.values()){
   if(entry.button)suppress(entry);
   release(entry);
  }
  pointers.clear();cancel();
 }
 function press(entry){
  entry.timer=null;
  if(disposed||pointers.get(entry.id)!==entry||entry.blocked)return;
  entry.held=true;
  if(handlers.active()||buttonAt(entry.button)!==entry.button||Number(entry.button.dataset.item)!==entry.slot)return;
  if(bag.setPointerCapture){
   try{bag.setPointerCapture(entry.id);entry.captured=true;}
   catch{return;}
  }
  follow(entry.lastX,entry.lastY);
  entry.taken=Boolean(handlers.take(entry.slot,entry.lastX,entry.lastY));
  refresh();
 }
 function down(event){
  const button=buttonAt(event.target);
  if(!touch(event)){
   if(event.button===0)suppressed.clear();
   if(event.button!==2||doc.pointerLockElement||(!button&&!handlers.active()))return;
   prevent(event);
   if(handlers.active()){cancel();return;}
   follow(event.clientX,event.clientY);
   if(handlers.take(Number(button.dataset.item),event.clientX,event.clientY))refresh();
   return;
  }
  if(event.button!==0)return;
  if(!pointers.size)suppressed.clear();
  const entry={id:event.pointerId,button,slot:button?Number(button.dataset.item):null,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,held:false,taken:false,blocked:false,captured:false,timer:null};
  pointers.set(entry.id,entry);
  if(pointers.size>1||event.isPrimary===false){
   if(!handlers.active()&&![...pointers.values()].some(value=>value.button))return;
   for(const current of pointers.values()){
    current.blocked=true;
    release(current);
   }
   cancel();prevent(event);return;
  }
  if(button&&!handlers.active())entry.timer=win.setTimeout(()=>press(entry),holdMs);
 }
 function move(event){
  const entry=pointers.get(event.pointerId);
  if(entry){
   entry.lastX=event.clientX;entry.lastY=event.clientY;
   if(entry.button&&!entry.held&&distance(entry,event)>8){
    entry.blocked=true;win.clearTimeout(entry.timer);entry.timer=null;
   }
   if(entry.held)prevent(event);
  }
  if(!doc.pointerLockElement&&handlers.active())follow(event.clientX,event.clientY);
 }
 function up(event){
  const entry=pointers.get(event.pointerId);
  if(!entry)return;
  pointers.delete(entry.id);release(entry);
  if(!entry.button)return;
  entry.lastX=event.clientX;entry.lastY=event.clientY;
  const moved=distance(entry,event)>8;
  if(!entry.held&&!entry.blocked&&!moved&&buttonAt(entry.button))return;
  prevent(event);suppress(entry);
  if(entry.blocked||!entry.taken||!handlers.active())return;
  follow(event.clientX,event.clientY);
  const rect=root.getBoundingClientRect();
  if(event.clientX<rect.left||event.clientY<rect.top||event.clientX>=rect.right||event.clientY>=rect.bottom)return;
  const hit=doc.elementFromPoint(event.clientX,event.clientY),target=buttonAt(hit);
  if(moved&&(target&&Number(target.dataset.item)!==entry.slot||hit?.matches?.(".dota-world")&&root.contains(hit))){
   handlers.place(event.clientX,event.clientY);
  }
  refresh();
 }
 function click(event){
  if(!suppressed.size||event.detail===0)return;
  for(const [id,entry]of suppressed){
   if(entry.until<win.performance.now()){suppressed.delete(id);continue;}
   if(id!==event.pointerId&&distance(entry,event)>12&&Math.hypot(entry.lastX-event.clientX,entry.lastY-event.clientY)>12)continue;
   suppressed.delete(id);prevent(event);return;
  }
 }
 listen(root,"pointerdown",down);
 listen(win,"pointermove",move);
 listen(win,"pointerup",up);
 listen(win,"pointercancel",event=>{if(pointers.has(event.pointerId))reset();});
 listen(win,"lostpointercapture",event=>{
  const entry=pointers.get(event.pointerId);
  if(entry?.captured&&event.target===bag||entry?.button&&!entry.held&&entry.button.contains(event.target))reset();
 });
 listen(root,"click",click);
 listen(root,"contextmenu",event=>{if(bag.contains(event.target)||handlers.active())event.preventDefault();});
 listen(win,"blur",event=>{if(event.target===win)reset();});
 for(const name of ["pagehide","orientationchange","resize"])listen(win,name,reset);
 listen(doc,"visibilitychange",()=>{if(doc.hidden)reset();});
 return {reset,update,refresh,destroy(){
  if(disposed)return;
  reset();disposed=true;
  for(const remove of listeners)remove();
  suppressed.clear();canvas?.remove();
  bag.style.touchAction=originalTouch;bag.style.webkitTouchCallout=originalCallout;
 }};
}
