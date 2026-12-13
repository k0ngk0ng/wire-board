import {audienceAllows}from "./audience.mjs";

export class MissFeedback{
 constructor(root,world,definition){this.root=root;this.world=world;this.definition=definition;this.tags=[];}

 event(event,match){
  if(!audienceAllows(event,this.world.battle.localActor??this.world.battle.actor,this.world.battle.actor,this.world.battle.observer))return;
  if(event.kind==="interfaceError"){
   for(const tag of this.tags)if(tag.interfaceError)tag.element.remove();this.tags=this.tags.filter(tag=>!tag.interfaceError);
   const previous=this.root.querySelector(".dota-feedback");if(previous)previous.textContent="";
   const element=document.createElement("span");element.className="dota-feedback";element.textContent=event.text;element.style.color="rgb("+event.color.slice(1).join(",")+")";this.root.append(element);
   this.tags.push({element,data:event,frame:event.frame,round:match.round,interfaceError:true});return;
  }
  const unit=match.units?.get(event.textTarget??event.target??event.source),native=event.floatingText;
  if(native?.visibility==="deny-enabled-or-observer"&&!(this.world.battle.showDeny??match.data.combatFeedback?.deny.defaultEnabled??true)&&!(this.world.battle.observer&&match.data.combatFeedback?.deny.observerOverride))return;
  if(native?.visibility==="source-visible-to-local-or-observer"&&!this.world.battle.observer&&(!unit||!match.visibleTo(this.world.battle.actor,unit)))return;
  if((event.x===undefined||event.y===undefined)&&!unit)return;
  const data=native?{lifetimeMs:native.lifetimeMs,fadeStartMs:native.fadeMs,color:[native.colorRgba[3],...native.colorRgba.slice(0,3)],heightOffset:native.height,heightThousandths:native.fontSizeMillionths/1000,velocityThousandths:native.velocityMillionths.map(value=>value/1000)}:event.kind==="skillText"?{...event,color:[Math.floor(255*(100-Math.min(100,event.colorPercent[3]))/100),...event.colorPercent.slice(0,3).map(value=>Math.floor(255*Math.max(0,Math.min(100,value))/100))],heightOffset:0}:this.definition;
  const element=document.createElement("span"),color=data.color;
  element.className="dota-miss-text";element.textContent=event.text??data.label;
  element.style.color="rgb("+color.slice(1).join(",")+")";
  this.root.append(element);
  const x=event.x??unit.x/256,y=event.y??unit.y/256;
  const gold=event.kind==="bountyGold";
  let raise=0;
  if(gold)for(const existing of this.tags){
   if(!existing.gold||existing.frame!==event.frame||existing.round!==match.round||existing.x!==x||existing.y!==y)continue;
   raise=Math.max(raise,existing.raise+existing.data.heightThousandths+3);
  }
  this.tags.push({element,data,frame:event.frame,round:match.round,x,y,gold,raise});
  if(this.tags.length>64)this.tags.shift().element.remove();
 }

 update(match){
  const height=this.world.canvas.clientHeight;
  this.tags=this.tags.filter(tag=>{
   const data=tag.data;
   const age=Math.max(0,(match.frame-tag.frame)*50);
   if(tag.round!==match.round||age>=data.lifetimeMs){tag.element.remove();return false;}
   if(tag.interfaceError){tag.element.style.opacity="1";return true;}
   const position=this.world.project(tag,data.heightOffset),seconds=age/1000;
   const x=position[0]+data.velocityThousandths[0]*this.world.canvas.clientWidth*seconds/1000;
   const y=position[1]-(data.velocityThousandths[1]*seconds+tag.raise)*height/1000;
   tag.element.hidden=x<0||y<0||x>this.world.canvas.clientWidth||y>height*.72;
   tag.element.style.left=x+"px";tag.element.style.top=y+"px";
   tag.element.style.fontSize=data.heightThousandths*height/1000+"px";
   tag.element.style.opacity=String(data.color[0]/255*(age<=data.fadeStartMs?1:(data.lifetimeMs-age)/(data.lifetimeMs-data.fadeStartMs)));
   return true;
  });
 }

 clear(){for(const tag of this.tags)tag.element.remove();this.tags=[];}
 inspect(){return this.tags.map(tag=>({text:tag.element.textContent,color:getComputedStyle(tag.element).color,opacityThousandths:Math.round(Number(tag.element.style.opacity)*1000),hidden:tag.element.hidden}));}
}
