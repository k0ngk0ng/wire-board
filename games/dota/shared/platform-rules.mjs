import { DotaMatch,ruleVersion } from "./match.mjs";
import { computerOrder } from "./opponent.mjs";

let ruleData,grid,instance;
export function initialize(data,pathing) {
  ruleData=JSON.parse(data);grid=new Uint8Array(pathing);
  instance=new DotaMatch(grid,ruleData,"duel");
  return ruleVersion;
}
export function run(kind,snapshot,argument) {
  const args=JSON.parse(argument||"{}");
  if(kind==="start"){instance=new DotaMatch(grid,ruleData,"duel");}
  else instance.restore(JSON.parse(snapshot));
  let op=null;
  if(kind==="input"){
    op={type:args.command,actor:args.actor,sequence:args.sequence,frame:instance.frame+2,arg:args.arg??0,target:args.target??0,x:args.x??0,y:args.y??0};if(args.unit!==undefined)op.unit=args.unit;
    if(!instance.apply(op))throw Error("操作序号或参数无效");
  }
  if(kind==="advance")instance.advance(args.count);
  if(kind==="bot"){
    if(instance.pending.some(op=>op.actor===args.actor))return JSON.stringify({operation:null});
    if(!instance.hero(args.actor)&&instance.phase==="picking"){
      const other=instance.hero(1-args.actor);
      if(!other&&args.automated?.some(value=>!value))return JSON.stringify({operation:null});
      op={type:"pick",arg:other?other.key==="sven"?1:0:args.actor%2,actor:args.actor};
    }else op=computerOrder(instance,args.actor);
  }
  return JSON.stringify({state:instance.checkpoint(),frame:instance.frame,phase:instance.phase,winner:instance.winner,round:instance.round,sequences:instance.sequences,checksum:instance.checksum(),operation:op,players:instance.players.map((p)=>p&&({key:p.key,level:p.level,kills:p.kills,deaths:p.deaths,lastHits:p.lastHits})),events:instance.events});
}
