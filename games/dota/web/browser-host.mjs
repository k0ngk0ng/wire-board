import {DotaMatch}from "../shared/match.mjs";
import {encodeOperation,decodeOperations}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {setupModes}from "../shared/setup-modes.mjs";

export function unpackOrders(body){
 if(!body)return [];
 return decodeOperations(Uint8Array.from(atob(body),c=>c.charCodeAt(0)));
}

function packOrders(ops){
 return btoa(ops.map(op=>String.fromCharCode(...new Uint8Array(encodeOperation(op)))).join(""));
}

export function claimDelay(actor,latency,hidden){
 return 2600+Math.min(600,Math.max(0,Math.round(latency??150))*2)+actor*5+(hidden?1500:0);
}

function submit(game,op){
 if(op.frame!==game.frame+1||game.sequences[op.actor]+1!==op.sequence)throw Error("主机操作顺序不连续");
 if(!game.apply(op)){
  game.sequences[op.actor]=op.sequence;
  game.emit("rejected",{actor:op.actor,type:op.type});
 }
}

export function replayFrames(game,orders,frame){
 for(const op of orders){
  if(op.frame>frame||op.frame<=game.frame)throw Error("操作不在确认帧范围内");
  if(game.frame+1<op.frame)game.advance(op.frame-game.frame-1);
  submit(game,op);
 }
 if(game.frame<frame)game.advance(frame-game.frame);
}

export async function restoreHosted(grid,data,view,cache){
 const game=DotaMatch.open(grid,data,"duel",{...view.options,roomSeed:view.roomSeed});
 const orders=unpackOrders(view.operations);
 if(cache&&cache.frame<=view.frame&&cache.revision<=orders.length&&cache.epoch===view.epoch){
  try{
   game.restoreOwned(cache.state);
   if(game.frame!==cache.frame||game.checksum()!==cache.checksum)throw Error("检查点已过期");
  }catch{return restoreHosted(grid,data,view);}
 }
 let index=game.frame&&cache?cache.revision:0;
 while(game.frame<view.frame){
  const end=Math.min(view.frame,game.frame+120),first=index;
  while(index<orders.length&&orders[index].frame<=end)index++;
  replayFrames(game,orders.slice(first,index),end);
  if(game.frame<view.frame)await new Promise(resolve=>setTimeout(resolve,0));
 }
 if(index!==orders.length||view.checksum&&game.checksum()!==view.checksum){
  if(cache)return restoreHosted(grid,data,view);
  throw Error("主机重演校验失败");
 }
 game.events=[];
 return game;
}

function botOrder(game,actor,automated){
 if(game.hero(actor))return computerOrder(game,actor);
 if(game.phase!=="picking"||automated.some((value,i)=>!value&&!game.hero(i)))return null;
 const used=new Set(game.pending.filter(p=>p.type==="pick").map(p=>heroes[p.arg]));
 const index=setupModes.choices(game,actor).find(candidate=>!used.has(heroes[candidate]));
 return index===undefined?null:{type:"pick",arg:index};
}

export class BrowserHost{
 constructor(game,view){
  this.game=game;
  this.term=view.term;
  this.epoch=view.epoch;
  this.base=game.frame;
  this.automated=view.automated;
  this.queue=[];
  this.pending=[];
  this.received=game.sequences.slice();
 }
 order(op){
  if(this.received[op.actor]+1!==op.sequence||this.queue.length>=96)return false;
  this.received[op.actor]=op.sequence;
  this.queue.push(op);return true;
 }
 step(minFrames=1){
  const game=this.game;
  if(game.phase==="ended")return null;
  const submitOne=(op,actor)=>{
   const command={...op,arg:op.arg??0,actor,frame:game.frame+1,sequence:game.sequences[actor]+1};
   submit(game,command);
   this.pending.push(command);
   this.received[actor]=command.sequence;
  };
  for(const op of this.queue)submitOne(op,op.actor);
  this.queue=[];
  if(game.frame%5===0&&this.automated.some(Boolean)){
   this.planning??=new DotaMatch(game.grid,game.data,"duel");
   this.planning.restoreOwned(game.checkpoint());
   for(const [actor,automatic]of this.automated.entries()){
    if(!automatic||game.pending.some(op=>op.actor===actor))continue;
    const order=botOrder(this.planning,actor,this.automated);
    if(!order||order.type==="restart")continue;
    submitOne(order,actor);
    this.planning.pending.push(this.pending.at(-1));
   }
  }
  const cursor=game.eventId;
  game.advance();
  if(game.phase!=="ended"&&game.frame-this.base<minFrames&&game.frame%10!==0&&this.pending.length<300)return null;
  if(game.phase!=="ended"&&!this.pending.length&&game.frame%10!==0&&!game.events.some(e=>e.n>cursor&&(e.kind==="cast"||e.kind==="impact"||e.kind==="respawn")))return null;
  const packet={type:"hostFrame",epoch:this.epoch,term:this.term,base:this.base,frame:game.frame,phase:game.phase,checksum:game.checksum()};
  if(this.pending.length)packet.operations=packOrders(this.pending);
  if(game.phase==="ended")packet.winner=game.winner;
  this.base=game.frame;this.pending=[];
  return packet;
 }
}
