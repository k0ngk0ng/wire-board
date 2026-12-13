import { DotaMatch,ruleVersion } from "./match.mjs";
import { computerOrder } from "./opponent.mjs";
import {setupModes}from "./setup-modes.mjs";
import {heroes}from "./combat-rules.mjs";
import {DotaMovement}from "./movement.mjs";
import {DotaVision}from "./vision.mjs";
import {withPlatformBodies}from "./platform-bodies.mjs";

let ruleData,grid,authority,authoritySnapshot,proposal,proposalSnapshot,proposalQueue;
export function initialize(data,pathing) {
  proposalSnapshot=authoritySnapshot=proposal=proposalQueue=undefined;
  DotaMatch.prototype.nativeStateHash=globalThis.dotaHashState;
  DotaMovement.nativeRoute=globalThis.dotaFindWaypoints??globalThis.dotaFindRoute;
  DotaMovement.nativeWalkable=globalThis.dotaWalkable;
  DotaVision.nativeReveal=globalThis.dotaReveal;
  DotaVision.nativeRanges=globalThis.dotaVisionRanges;
  DotaVision.nativeInstall=globalThis.dotaVisionInstall;
  ruleData=JSON.parse(data);grid=new Uint8Array(pathing);
  authority=withPlatformBodies(new DotaMatch(grid,ruleData,"duel"));
  return ruleVersion;
}
export function run(kind,snapshot,argument,yieldRequested) {
  const args=JSON.parse(argument||"{}");
  const proposing=kind==="propose",queueCast=kind==="enqueueCast";
  if(proposing){
    proposal??=withPlatformBodies(new DotaMatch(grid,ruleData,"duel"));
    if(snapshot!==proposalSnapshot||!snapshot){
      proposalSnapshot=undefined;
      proposal.restoreOwned(JSON.parse(snapshot));
      proposalQueue={pending:proposal.pending,sequences:proposal.sequences};
    }
    proposal.pending=args.pending??proposalQueue.pending;
    proposal.sequences=args.sequences??proposalQueue.sequences;
  }else if(kind!=="enqueue"){
    const reuse=Boolean(snapshot)&&snapshot===authoritySnapshot&&(kind==="advance"||kind==="input"||queueCast);
    authoritySnapshot=undefined;
    if(kind==="start")authority=withPlatformBodies(DotaMatch.open(grid,ruleData,"duel",args));
    else if(reuse)authority.events=[];
    else authority.restoreOwned(JSON.parse(snapshot));
  }
  const instance=proposing?proposal:authority;
  if((kind==="advance"||kind==="input")&&args.pending){
    instance.pending=args.pending;
    instance.sequences=args.sequences;
  }
  let op=null;
  if(kind==="input"||kind==="enqueue"||queueCast){
    let state=instance;
    if(kind==="enqueue")state=Object.assign(JSON.parse(snapshot),{itemIds:instance.itemIds});
    if(queueCast)state=Object.assign(Object.create(instance),{
      sequences:args.sequences??instance.sequences.slice(),
      pending:args.pending??instance.pending.slice()
    });
    op={type:args.command,actor:args.actor,sequence:args.sequence,frame:state.frame+2,arg:args.arg??0,target:args.target??0,x:args.x??0,y:args.y??0};if(args.unit!==undefined)op.unit=args.unit;if(args.queue!==undefined)op.queue=args.queue;
    if(!DotaMatch.prototype.apply.call(state,op))throw Error("操作序号或参数无效");
    if(queueCast)authoritySnapshot=snapshot;
    if(kind==="enqueue"||queueCast)return JSON.stringify({operation:op,sequences:state.sequences,pending:state.pending});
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
  const state=JSON.stringify(instance.snapshotData());
  const metadata=JSON.stringify({playerTeams:instance.playerTeams,frame:instance.frame,phase:instance.phase,winner:instance.winner,round:instance.round,sequences:instance.sequences,checksum:instance.checksum(),operation:op,players:instance.players.map((p)=>p&&({key:p.key,actor:p.actor,team:p.team,level:p.level,kills:p.kills,deaths:p.deaths,lastHits:p.lastHits})),events:instance.events});
  if(kind==="advance"||kind==="start"||kind==="input"||kind==="restore")authoritySnapshot=state;
  return '{"state":'+state+','+metadata.slice(1);
}
