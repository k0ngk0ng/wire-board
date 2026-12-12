import { DotaMatch,ruleVersion } from "./match.mjs";
import { computerOrder } from "./opponent.mjs";
import {setupModes}from "./setup-modes.mjs";
import {heroes}from "./combat-rules.mjs";

let ruleData,grid,instance;
export function initialize(data,pathing) {
  ruleData=JSON.parse(data);grid=new Uint8Array(pathing);
  instance=new DotaMatch(grid,ruleData,"duel");
  return ruleVersion;
}
export function run(kind,snapshot,argument) {
  const args=JSON.parse(argument||"{}");
  if(kind==="start"){instance=new DotaMatch(grid,ruleData,"duel",args);}
  else instance.restore(JSON.parse(snapshot));
  let op=null;
  if(kind==="input"){
    op={type:args.command,actor:args.actor,sequence:args.sequence,frame:instance.frame+2,arg:args.arg??0,target:args.target??0,x:args.x??0,y:args.y??0};if(args.unit!==undefined)op.unit=args.unit;if(args.queue!==undefined)op.queue=args.queue;
    if(!instance.apply(op))throw Error("操作序号或参数无效");
  }
  if(kind==="advance")instance.advance(args.count);
  if(kind==="bot"){
    if(instance.pending.some(op=>op.actor===args.actor))return JSON.stringify({operation:null});
    if(!instance.hero(args.actor)&&instance.phase==="picking"){
      if(args.automated?.some((value,actor)=>!value&&!instance.hero(actor)))return JSON.stringify({operation:null});
      const used=new Set([...instance.players.filter(Boolean).map(hero=>hero.key),...instance.pending.filter(input=>input.type==="pick").map(input=>heroes[input.arg])]),index=setupModes.choices(instance,args.actor).find(candidate=>!used.has(heroes[candidate]));
      if(index>=0)op={type:"pick",arg:index,actor:args.actor};
    }else op=computerOrder(instance,args.actor);
  }
  return JSON.stringify({state:instance.checkpoint(),playerTeams:instance.playerTeams,frame:instance.frame,phase:instance.phase,winner:instance.winner,round:instance.round,sequences:instance.sequences,checksum:instance.checksum(),operation:op,players:instance.players.map((p)=>p&&({key:p.key,actor:p.actor,team:p.team,level:p.level,kills:p.kills,deaths:p.deaths,lastHits:p.lastHits})),events:instance.events});
}
