import {buybackOffer}from "../shared/buyback.mjs";
import {fortifyOffer}from "../shared/fortify.mjs";

function circleReset(team){
 const match=new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:[team,1-team,team,1-team]});
 match.round=++round;
 key="sven";
 for(const [actor,pick]of [[1,"sniper"],[2,"lina"],[3,"zeus"]]){
  const operation={type:"pick",actor,arg:heroes.indexOf(pick),sequence:1,frame:1};
  if(!match.apply(decodeOperation(encodeOperation(operation))))throw Error("Circle fixture opponent pick rejected");
 }
 match.advance();
 install(match.checkpoint());
 operations.length=0;
 pointers.length=0;
 keys.length=0;
 sync();
 const tavern=world.taverns.find(item=>item.type===match.data.heroes[key].tavern);
 center(tavern.x,tavern.y);
 return {tavern:clickable(tavern),type:tavern.type};
}

function circleState(){
 const match=stream.state,hero=match.hero(0);
 if(!hero)return {picked:false,phase:match.phase,operations:operations.length};
 const offer=buybackOffer(match,hero),enemy=match.hero(1),ally=match.hero(2);
 const protectedUnits=match.structures.filter(unit=>unit.skillState?.fortification);
 return {
  frame:match.frame,operations:operations.length,phase:match.phase,team:hero.team,seat:hero.playerColor,
  hp:hero.hp,maxHp:hero.maxHp,mana:hero.mana,maxMana:hero.maxMana,gold:hero.gold,xy:[hero.x/fixed,hero.y/fixed],
  cost:offer.cost,reason:offer.reason,available:offer.available,selected:world.selected?.seller?.seat??null,
  protected:protectedUnits.filter(unit=>unit.team===hero.team).length,enemyProtected:protectedUnits.filter(unit=>unit.team!==hero.team).length,
  allyUntil:fortifyOffer(match,2).cooldownUntil,enemyUntil:fortifyOffer(match,1).cooldownUntil,
  allyBuybackUntil:buybackOffer(match,ally).cooldownUntil,enemyBuybackUntil:buybackOffer(match,enemy).cooldownUntil,
  fortify:match.events.findLast(event=>event.kind==="fortify"&&event.source===hero.id)??null,
  buyback:match.events.findLast(event=>event.kind==="buyback"&&event.source===hero.id)??null,
 };
}

function prepareCircle(){
 const match=stream.state,hero=match.hero(0);
 if(hero.key!=="sven"||match.phase!=="playing")throw Error("Expected a real Sven tavern pick");
 for(const unit of match.players){
  Object.assign(unit,{level:10,idleAggro:false,order:{type:"hold"},nextAttack:99999});
  match.updateVitals(unit);
  unit.hp=unit.maxHp;
  unit.mana=unit.maxMana;
 }
 const opponent=match.hero(1);
 Object.assign(match.hero(2),worldPoint(opponent.x/fixed,opponent.y/fixed+180));
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 sync();
 return circleState();
}

function circleModels(){
 return world.objects.filter(item=>item.type==="ncop").map(item=>{
  const instance=item.instance;
  return {id:item.sourceId,seat:item.seller?.seat,team:item.seller?.team,x:instance.position.x,y:instance.position.y,
   facing:Math.round(instance.rotation.z*180/Math.PI),selectionScale:Number(item.fields.scale),model:instance.source?.path,
   modelScale:instance.scale.x,alpha:Math.round(255*instance.nativeAlpha),visible:instance.visible};
 }).sort((a,b)=>a.seat-b.seat);
}

function circleObject(seat){
 const object=world.objects.find(item=>item.seller?.seat===seat);
 if(!object)throw Error("Missing circle "+seat);
 return object;
}

function circleAim(seat){
 const object=circleObject(seat);
 center(object.x,object.y);
 const origin=clientPoint(object.x,object.y,0);
 const pick=point=>{
  const frame=world.framePoint(...point);
  return document.elementFromPoint(...point)===world.canvas?world.pick(frame.x,frame.y):null;
 };
 const point=pick(origin)===object?origin:clickable(object);
 const hit=pick(point);
 return {seat,id:object.sourceId,origin,point,pickedSeat:hit?.seller?.seat,model:object.instance.source.path};
}

async function circleScan(){
 const results=[];
 for(const model of circleModels()){
  const object=circleObject(model.seat);
  center(object.x,object.y);
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const hits={},bounds=object.instance.nativeBounds;
  const record={seat:model.seat,id:object.sourceId,hits,correct:0,total:0,expectedAlpha:model.alpha,bounds:[bounds.min.toArray(),bounds.max.toArray()]};
  record.materials=object.instance.bindings.filter(b=>b.mesh.visible).map(b=>({mode:b.layer.filterMode,transparent:b.mesh.material.transparent,opacity:b.mesh.material.opacity,depthWrite:b.mesh.material.depthWrite}));
  for(let dx=-56;dx<=56;dx+=8)for(let dy=-56;dy<=56;dy+=8){
   if(dx*dx+dy*dy>56*56)continue;
   const point=clientPoint(object.x+dx,object.y+dy,0);
   const logical=world.framePoint(...point);
   const hit=world.pick(logical.x,logical.y);
   const which=hit?.sourceId??hit?.id??"ground";
   if(!dx&&!dy){
    record.center=which;
    record.centerWithoutOtherObjects=world.pick(logical.x,logical.y,[object])?.sourceId??null;
    record.centerType=hit?.displayName??hit?.type??null;
    record.excluded=world.pick(logical.x,logical.y,world.objects.filter(entry=>entry!==object))===object;
    const shown=object.instance.visible;
    try{
     object.instance.visible=false;
     record.hidden=world.pick(logical.x,logical.y)===object;
    }finally{object.instance.visible=shown;}
    const edge=world.framePoint(...clientPoint(object.x+92,object.y,0));
    record.outside=world.pick(edge.x,edge.y,[object])===object;
   }
   hits[which]=(hits[which]??0)+1;
   record.total++;
   if(hit===object)record.correct++;
  }
  results.push(record);
 }
 return results;
}

async function circleMeasure(seat){
 const mesh=circleObject(seat).instance;
 const before=stream.state.checksum();
 let sample;
 for(let i=0;i<12;i++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  sample=pixels([{kind:"circle",mesh}]);
  if(sample.pixels>=12&&sample.maximum>12)break;
 }
 if(before!==stream.state.checksum())throw Error("Circle render changed gameplay");
 return {...sample,checksum:before,alpha:Math.round(255*mesh.nativeAlpha),sequence:mesh.source.model.sequences[mesh.sequenceIndex]?.name};
}

function nativeOpenings(tiles){
 const texture=document.createElement("canvas");
 texture.width=1600;
 texture.height=1200;
 const context=texture.getContext("2d");
 context.fillStyle="#000";
 context.fillRect(0,0,1600,1200);
 let x=0;
 for(const path of tiles){
  const tile=world.assets.image(path);
  context.drawImage(tile,x,1200-tile.height);
  x+=tile.width;
 }
 const gaps=canvas=>{
  const data=canvas.getContext("2d").getImageData(0,0,1600,1200).data;
  function spans(begin,end,index){
   const result=[];
   let start=null;
   for(let i=begin;i<end;i++){
    const p=index(i)*4,black=data[p]===0&&data[p+1]===0&&data[p+2]===0;
    if(black&&start===null)start=i;
    if(!black&&start!==null){if(i-start>30)result.push([start,i]);start=null;}
   }
   return result;
  }
  return {columns:spans(1200,1600,n=>955*1600+n),rows:spans(900,1200,n=>n*1600+1270)};
 };
 const original=gaps(texture),shown=gaps(document.querySelector(".dota-hud"));
 return {...original,hudMatchesOriginal:JSON.stringify(original)===JSON.stringify(shown),shown};
}

function circleCommands(){
 const match=stream.state,hero=match.hero(0),game=document.querySelector(".dota-game"),root=game.getBoundingClientRect();
 return [...document.querySelectorAll(".dota-commands [data-command]")].map(button=>{
  const action=button.dataset.command;
  if(!["buyback","fortify"].includes(action))return {action,disabled:button.disabled};
  const offer=action==="buyback"?buybackOffer(match,hero):fortifyOffer(match,0);
  const path=offer.available||offer.remainingFrames?offer.icon:offer.disabledIcon;
  const source=world.assets.image(path),canvas=button.querySelector("canvas");
  if(!canvas||canvas.width!==source.width||canvas.height!==source.height)throw Error("Circle image size differs "+action);
  const native=document.createElement("canvas");
  native.width=source.width;
  native.height=source.height;
  native.getContext("2d").drawImage(source,0,0);
  const colors=image=>image.getContext("2d").getImageData(0,0,image.width,image.height).data;
  const actual=colors(canvas),expected=colors(native);
  let differences=0,count=0;
  for(let i=0;i<actual.length;i++){
   if(actual[i]!==expected[i])differences++;
   if(i%4===3&&actual[i]!==0)count++;
  }
  const rect=button.getBoundingClientRect(),point=[Math.round(rect.left+rect.width/2),Math.round(rect.top+rect.height/2)];
  const logical=[(rect.left-root.left)*1600/root.width,(rect.top-root.top)*1200/root.height,rect.width*1600/root.width,rect.height*1200/root.height];
  const description=offer.ubertip.replace(/\|c[0-9a-f]{8}|\|r/gi,"").replaceAll("|n","\n").trim();
  const title=button.dataset.tooltipTitle,label=button.getAttribute("aria-label");
  if(button.hasAttribute("title")||!label||title?.split("\n")[0]!==label)throw Error("Invalid circle tooltip on "+action);
  return {
   action,disabled:button.disabled,path,slot:Number(button.dataset.cooldownSlot),area:button.style.gridArea.split("/").map(Number),
   title,label,descriptionMatches:title.includes(description),
   mismatchedChannels:differences,pixels:count,textureSize:[canvas.width,canvas.height],logical,center:point,
   hittable:button.contains(document.elementFromPoint(...point)),text:button.textContent,digits:button.querySelectorAll(".dota-command-count").length,
  };
 });
}

async function circleGlyph(){
 const match=stream.state,side=match.hero(0).team;
 const tower=match.structures.find(unit=>unit.team===side&&unit.role==="tower"&&unit.hp>0&&unit.skillState?.fortification);
 if(!tower)throw Error("No living fortified tower for team "+side);
 const effect=match.data.rules.fortify.teams[side].effect,path=effect.model;
 center(tower.x/fixed,tower.y/fixed);
 const started=performance.now();
 let best;
 while(performance.now()-started<=effect.modelDurationMs+400){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const rows=models(path).filter(item=>item.kind==="attachment");
  const selected=rows.filter(item=>item.attachedTo===tower.id);
  if(!selected.length)continue;
  const sample=pixels(selected);
  const hostile=rows.some(entry=>entry.attachedTo&&match.units.get(entry.attachedTo)?.team!==side);
  if(!best||sample.maximum>best.maximum)best={...sample,path,hostile,target:tower.id,elapsed:Math.round(performance.now()-started)};
  if(sample.pixels>=12&&sample.maximum>24)return {...sample,path,hostile,target:tower.id,elapsed:Math.round(performance.now()-started)};
 }
 if(!best)throw Error("Missing live tower attachment "+path);
 return best;
}

window.circleProbe={
 reset:circleReset,ready:()=>stream.state?.phase==="playing"&&stream.state.hero(0)?.key==="sven",prepare:prepareCircle,
 glyph:circleGlyph,scan:circleScan,
 aim:circleAim,selected:()=>world.selected?.seller?.seat??null,state:circleState,models:circleModels,commands:circleCommands,measure:circleMeasure,openings:nativeOpenings,
 kill(){
  const match=stream.state,hero=match.hero(0);
  hero.gold=0;
  match.damage(match.hero(1),hero,hero.hp,"pure");
  sync();
  return circleState();
 },
 fund(){stream.state.hero(0).gold=5000;sync();return circleState();},
 advance(count){for(let i=0;i<count;i++)stream.step();sync();return circleState();},
};
