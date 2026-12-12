import {setItemCooldown}from "../shared/cooldowns.mjs";

const panelPaint=async()=>{for(let i=0;i<3;i++)await new Promise(resolve=>requestAnimationFrame(resolve));};
const panelFocus=[];
const panelPointers=[];
let panelCreep;
for(const type of ["pointerdown","pointerup","pointercancel"])window.addEventListener(type,event=>{
  const target=event.target.closest?.("[data-command],[data-unit-icon],[data-item]");
  if(target)panelPointers.push({type,point:[Math.round(event.clientX),Math.round(event.clientY)],device:event.pointerType,trusted:event.isTrusted,at:Math.round(event.timeStamp),key:target.dataset.command??target.dataset.unitIcon??target.dataset.item});
},true);
for(const type of ["blur","focus"])window.addEventListener(type,event=>panelFocus.push({type,trusted:event.isTrusted}));
function panelRect(node){
  if(!node||!node.getClientRects().length||node.hidden)return null;
  const bounds=document.querySelector(".dota-game").getBoundingClientRect(),rect=node.getBoundingClientRect(),style=getComputedStyle(node);
  if(style.visibility==="hidden"||style.opacity==="0"||!rect.width||!rect.height)return null;
  return [(rect.x-bounds.x)*1600/bounds.width,(rect.y-bounds.y)*1200/bounds.height,rect.width*1600/bounds.width,rect.height*1200/bounds.height].map(value=>Math.round(value*4)/4);
}
function panelPixels(canvas,path){
  if(!canvas||!canvas.width||!canvas.height)return null;
  const width=canvas.width,height=canvas.height;
  const actual=canvas.getContext("2d").getImageData(0,0,width,height).data;
  let source=null;
  if(path&&world.assets.urls.has(path.toLowerCase())){
    const native=world.assets.image(path),image=document.createElement("canvas");
    image.width=width;image.height=height;
    image.getContext("2d").drawImage(native,0,0,width,height);
    source=image.getContext("2d").getImageData(0,0,width,height).data;
  }
  let hash=2166136261,pixels=0,changed=0;
  const rgb=[0,0,0];
  for(let i=0;i<actual.length;i++){
    hash=Math.imul(hash^actual[i],16777619);
    if(i%4===3&&actual[i])pixels++;
    if(i%4!==3)rgb[i%4]+=actual[i];
    if(source&&source[i]!==actual[i])changed++;
  }
  return {width,height,pixels,checksum:hash>>>0,rgb,different:source?changed:null};
}
async function panelState(){
  await panelPaint();
  const match=stream.state,info=window.dota.inspect(),hero=match.hero(0),selected=match.units.get(info.selection?.battleId);
  const unit=entry=>{
    if(!entry)return null;
    const stats=match.stats(entry);
    return {key:entry.key,id:entry.id,kind:entry.kind,level:entry.level,xp:entry.xp,hp:entry.hp,maxHp:entry.maxHp,mana:entry.mana,maxMana:entry.maxMana,
      min:stats.min,max:stats.max,armor100:stats.armor100,str:stats.STR,agi:stats.AGI,int:stats.INT,warcry:entry.warcryUntil,items:entry.inventory?.map(x=>x?.id??null)};
  };
  const text=selector=>document.querySelector(selector)?.innerText??"";
  const fields={};
  for(const node of document.querySelectorAll("[data-unit-field]")){
    const rect=panelRect(node);
    if(!rect)continue;
    const canvas=node.matches("canvas")?node:node.querySelector("canvas");
    const highlights=[...node.querySelectorAll("*")].filter(child=>child.innerText?.trim()&&panelRect(child)).map(child=>({text:child.innerText,color:getComputedStyle(child).color}));
    fields[node.dataset.unitField]={rect,text:node.innerText,color:getComputedStyle(node).color,value:node.getAttribute("aria-valuenow"),max:node.getAttribute("aria-valuemax"),image:panelPixels(canvas),highlights};
  }
  const icons=[...document.querySelectorAll("canvas[data-unit-icon]")].filter(panelRect).map(canvas=>({
    kind:canvas.dataset.unitIcon,path:canvas.dataset.path,rect:panelRect(canvas),...panelPixels(canvas,canvas.dataset.path)
  }));
  const quick=document.querySelector(".dota-hero-icon");
  const bag=[...document.querySelectorAll(".dota-inventory [data-item]")].map(node=>{
    const entry=selected?.inventory?.[Number(node.dataset.item)];
    const expected=match.data.itemCatalog[entry?.id]?.icon;
    return {slot:node.dataset.item,rect:panelRect(node),label:node.getAttribute("aria-label"),disabled:node.disabled,filter:getComputedStyle(node).filter,mask:node.hasAttribute("data-cooldown-slot"),charges:node.querySelector(".dota-command-count")?.textContent??null,pixels:panelPixels(node.querySelector("canvas"),expected)};
  });
  return {bag,faction:match.factionGold??null,playerGold:hero?.gold,lastHits:hero?.lastHits,commandTip:panelRect(document.querySelector(".dota-command-tip")),intent:info.targeting.intent,frame:match.frame,unit:unit(selected),owner:unit(hero),selected:info.selection,layout:info.layout.display,quick:panelRect(quick),focus:panelFocus,
    fields,icons,name:text(".dota-unit-name"),nameRect:panelRect(document.querySelector(".dota-unit-name")),details:text(".dota-unit-details"),
    health:text(".dota-health"),mana:text(".dota-mana"),commands:[...document.querySelectorAll("[data-command]")].map(v=>v.dataset.command),
    tip:panelRect(document.querySelector(".dota-unit-tip"))?text(".dota-unit-tip"):null,ops:operations.length,last:operations.at(-1)};
}
Object.assign(window.registeredEffects,{panelState});
function panelPosition(unit,x,y){
  Object.assign(unit,worldPoint(x,y),{idleAggro:false,order:{type:"hold"},nextAttack:100000,facing:0,route:[],cursor:0});
}
function panelRefresh(){
  const match=stream.state;
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  sync();
}
async function panelTarget(kind){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  if(kind==="tower"||kind==="barracks"){
    const unit=match.structures.find(entry=>entry.key===(kind==="tower"?"I70":"IX0"));
    if(!unit)throw Error("Missing original structure "+kind);
    const object=field.static.get(unit.id);
    center(object.x,object.y);
    await panelPaint();
    return {id:unit.id,key:unit.key,protected:match.protected(unit),point:clickable(object)};
  }
  if(kind==="sven"){
    panelPosition(owner,-640,960);
    panelPosition(enemy,-320,960);
    panelRefresh();
    center(-480,960);
    await panelPaint();
    return {id:owner.id,point:clickable(field.dynamic.get(owner.id))};
  }
  if(kind==="sniper"){
    enemy.invisible=false;
    const current=(match.frame-match.started)*50;
    enemy.inventory[3]??=match.itemRules.newEntry("I05G",current);
    setItemCooldown(enemy,match.data.itemCatalog.I05G.cooldownGroup,current,current+1000);
    panelRefresh();
    center(-480,960);
    await panelPaint();
    return {id:enemy.id,point:clickable(field.dynamic.get(enemy.id))};
  }
  if(kind==="creep"){
    const unit=[...match.units.values()].find(entry=>entry.kind==="creep"&&entry.role==="melee"&&entry.team===0&&entry.hp>0);
    panelCreep=unit;
    panelPosition(unit,-730,1120);
    panelRefresh();
    center(-480,960);
    await panelPaint();
    return {id:unit.id,point:clickable(field.dynamic.get(unit.id))};
  }
  if(kind==="item"){
    const entry=match.itemRules.newEntry("I045",(match.frame-match.started)*50);
    const drop={id:match.nextId++,itemId:entry.id,owner:owner.id,charges:entry.charges,x:owner.x-75*fixed,y:owner.y};
    match.drops.push(drop);
    panelRefresh();
    await panelPaint();
    return {id:drop.id,point:clickable(field.ground.get(drop.id))};
  }
  if(kind==="focus"){
    const r=document.querySelector(".dota-hero-icon").getBoundingClientRect();
    return {id:owner.id,point:[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]};
  }
  throw Error("Unknown panel target "+kind);
}
async function panelEvent(kind,amount){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  if(kind==="wound"){
    match.damage(enemy,owner,Math.floor(owner.maxHp/2),"pure");
    owner.mana=Math.floor(owner.maxMana/2);
  }else if(kind==="hide"){
    enemy.invisible=true;
  }else if(kind==="shared"){
    match.forcePosition(owner,-6200*fixed,-6200*fixed);
  }else if(kind==="fog"){
    match.forcePosition(panelCreep,-6128*fixed,-6072*fixed);
  }else if(kind==="xp"){
    match.giveExperience(owner,amount);
  }else if(kind==="step"){
    for(let n=0;n<amount;n++)stream.step();
  }else throw Error("Unknown panel event "+kind);
  panelRefresh();
  await panelPaint();
  return {visible:match.visibleTo(owner.team,enemy),rendered:field.dynamic.has(enemy.id),selected:world.selected?.battleId??null,vision:match.vision.stateAt(owner.team,enemy.x,enemy.y),frame:match.frame};
}
async function panelTip(kind){
  await panelPaint();
  const button=document.querySelector(kind==="status"?'[data-unit-icon="status"]':kind==="observer"?'[data-item="3"]':'[data-command="cast-2"]');
  const tooltip=document.querySelector(".dota-command-tip"),rect=panelRect(tooltip);
  const bounds=button?.getBoundingClientRect();
  const point=bounds?[Math.round(bounds.x+bounds.width/2),Math.round(bounds.y+bounds.height/2)]:null;
  const current=window.dota.inspect();
  return {rect,point,key:button?.dataset.buff??button?.dataset.command??null,hit:point&&button.contains(document.elementFromPoint(...point)),
    described:button?.getAttribute("aria-describedby")===tooltip?.id,heading:rect?tooltip.querySelector("[data-tip-heading]")?.innerText:null,
    color:rect?getComputedStyle(tooltip.querySelector("[data-tip-heading]")).color:null,body:rect?tooltip.innerText:null,canvas:rect?panelPixels(tooltip.querySelector("canvas")):null,
    operations:operations.length,frame:stream.state.frame,now:Math.round(performance.now()),selection:current.selection?.battleId,intent:current.targeting.intent,pointers:panelPointers.slice(-4)};
}
async function panelCompare(reference,observed,display){
  async function load(url){
    const image=new Image();
    image.src=url;
    await image.decode();
    return image;
  }
  const native=await load("/reference/"+reference+".png"),client=await load("/observed/"+observed);
  const zones={
    sven:{attack:[377,401,32,21],armor:[377,425,32,21],primary:[489,412,32,21],hero:[5,20,45,29]},
    tavern:{armor:[377,401,32,21]},
    tower:{attack:[754,934,64,48],armor:[754,990,64,48],"faction-gold":[968.25,947.1375,33.6,25.2]},
    barracks:{armor:[754,934,64,48],"faction-gold":[968.25,947.1375,33.6,25.2]},
  };
  function sample(image,rect){
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    canvas.width=canvas.height=12;
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(image,...rect,0,0,12,12);
    return [...ctx.getImageData(0,0,12,12).data].filter((_,i)=>i%4!==3);
  }
  function similarity(a,b){
    const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
    const ma=mean(a),mb=mean(b);
    let total=0,aa=0,bb=0;
    for(let n=0;n<a.length;n++){
      total+=(a[n]-ma)*(b[n]-mb);
      aa+=(a[n]-ma)**2;
      bb+=(b[n]-mb)**2;
    }
    return aa&&bb?Math.round(total*10000/Math.sqrt(aa*bb)):0;
  }
  const results={};
  for(const [kind,rect]of Object.entries(zones[reference])){
    const [x,y,w,h]=rect,[left,top,width,height]=display;
    const zone=[left+width*x/native.width,top+height*y/native.height,width*w/native.width,height*h/native.height];
    const logical=[1600*x/native.width,1200*y/native.height,1600*w/native.width,1200*h/native.height];
    results[kind]={rect,logical,zone,correlation:similarity(sample(native,rect),sample(client,zone))};
  }
  return {size:[native.width,native.height],zones:results};
}
Object.assign(window.registeredEffects,{panelTarget,panelEvent,panelCompare,panelTip});
let factionAttacker,factionVictim,factionEnemy;
async function panelFaction(kind){
  const match=stream.state,hero=match.hero(0);
  const creep=(team,role)=>[...match.units.values()].find(u=>u.team===team&&u.kind==="creep"&&u.role===role&&u.hp>0);
  if(kind==="army"){
    factionAttacker=creep(0,"melee");
    factionVictim=creep(1,"melee");
    factionEnemy=creep(1,"ranged");
    panelPosition(hero,-860,960);
    panelPosition(match.hero(1),-230,960);
    panelPosition(factionAttacker,-640,960);
    panelPosition(factionVictim,-536,960);
    panelPosition(factionEnemy,-360,960);
    factionVictim.hp=100;
  }else if(kind==="enemy"){
    panelPosition(factionAttacker,-640,960);
    panelPosition(factionEnemy,-390,960);
  }else if(kind==="hero"){
    panelPosition(factionAttacker,-760,1080);
    panelPosition(hero,-640,960);
    panelPosition(factionEnemy,-425,960);
    factionEnemy.invisible=false;
    factionVictim=creep(1,"melee");
    panelPosition(factionVictim,-500,960);
    factionVictim.hp=100;
    hero.nextAttack=0;
  }else if(kind==="hide"){
    factionEnemy.invisible=true;
  }
  panelRefresh();
  center(-560,960);
  await panelPaint();
  const target=kind==="hero"?factionVictim:kind==="enemy"?factionEnemy:factionAttacker;
  return {id:target.id,point:clickable(field.dynamic.get(target.id)),visible:match.visibleTo(0,factionEnemy),rendered:field.dynamic.has(factionEnemy.id)};
}
async function settleFaction(kind){
  const match=stream.state,source=kind==="army"?factionAttacker:match.hero(0);
  if(kind==="army"){
    source.nextAttack=0;
    match.forceAttack(source,factionVictim);
  }
  const start=match.frame,impact=[];
  while(factionVictim.hp>0&&match.frame-start<80){
    stream.step();
    if(source.windup)impact.push([match.frame,source.windup.target,source.windup.at]);
  }
  sync();
  await panelPaint();
  const death=match.events.findLast(event=>event.kind==="death"&&event.target===factionVictim.id);
  return {source:source.id,target:factionVictim.id,start,end:match.frame,impact,death,started:match.started};
}
Object.assign(window.registeredEffects,{panelFaction,settleFaction});
