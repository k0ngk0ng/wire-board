import {DotaMatch} from "../shared/match.mjs";
import {decodeOperation,encodeOperation} from "../shared/movement.mjs";
import {fixed} from "../shared/navigation.mjs";
import {OperationStream} from "../web/synchronization.mjs";

let stream;
const settled=[];
const install=OperationStream.prototype.installCheckpoint;
OperationStream.prototype.installCheckpoint=function(...args){stream=this;return install.apply(this,args);};
const damage=DotaMatch.prototype.damage;
DotaMatch.prototype.damage=function(source,target,raw,type,options){
 const watching=this===stream?.state&&source?.key==="sniper"&&target?.key==="bristleback"&&options?.origin==="weapon";
 const before=watching?target.hp:0;
 const amount=damage.call(this,source,target,raw,type,options);
 if(watching)settled.push({frame:this.frame,hpBefore:before,hpAfter:target.hp,raw,amount,facing:target.facing,dx:source.x-target.x,dy:source.y-target.y});
 return amount;
};
function inspect(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),state=hero.skillState.bristleback;
 const buttons=[...document.querySelectorAll("[data-command^=cast-]")].map(button=>{
  const title=button.dataset.tooltipTitle,label=button.getAttribute("aria-label");
  if(button.hasAttribute("title")||!label||title?.split("\n")[0]!==label)throw Error("Invalid command tooltip on "+button.dataset.command);
  return {key:button.dataset.command,disabled:button.disabled,title};
 });
 return {frame:match.frame,skills:hero.skills,source:hero.id,target:enemy.id,hp:hero.hp,mana:hero.mana,cooldowns:hero.cooldowns,warCount:state?.warCount??0,warTimes:[...(state?.warTimers??[])],damageBonus:hero.skillState.attackBonuses?.find(item=>item.ability==="G21")?.damageHundredths??0,goo:enemy.skillState.bristlebackGoo??null,buffs:enemy.skillState.buffs??[],events:match.events.slice(-32),buttons,checksum:match.checksum()};
}
function enemyOrder(type,fields={}){
 const match=stream.state,op=encodeOperation({actor:1,type,...fields,sequence:match.sequences[1]+1,frame:match.frame+1});
 if(!match.apply(decodeOperation(op)))throw Error("Enemy refused original "+type+" order");
 window.registeredEffects.step(1);return op.byteLength;
}
function ordinary(direction,hits){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 match.clearOrder(hero);
 const angle=hero.facing/1000+({front:0,side:Math.PI/2,rear:Math.PI}[direction]);
 for(const radius of [260,220,180,140,100,80]){
  const x=hero.x+Math.round(Math.cos(angle)*radius*fixed),y=hero.y+Math.round(Math.sin(angle)*radius*fixed);
  if(!match.nav.walkableFor(enemy,x/fixed,y/fixed,match.blueprint(enemy)))continue;
  match.transport(enemy,x,y);
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  if(match.visibleTo(enemy.team,hero))break;
 }
 if(!match.visibleTo(enemy.team,hero))throw Error("No clear firing line for "+direction);
 hero.hp=Math.floor(hero.maxHp/2);hero.idleAggro=false;enemy.nextAttack=match.frame;
 const start=settled.length,priorEvent=match.eventId,warTimes=[...hero.skillState.bristleback.warTimers],cooldown=hero.cooldowns[1];
 const bytes=enemyOrder("attack",{target:hero.id});
 for(let index=0;index<250&&settled.length-start<hits;index++)window.registeredEffects.step(1);
 if(settled.length-start!==hits)throw Error("Missing actual Sniper missile impact "+JSON.stringify({direction,settled:settled.slice(start),visible:match.visibleTo(enemy.team,hero),positions:[[hero.x,hero.y],[enemy.x,enemy.y]],orders:[hero.order,enemy.order],last:match.events.slice(-5)}));
 const impacts=settled.slice(start),after=inspect();
 const auto=match.events.filter(event=>event.n>priorEvent&&event.kind==="bristlebackAutoQuill");
 enemyOrder("stop");enemy.idleAggro=false;
 return {direction,bytes,impacts,warTimes,cooldown,auto,after};
}
window.bristlebackBrowser={inspect,ordinary};
await import("./registered_hero_effects_scene.mjs");
