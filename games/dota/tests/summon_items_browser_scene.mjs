const waitDraw=()=>new Promise(resolve=>requestAnimationFrame(resolve));
async function selectedPortrait(){
 await waitDraw();
 const selected=world.selected,instance=world.portrait,renderer=world.renderer,model=instance.source.model;
 const previous=renderer.getRenderTarget(),viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),test=renderer.getScissorTest();
 const target=new THREE.WebGLRenderTarget(180,171),visible=instance.visible;
 const capture=()=>{
  const bytes=new Uint8Array(target.width*target.height*4);
  renderer.setRenderTarget(target);
  renderer.setScissorTest(false);
  renderer.setViewport(0,0,target.width,target.height);
  renderer.clear();
  renderer.render(world.portraitScene,world.portraitCamera);
  renderer.readRenderTargetPixels(target,0,0,target.width,target.height,bytes);
  return bytes;
 };
 let changed=0;
 try{
  const pixels=capture();
  instance.visible=false;
  const empty=capture();
  for(let n=0;n<pixels.length;n+=4)if(Math.max(...[0,1,2].map(i=>Math.abs(pixels[n+i]-empty[n+i])))>8)changed++;
 }finally{
  instance.visible=visible;
  renderer.setRenderTarget(previous);
  renderer.setScissor(scissor);
  renderer.setScissorTest(test);
  renderer.setViewport(viewport);
  target.dispose();
 }
 return {selected:selected.battleId,displayName:selected.displayName,hud:document.querySelector(".dota-unit-name").textContent,name:selected.name,type:selected.type,model:selected.model,bodyAlternate:selected.instance.alternate,portrait:instance.source.path,sequence:model.sequences[instance.sequenceIndex]?.name,alternate:instance.alternate,cameras:model.cameras.length,visible,changed,uuid:instance.uuid,body:selected.instance.uuid};
}
function summonSummary(){
 const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
 const summary=unit=>{
  const definition=match.blueprint(unit),obj=field.dynamic.get(unit.id);
  return {id:unit.id,code:unit.key,x:unit.x/fixed,y:unit.y/fixed,owner:unit.ownerActor,hp:unit.hp,mana:unit.mana,model:obj?.model,original:definition.model,speed:match.stats(unit).speed,move:definition.movementType,sight:definition.trueSightRadius,inventory:unit.inventory?.map(entry=>entry?.id??null),order:unit.order,cooldowns:unit.cooldowns,flyHeight:obj?.flyHeight};
 };
 const summoned={};
 for(const unit of match.units.values()){
  if(unit.kind!=="summoned"||unit.ownerActor!==owner.actor)continue;
  const role=unit.skillState.itemCourier?"courier":unit.skillState.necronomicon?.role;
  if(role)summoned[role]=summary(unit);
 }
 return {frame:match.frame,owner:summary(owner),enemy:summary(enemy),...summoned,selected:world.selected?.battleId,operations:operations.length,commands:[...document.querySelectorAll("[data-command]")].map(node=>node.dataset.command),drops:match.drops.map(drop=>drop.itemId),lightning:field.visuals.lightnings.inspect()};
}
async function summonPoint(id){
 for(let i=0;i<24;i++){
  await waitDraw();
  const object=field.dynamic.get(id)??field.ground.get(id);
  if(!object?.instance.visible)continue;
  if(Math.hypot((object.goalX??object.x)-object.x,(object.goalY??object.y)-object.y)>3&&i<20)continue;
  try{return clickable(object);}catch(error){if(i===23)throw error;}
 }
 throw Error("Cannot select original unit "+id+" in "+JSON.stringify(summonSummary()));
}
Object.assign(window.registeredEffects,{
 summonSummary,summonPoint,selectedPortrait,
 rootedPoses(){
  return world.objects.filter(unit=>unit.nativeRootAbility).map(unit=>({model:unit.model,alternate:unit.instance.alternate,sequence:unit.instance.source.model.sequences[unit.instance.sequenceIndex].name}));
 },
 prepareSummons(){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  Object.assign(owner,worldPoint(-640,960),{nextAttack:100000,facing:0});
  Object.assign(enemy,worldPoint(-340,960),{nextAttack:100000});
  owner.inventory[0]=match.itemRules.newEntry("I05J",0);
  owner.inventory[1]=match.itemRules.newEntry("I09Y",0);
  match.syncInventory(owner);
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  center(-625,960);
  return summonSummary();
 },
 groundPoint(x,y){
  const [a,b]=clientPoint(x,y),p=world.framePoint(a,b);
  if(document.elementFromPoint(a,b)!==world.canvas||world.pick(p.x,p.y))throw Error("Unusable move point "+x+","+y);
  return [a,b];
 },
 async dropByCourier(id,itemId){
  const match=stream.state,courier=match.units.get(id),entry=match.itemRules.newEntry(itemId,0);
  if(!courier?.skillState.itemCourier)throw Error("Courier required");
  const drop={id:match.nextId++,itemId,owner:match.hero(0).id,charges:entry.charges,x:courier.x+105*fixed,y:courier.y};
  match.drops.push(drop);
  sync();
  return {id:drop.id,itemId,screen:await summonPoint(drop.id)};
 },
 async unitPixels(id){
  const obj=field.dynamic.get(id),unit=stream.state.units.get(id);
  if(!unit||!obj?.instance.visible||obj.model!==stream.state.blueprint(unit).model)throw Error("Missing original summoned unit model "+id);
  let best;
  for(let i=0;i<9;i++){
   await waitDraw();
   const current=pixels([{kind:"summoned",mesh:obj.instance,attachedTo:id}]);
   if(!best||current.pixels>best.pixels)best=current;
   if(best.pixels>=4&&best.maximum>12)break;
  }
  return {...best,code:unit.key,owner:unit.ownerActor,model:obj.model,frame:stream.state.frame};
 },
 async untilEvent(kind,source,after){
  const match=stream.state;
  for(let n=0;n<=80;n++){
   const event=match.events.find(item=>item.kind===kind&&item.source===source&&item.frame>after);
   if(event){await waitDraw();return event;}
   if(n<80)advance();
  }
  throw Error("Missing "+kind+" from "+source+" in "+JSON.stringify(summonSummary()));
 }
});
