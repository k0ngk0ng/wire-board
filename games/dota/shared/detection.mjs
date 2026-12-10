import {fixed}from "./navigation.mjs";

const within=(source,target,radius)=>{
 const dx=source.x-target.x,dy=source.y-target.y,limit=radius*fixed;
 return dx*dx+dy*dy<=limit*limit;
};

export function isInvisible(match,unit){
 if(!unit)return false;
 return Boolean(unit.invisible||unit.invisibleUntil>match.frame||(unit.skillState?.invisibility??[]).some(effect=>effect.enabled!==false&&(effect.until===undefined||effect.until>match.frame)));
}

export function detectedTo(match,team,target){
 if(target.team===team)return true;
 if((target.skillState?.trueSightReveals??[]).some(effect=>effect.team===team&&(effect.from??0)<=match.frame&&effect.until>match.frame))return true;
 for(const reveal of match.reveals){
  if(reveal.team!==team||reveal.until<=match.frame||(reveal.from??0)>match.frame||!reveal.trueSightRadius)continue;
  if(within(reveal,target,reveal.trueSightRadius))return true;
 }
 for(const source of match.units.values()){
  if(source.team!==team||source.hp<=0)continue;
  const radius=source.trueSightRadius??match.blueprint(source).trueSightRadius??0;
  if(radius>0&&within(source,target,radius))return true;
 }
 return false;
}

export function directSightTo(match,team,target){
 return Boolean(target.hp>0&&(target.skillState?.directSightReveals??[]).some(effect=>effect.team===team&&(effect.from??0)<=match.frame&&effect.until>match.frame));
}
