Object.assign(window.registeredEffects,{
 prepare(){
  const match=stream.state,owner=match.hero(0);
  owner.hp-=50000;
  for(const player of match.players)player.nextAttack=100000;
  let neutral=null;
  if(owner.key==="chen"){
   const record=match.neutrals.unit("ncen",[-1050,605],"camp",match.neutrals.camps.camps[0].id,0);
   match.neutralEvents([{type:"neutral-spawn",units:[record]}]);
   const creature=[...match.units.values()].find(value=>value.token===record.token);
   creature.idleAggro=false;
   creature.nextAttack=100000;
   neutral=creature.id;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  sync();
  return {owner:owner.id,neutral};
 },
 creature(id){return clickable(field.dynamic.get(id));},
 async unitPixels(code){
  const rows=[];
  for(const unit of stream.state.units.values()){
   const obj=field.dynamic.get(unit.id);
   if(unit.key===code&&unit.hp>0&&obj?.instance?.visible)rows.push({kind:unit.kind,mesh:obj.instance,attachedTo:unit.id,ownerActor:unit.ownerActor,model:obj.model});
  }
  if(!rows.length)throw Error("Missing original unit "+code);
  let best;
  for(let frame=0;frame<8;frame++){
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const current=pixels(rows);
   if(!best||current.pixels>best.pixels)best=current;
   if(best.pixels>3&&best.maximum>12)break;
  }
  return {...best,owners:rows.map(row=>row.ownerActor??null),model:rows[0].model,frame:stream.state.frame};
 },
 async sampleImpact(path){
  const strike=awaitEvent("impetus",3);
  let impact=null;
  for(let frame=0;frame<10;frame++){
   if(frame)advance();
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const rows=models(path);
   if(rows.length){
    const current=pixels(rows);
    if(!impact||current.pixels>impact.pixels||current.pixels===impact.pixels&&current.maximum>impact.maximum)impact={...current,frame:stream.state.frame};
    if(current.pixels>3&&current.maximum>12)break;
   }
  }
  return {strike,impact};
 }
});
