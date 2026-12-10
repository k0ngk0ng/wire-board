import {ticks}from "./simulation-units.mjs";

export function applyStun(match,target,durationMs,buff="BPSE"){
 if(!target||target.hp<=0||target.invulnerable||durationMs<=0)return false;
 const casting=target.windup&&target.windup.type!=="attack"||["cast","groundCast","useItem"].includes(target.order?.type)||target.teleport;
 if(casting)match.clearOrder(target);
 target.windup=null;
 delete target.teleport;
 target.action="stand";
 target.actionAt=match.frame;
 target.stunUntil=Math.max(target.stunUntil,match.frame+ticks(durationMs));
 target.stunBuffUntil=Math.max(target.stunBuffUntil??0,match.frame+ticks(durationMs));
 target.stunBuff=buff;
 return true;
}
