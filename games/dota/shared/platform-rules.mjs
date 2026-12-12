import { DotaMatch,ruleVersion } from "./match.mjs";
import { computerOrder } from "./opponent.mjs";
import {setupModes}from "./setup-modes.mjs";
import {heroes}from "./combat-rules.mjs";
import {DotaMovement}from "./movement.mjs";
import {DotaVision}from "./vision.mjs";

let ruleData,grid,instance,proposalSnapshot;
export function initialize(data,pathing) {
  proposalSnapshot=undefined;
  DotaMovement.nativeRoute=globalThis.dotaFindRoute;
  DotaVision.nativeReveal=globalThis.dotaReveal;
  DotaVision.nativeRanges=globalThis.dotaVisionRanges;
  DotaVision.nativeInstall=globalThis.dotaVisionInstall;
  ruleData=JSON.parse(data);grid=new Uint8Array(pathing);
  instance=new DotaMatch(grid,ruleData,"duel");
  return ruleVersion;
}
export function run(kind,snapshot,argument,yieldRequested) {
  const args=JSON.parse(argument||"{}");
  const proposing=kind==="propose",reuse=proposing&&snapshot===proposalSnapshot;
  proposalSnapshot=undefined;
  if(kind==="start"){instance=DotaMatch.open(grid,ruleData,"duel",args);}
  else if(!reuse&&kind!=="enqueue")instance.restoreOwned(JSON.parse(snapshot));
  let op=null;
  if(kind==="input"||kind==="enqueue"){
    const state=kind==="enqueue"?Object.assign(JSON.parse(snapshot),{itemIds:instance.itemIds}):instance;
    op={type:args.command,actor:args.actor,sequence:args.sequence,frame:state.frame+2,arg:args.arg??0,target:args.target??0,x:args.x??0,y:args.y??0};if(args.unit!==undefined)op.unit=args.unit;if(args.queue!==undefined)op.queue=args.queue;
    if(!DotaMatch.prototype.apply.call(state,op))throw Error("操作序号或参数无效");
    if(kind==="enqueue")return JSON.stringify({operation:op,sequences:state.sequences,pending:state.pending});
  }
  if(kind==="advance"){
    if(!yieldRequested)instance.advance(args.count);
    else for(let i=0;i<args.count;i++){
      instance.advance();
      if(instance.phase==="ended"||i+1<args.count&&yieldRequested())break;
    }
  }
  if(kind==="bot"||proposing){
    if(proposing)proposalSnapshot=snapshot;
    if(instance.pending.some(op=>op.actor===args.actor))return JSON.stringify({operation:null});
    if(!instance.hero(args.actor)&&instance.phase==="picking"){
      if(args.automated?.some((value,actor)=>!value&&!instance.hero(actor)))return JSON.stringify({operation:null});
      const used=new Set([...instance.players.filter(Boolean).map(hero=>hero.key),...instance.pending.filter(input=>input.type==="pick").map(input=>heroes[input.arg])]),index=setupModes.choices(instance,args.actor).find(candidate=>!used.has(heroes[candidate]));
      if(index>=0)op={type:"pick",arg:index,actor:args.actor};
    }else{
      proposalSnapshot=undefined;
      op=computerOrder(instance,args.actor);
      if(proposing)proposalSnapshot=snapshot;
    }
  }
  if(kind==="propose")return JSON.stringify({operation:op??null});
  return JSON.stringify({state:instance.snapshotData(),playerTeams:instance.playerTeams,frame:instance.frame,phase:instance.phase,winner:instance.winner,round:instance.round,sequences:instance.sequences,checksum:instance.checksum(),operation:op,players:instance.players.map((p)=>p&&({key:p.key,actor:p.actor,team:p.team,level:p.level,kills:p.kills,deaths:p.deaths,lastHits:p.lastHits})),events:instance.events});
}
