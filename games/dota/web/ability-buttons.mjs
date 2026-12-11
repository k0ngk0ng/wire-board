export function abilityButtonVisible(ability){
 const button=ability?.button;return Array.isArray(button)&&button.length===2&&Number.isSafeInteger(button[0])&&Number.isSafeInteger(button[1])&&button[0]>=0&&button[0]<4&&button[1]>=0&&button[1]<3;
}

export function bindAbilityButtons(root){
 let entries=new Map();const pointers=new Map(),listeners=[];
 const listen=(target,name,handler,options)=>{target.addEventListener(name,handler,options);listeners.push(()=>target.removeEventListener(name,handler,options));};
 const entryFor=event=>{const button=event.target.closest?.("[data-command]");return button&&root.contains(button)?entries.get(button.dataset.command):null;};
 const release=pointerId=>{const pointer=pointers.get(pointerId);if(!pointer)return null;clearTimeout(pointer.timer);pointers.delete(pointerId);if(root.hasPointerCapture?.(pointerId))root.releasePointerCapture(pointerId);return pointer;};
 const reset=()=>{for(const pointerId of [...pointers.keys()])release(pointerId);};
 listen(root,"pointerdown",event=>{
  const entry=entryFor(event);if(event.pointerType!=="touch"&&event.pointerType!=="pen"||event.button!==0||!entry?.autocast||!entry.toggle)return;
  event.preventDefault();const blocked=[...pointers.values()].some(value=>value.action===entry.action),pointer={action:entry.action,x:Math.round(event.clientX),y:Math.round(event.clientY),blocked,moved:false,held:false,timer:null};pointers.set(event.pointerId,pointer);root.setPointerCapture?.(event.pointerId);
  if(!blocked)pointer.timer=setTimeout(()=>{const current=entries.get(pointer.action);if(pointers.get(event.pointerId)!==pointer||pointer.moved||!current?.autocast||!current.toggle)return;pointer.held=true;current.toggle();},500);
 },{passive:false});
 listen(root,"pointermove",event=>{const pointer=pointers.get(event.pointerId);if(!pointer)return;const dx=Math.round(event.clientX)-pointer.x,dy=Math.round(event.clientY)-pointer.y;if(dx*dx+dy*dy>100){pointer.moved=true;clearTimeout(pointer.timer);}});
 listen(root,"pointerup",event=>{const pointer=release(event.pointerId);if(!pointer)return;event.preventDefault();const entry=entries.get(pointer.action);if(!pointer.blocked&&!pointer.moved&&!pointer.held&&entry?.autocast)entry.execute?.();},{passive:false});
 listen(root,"pointercancel",event=>release(event.pointerId));
 listen(root,"lostpointercapture",event=>release(event.pointerId));
 listen(root,"click",event=>{const entry=entryFor(event);if(entry?.autocast&&(event.pointerType==="touch"||event.pointerType==="pen"||event.sourceCapabilities?.firesTouchEvents)){event.preventDefault();event.stopImmediatePropagation();}},true);
 listen(root,"contextmenu",event=>{const entry=entryFor(event);if(!entry?.autocast||!entry.toggle)return;event.preventDefault();if(event.pointerType!=="touch"&&event.pointerType!=="pen"&&![...pointers.values()].some(value=>value.action===entry.action))entry.toggle();});
 listen(window,"blur",reset);listen(window,"pagehide",reset);listen(document,"visibilitychange",()=>{if(document.hidden)reset();});
 return {update(values){entries=new Map(values.map(value=>[value.action,value]));for(const [pointerId,pointer]of pointers)if(!entries.get(pointer.action)?.autocast)release(pointerId);},reset,destroy(){reset();for(const remove of listeners)remove();listeners.length=0;entries.clear();}};
}
