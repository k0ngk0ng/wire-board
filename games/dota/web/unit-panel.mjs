import {nativeAttributeAdjustments}from "../shared/native-attributes.mjs";
import {powerupDefinition}from "../shared/powerups.mjs";
import {TopPanel}from "./top-panel.mjs";
import {visibleBuffs}from "./unit-buffs.mjs";

const pixels=value=>value+"px";
const gold="#fcd312";
const signed=value=>value>0?"+"+value:String(value);

function place(parent,tag,x,y,width,height){
 const node=document.createElement(tag);
 Object.assign(node.style,{position:"absolute",left:pixels(x),top:pixels(y)});
 if(width!==undefined)node.style.width=pixels(width);
 if(height!==undefined)node.style.height=pixels(height);
 parent.append(node);
 return node;
}

function label(parent,text,x,y,color,width){
 const node=place(parent,"span",x,y,width);
 if(color)node.style.color=color;
 node.textContent=text;
 return node;
}

function value(parent,key,x,y,base,total,bonus=0){
 const node=label(parent,base,x,y);
 node.dataset.unitField=key;
 node.dataset.value=String(total);
 if(bonus){
  const extra=document.createElement("span");
  extra.textContent=" "+signed(bonus);
  extra.style.color=bonus>0?"#00ff00":"#ff0000";
  node.append(extra);
 }
 return node;
}

function icon(parent,assets,path,kind,x,y,size){
 const source=assets.image(path);
 const node=place(parent,"canvas",x,y,size,size);
 node.width=source.width;
 node.height=source.height;
 node.dataset.path=path;
 if(kind)node.dataset.unitIcon=kind;
 node.getContext("2d").drawImage(source,0,0);
 return node;
}

function healthTint(current,max){
 const f=Math.fround(current/max);
 if(current*10>max*6)return [Math.trunc(Math.fround(510*Math.fround(1-f))),255,0];
 const divisor=Math.fround(current*10>max*3?0.6:0.8);
 return [255,Math.trunc(Math.fround(255*Math.fround(f/divisor))),0];
}

class Meter{
 constructor(parent,assets,bars,key,x,y,width,height){
  const xp=key==="experience",hp=key==="quick-hp";
  this.container=place(parent,"span",x,y,width,height);
  this.container.dataset.unitField=key;
  this.container.setAttribute("role","progressbar");
  this.container.setAttribute("aria-label",xp?"经验":hp?"生命值":"魔法值");
  this.container.setAttribute("aria-valuemin","0");
  this.canvas=place(this.container,"canvas",0,0,width,height);
  this.canvas.width=Math.round(width);
  this.canvas.height=Math.round(height);
  this.hp=hp;
  this.color=xp?bars.xpColor:bars.manaColor;
  this.background="rgb("+bars.backgroundColor.join(",")+")";
  this.source=assets.image(xp?bars.xp:hp?bars.hpSmall:bars.manaSmall);
  this.border=xp?assets.image(bars.xpBorder):null;
 }

 paint(current,maximum){
  if(this.now===current&&this.maximum===maximum)return;
  this.now=current;
  this.maximum=maximum;
  this.container.hidden=!(maximum>0);
  if(this.container.hidden)return;
  const now=Math.max(0,Math.min(maximum,current));
  this.container.setAttribute("aria-valuenow",String(now));
  this.container.setAttribute("aria-valuemax",String(maximum));
  const {width,height}=this.canvas,fill=Math.round(now*width/maximum);
  const color=(this.hp?healthTint(now,maximum):this.color).join(",");
  if(this.fill===fill&&this.tint===color)return;
  this.fill=fill;
  this.tint=color;
  const ctx=this.canvas.getContext("2d");
  ctx.fillStyle=this.background;
  ctx.fillRect(0,0,width,height);
  if(fill>0){
   ctx.save();
   ctx.drawImage(this.source,0,0,this.source.width*fill/width,this.source.height,0,0,fill,height);
   ctx.globalCompositeOperation="multiply";
   ctx.fillStyle="rgb("+color+")";
   ctx.fillRect(0,0,fill,height);
   ctx.restore();
  }
  if(this.border)ctx.drawImage(this.border,0,0,width,height);
 }
}

function attributes(parent,assets,panel,unit,definition,stats){
 const gains=nativeAttributeAdjustments(unit);
 icon(parent,assets,panel.primary[definition.primary],"primary",196.125,93,64);
 for(const [key,title,y]of [["STR","strength",68.5],["AGI","agility",110.5],["INT","intellect",152.5]]){
  const perLevel=definition.attributeGainHundredths?.[key]??definition.attributeGainTenths[key]*10;
  const base=definition.attributesLevel1[key]+Math.floor(perLevel*(unit.level-1)/100)+gains[key];
  label(parent,panel.labels[title],260.125,y,gold);
  value(parent,key.toLowerCase(),270.125,y+17,base,stats[key],stats[key]-base);
 }
}

function offense(parent,stats,definition,unit){
 const dice=definition.attackDice;
 const damage=unit.kind==="hero"?dice.base+stats[definition.primary]+dice.count:(definition.attackMin??0)+(unit.growthDamage??0);
 const delta=stats.min-damage;
 const end=stats.max-delta;
 const text=damage===end?String(damage):damage+" - "+end;
 value(parent,"attack",82,93.5,text,stats.min+"-"+stats.max,delta);
}

function defenses(parent,assets,match,panel,unit,definition,stats){
 const attack=unit?.kind==="structure"?unit.role==="tower"||unit.role==="fountain":stats?.max>0;
 const upgrades=panel.upgrades[definition?.type]??panel.upgrades[definition?.id];
 const draw=(key,y,type,level)=>{
  const upgrade=upgrades?.[key];
  const table=upgrade?panel[key]:key==="attack"?panel.neutralAttack:panel.neutralArmor;
  icon(parent,assets,table[type]??table.unknown,key,8,y+2,64);
  if(upgrade)Object.assign(label(parent,level,39.75,y+43.25,null,34).style,{fontSize:"18px",textAlign:"center"});
  label(parent,panel.labels[key==="attack"?"damage":"armor"],72,y+8,gold);
 };
 if(attack){
  const growth=match.data.rules.creepGrowth.upgrades[upgrades?.attack];
  const level=growth?Math.trunc((unit.growthDamage??0)/growth.damagePerLevel):0;
  draw("attack",62.5,definition.attackType,level);
  offense(parent,stats,definition,unit);
 }
 const y=attack?125:62.5;
 draw("armor",y,definition?.armorType??"fort",0);
 if(!unit||unit.invulnerable){
  value(parent,"armor",82,y+31,panel.labels.invulnerable,"invulnerable").style.color=panel.labels.invulnerableColor;
 }else{
  const base=unit.kind==="hero"?definition.armorBaseHundredths+stats.AGI*definition.armorPerAgilityHundredths:definition.armorHundredths??(definition.armor??0)*100;
  const armor=Math.round(stats.armor100/100),natural=Math.round(base/100);
  value(parent,"armor",82,y+31,natural,armor,armor-natural);
 }
}

function alliance(parent,assets,match,unit,clock){
 const panel=match.data.topPanel;
 label(parent,panel.board.teams[unit.team],188.125,62.5,gold);
 icon(parent,assets,panel.icons[0].path,"faction-gold",188.125,80.5,28);
 const balance=match.factionGold[unit.team];
 value(parent,"faction-gold",226.125,86,balance,balance);
 for(const [index,text]of [[1,clock.minutes],[2,clock.seconds+"/0"]]){
  const y=80.5+index*28;
  icon(parent,assets,panel.icons[index].path,null,188.125,y,28);
  label(parent,text,226.125,y+5.5);
 }
 label(parent,clock.version,226.125,169);
}

function statuses(parent,assets,panel,buffs){
 const title=label(parent,panel.labels.status,0,193.25,null,110.25);
 title.dataset.unitField="status";
 Object.assign(title.style,{textAlign:"right",textShadow:"4px 4px #000e"});
 for(const [index,buff]of buffs.entries()){
  const node=icon(parent,assets,buff.icon,"status",130.25+30*index,186.75,30);
  Object.assign(node.dataset,{name:buff.name,description:buff.description,buff:buff.id});
  node.setAttribute("aria-label",buff.name);
 }
}

export class UnitPanel{
 constructor(root,assets,name,details,quickHero){
  Object.assign(this,{root,assets,name,details,quickHero});
  this.cover=place(root,"canvas",944,850,256,350);
  this.cover.className="dota-inventory-cover";
  this.cover.width=256;
  this.cover.height=350;
  this.cover.style.pointerEvents="none";
  this.cover.hidden=true;
  this.cover.setAttribute("aria-hidden","true");
  this.inventory=place(root,"div",1026.25,938.75,153.75,22.5);
  this.inventory.className="dota-inventory-heading";
  this.inventory.hidden=true;
 }

 quick(assets,panel,hero){
  if(!hero)return;
  if(this.quickIcon!==this.quickHero.firstElementChild){
   this.quickIcon=this.quickHero.firstElementChild;
   this.health=new Meter(this.quickHero,assets,panel.bars,"quick-hp",0,78.5,76,6.25);
   this.mana=new Meter(this.quickHero,assets,panel.bars,"quick-mana",0,87.25,76,6.25);
  }
  this.health.paint(hero.hp,hero.maxHp);
  this.mana.paint(hero.mana,hero.maxMana);
 }

 reset(){
  this.signature=null;
  this.details.replaceChildren();
  this.experience=null;
 }

 update(match,actor,object,unit,stats,showInventory){
  const panel=match.data.unitPanel,hero=match.hero(Math.max(0,actor));
  if(this.panel!==panel){
   this.panel=panel;
   this.reset();
   this.inventory.textContent=panel.labels.inventory;
   this.cover.getContext("2d").drawImage(this.assets.image(panel.inventoryCover),0,162,256,350,0,0,256,350);
  }
  this.quick(this.assets,panel,hero);
  this.inventory.hidden=!showInventory;
  this.cover.hidden=showInventory;
  const definition=unit?match.blueprint(unit):null;
  const isHero=unit?.kind==="hero";
  const name=(isHero?unit.properName??definition.properName:object?.displayName??object?.name)??"Circle of Power";
  const ally=(unit?.kind==="structure"||unit?.kind==="creep")&&unit.team===match.teamOf(actor);
  const clock=ally?TopPanel.view(match,actor):null;
  const buffs=visibleBuffs(match,unit,actor);
  const respawn=unit===hero&&hero?.hp===0?Math.max(0,Math.ceil((hero.respawn-match.frame)/20)):0;
  const signature=JSON.stringify([name,object?.id,unit?.id,unit?.level,unit?.invulnerable,stats?.STR,stats?.AGI,stats?.INT,stats?.min,stats?.max,stats?.armor100,unit?.skillState?.nativeAttributes,unit?.growthDamage,definition?.id,definition?.attackType,definition?.armorType,buffs.map(row=>row.id),clock?.minutes,clock?.seconds,ally?match.factionGold[unit.team]:null,respawn]);
  const changed=signature!==this.signature;
  if(changed){
   this.reset();
   this.signature=signature;
   this.name.textContent=name;
   if(object?.groundItem){
    const id=object.groundItem.itemId,item=match.data.itemCatalog[id]??powerupDefinition(match,id);
    const body=place(this.details,"div",8,32,360,194);
    body.className="dota-ground-description";
    body.textContent=item?.description?.replaceAll("|n","\n")??"";
   }else if(unit||object?.isTavern||object?.shop||object?.seller){
    if(isHero){
     this.experience=new Meter(this.details,this.assets,panel.bars,"experience",8.125,29,360,31.25);
     const text=respawn?"复活 "+respawn+" 秒":panel.labels.levelClass.replace("%u",unit.level).replace("%s",match.data.heroes[unit.key].name);
     label(this.details,text,0,37,null,376.25).style.textAlign="center";
     attributes(this.details,this.assets,panel,unit,definition,stats);
    }else if(ally)alliance(this.details,this.assets,match,unit,clock);
    defenses(this.details,this.assets,match,panel,unit,definition,stats);
    statuses(this.details,this.assets,panel,buffs);
   }
  }
  if(this.experience){
   const thresholds=match.data.rules.heroExperienceThresholds;
   const start=thresholds[unit.level-2]??0,end=thresholds[unit.level-1];
   if(end===undefined)this.experience.paint(1,1);
   else this.experience.paint(unit.xp-start,end-start);
  }
  return changed;
 }

 destroy(){
  this.reset();
  this.cover.remove();
  this.inventory.remove();
 }
}
