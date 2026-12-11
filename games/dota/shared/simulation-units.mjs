import {fixed}from "./navigation.mjs";

export const ticks=milliseconds=>Math.ceil(milliseconds/50);
export const worldPoint=(x,y)=>({x:Math.round(x*fixed),y:Math.round(y*fixed)});

export function baseUnit(id,kind,team,key,xy,hp,definition={}){
 return {id,kind,team,key,...worldPoint(...xy),hp:Math.round(hp*100),deathNotified:false,disjointGeneration:0,maxHp:Math.round(hp*100),mana:Math.round((definition.mana??0)*100),maxMana:Math.round((definition.maxMana??0)*100),radius:definition.collision??(kind==="structure"?96:24),route:[],cursor:0,order:null,target:0,nextAttack:0,windup:null,stunUntil:0,slowUntil:0,slowPercent:0,warcryUntil:0,warcryArmor:0,strengthUntil:0,strengthBonus:0,nextPath:0,waypoint:0,action:"stand",actionAt:0,facing:0};
}
