import {readFile}from "node:fs/promises";
import {createInterface}from "node:readline";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {decodeOperations}from "../shared/movement.mjs";

const assets=new URL("../../../.local/dota/assets/",import.meta.url);
const raw=await readFile(new URL("combat.json",assets)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("manifest.json",assets)));
const pathing=manifest.assets["dota-pathing.bin"];
const grid=new Uint8Array(await readFile(new URL(pathing.file,assets)));
const identity=ruleVersion+":"+pathing.sha256+":"+createHash("sha256").update(raw).digest("hex");
let state,epoch,offset;
for await(const row of createInterface({input:process.stdin})){
 const view=JSON.parse(row);
 if(view.state||!view.hosted||view.identity!==identity)throw Error("平台未使用匹配的中继协议");
 const bytes=Buffer.from(view.operations,"base64");
 if(epoch!==view.epoch||state.frame>view.frame){
  state=DotaMatch.open(grid,data,"duel",{...view.options,roomSeed:view.roomSeed});
  epoch=view.epoch;offset=0;
 }
 for(const op of decodeOperations(bytes.subarray(offset))){
  if(op.frame<=state.frame||op.frame>view.frame||op.sequence!==state.sequences[op.actor]+1)throw Error("中继操作顺序错误");
  state.advance(op.frame-1-state.frame);
  if(!state.apply(op)){
   state.sequences[op.actor]=op.sequence;
   state.emit("rejected",{actor:op.actor,type:op.type});
  }
 }
 state.advance(view.frame-state.frame);
 offset=bytes.length;
 if((view.checksum&&state.checksum()!==view.checksum)||state.sequences.some((n,i)=>n!==view.sequences[i]))throw Error("中继重演与主机分歧");
 if(process.argv.includes("--inspect")){
  const actor=view.actor,h=state.hero(actor),sequence=state.sequences[actor],frame=state.frame,phase=state.phase,started=state.started;
  const summoned=[...state.units.values()].filter(u=>u.kind==="summoned").map(({id,key,x,y,team,hp})=>({id,key,x,y,team,hp}));
  const areas=state.zones.filter(z=>z.source===h?.id).map(({x,y,first})=>({x,y,first}));
  const drops=state.drops.filter(item=>["I05G","I0GH"].includes(item.itemId)).map(item=>({id:item.id,itemId:item.itemId,charges:item.charges,x:item.x/256,y:item.y/256,acquiredAtMs:item.entry?.acquiredAtMs}));
  const hero={key:h?.key,x:h?.x,y:h?.y,skills:h?.skills,inventory:h?.inventory};
  const row={epoch,phase,frame,started,actor,sequence,hero:h?.key,team:h?.team,x:h?.x/256,y:h?.y/256,order:h?.order?.type??null,skills:h?.skills,points:h?.points,mana:h?.mana,maxMana:h?.maxMana,gold:h?.gold,cooldowns:h?.cooldowns,
   inventory:h?.inventory?.map(e=>e&&{id:e.id,charges:e.charges}),pending:state.pending.filter(o=>o.actor===actor).length,wards:summoned.filter(u=>u.key==="o004"&&u.hp>0&&u.team===h?.team).length};
  const projections={
   controller:row,tips:{...row,windows:h?.skillState?.cooldowns},
   inventory:{...row,inventory:h?.inventory,deadline:h?.itemCooldowns,windows:h?.skillState?.itemCooldowns,drops},
   wallet:{...row,id:h?.id,learnedAt:h?.skillState.shrapnelLearnedAt,charges:h?.charges,chargeAt:h?.chargeAt??0,cooldown:h?.cooldowns[0],zones:areas.map(z=>z.first),areas},
   match:{frame,phase,hero,summoned},faction:{frame,army:state.factionGold,kills:state.factionKills,hero:h?.gold,seed:state.bountyState,sequence},
   options:{options:state.options,phase,teams:state.playerTeams,heroes:state.players.filter(Boolean).map(u=>u.key),frame,started,waveAt:state.draft.opening.waveAt,modeAt:state.draft.opening.modeAt,epoch},
  };
  console.log(JSON.stringify(projections[view.query]));continue;
 }
 console.log(JSON.stringify({epoch,frame:state.frame,phase:state.phase,sequences:state.sequences,pending:state.pending.length,wave:state.wave,winner:state.winner,
  term:view.term,host:view.host,checksum:state.checksum(),operationBytes:offset,
  fallen:state.structures.filter(u=>u.hp===0).map(u=>[u.id,u.team,u.role]),
  heroes:state.players.filter(Boolean).map(u=>({key:u.key,id:u.id,actor:u.actor,team:u.team,hp:u.hp,mana:u.mana,x:u.x,y:u.y,stun:u.stunUntil,skills:u.skills,order:u.order?.type})),
  zones:state.zones.map(z=>({source:z.source,first:z.first}))}));
}
