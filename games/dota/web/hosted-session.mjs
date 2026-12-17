import {DotaMatch}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {BrowserHost,claimDelay,replayFrames,restoreHosted,unpackOrders}from "./browser-host.mjs";

const cacheKey="dota-confirmed-replay";
const maxPackets=24;
function sameSeats(a,b){
 return Array.isArray(a)&&a.length===b.length&&a.every((value,i)=>value===b[i]);
}

function cached(identity){
 try{
  const saved=JSON.parse(sessionStorage.getItem(cacheKey));
  if(saved?.identity===identity)return saved;
 }catch{}
}

function save(game,view){
 try{
  sessionStorage.setItem(cacheKey,JSON.stringify({epoch:view.epoch,identity:view.identity,frame:game.frame,revision:view.revision,checksum:view.checksum,state:game.snapshotData()}));
 }catch{}
}

export class HostedSession{
 constructor(stream){
  this.stream=stream;
  this.sent=new Map();
 }
 async restore(data){
  const s=this.stream;
  if(data.identity!==s.identity)throw Error("对局数据版本不同，请刷新页面");
  s.recovering=true;
  const game=await restoreHosted(s.grid,s.data,data,cached(data.identity));
  if(s.hosted!==this)return;
  s.installCheckpoint({actor:data.actor,state:game.snapshotData(),mode:"duel",tickMs:50,identity:data.identity});
  s.epoch=data.epoch;
  s.revision=data.revision;
  s.automated=data.automated;
  this.host=data.host;this.term=data.term;this.serial=-1;
  this.owner=s.actor===this.host?new BrowserHost(s.state,data):null;
  this.next=0;this.last=performance.now();this.claimAt=0;this.voteAt=0;
  this.view=data;
  this.checked=data.frame;
  this.nextSave=data.frame+200;
  this.accept(data);
  this.drain();
 }
 drain(){
  const s=this.stream;
  const queued=s.queue;s.queue=[];s.retrySync=false;
  for(const view of queued)if(view.epoch===s.epoch)s.receiveView(view);
 }
 transport(connected){
  if(this.connected===connected)return;
  this.connected=connected;
  this.next=0;
  if(!connected){
   this.interrupted=!!this.owner;
   return;
  }
  this.last=performance.now();
  if(this.interrupted){
   this.interrupted=false;
   this.resync("reconnect",true);
  }
 }
 resync(reason,resumable=false){
  const s=this.stream;
  if(s.recovering)return;
  if(resumable&&this.owner&&!this.connected){
   this.interrupted=true;
   return;
  }
  this.resumable=resumable&&!!this.owner;
  s.recover(reason);
 }
 matches(view){
  const issued=view.frame===this.checked?this.view:this.sent.get(view.frame);
  return !!issued&&issued.checksum===view.checksum&&issued.revision===view.revision&&sameSeats(view.sequences,issued.sequences);
 }
 resume(data){
  const s=this.stream;
  if(!this.resumable)return false;
  if(!this.connected){
   this.interrupted=true;
   s.recovering=false;
   return true;
  }
  if(data.identity!==s.identity||data.epoch!==s.epoch||data.host!==this.host||data.term!==this.term||data.actor!==s.actor||data.serial<this.serial||!sameSeats(data.automated,s.automated)||!this.matches(data))return false;
  for(const [frame,issued]of this.sent)if(frame>data.frame&&issued.retried)return false;
  this.resumable=false;
  s.recovering=false;
  this.last=performance.now();
  this.next=0;
  this.accept(data);
  this.drain();
  if(!s.recovering){
   for(const issued of this.sent.values()){
    issued.retried=true;
    s.platform.send("operation",issued.packet);
   }
  }
  return true;
 }
 accept(view){
  const s=this.stream;
  if(view.epoch!==s.epoch){this.resync("epoch-change");return;}
  if(view.term<this.term)return;
  if(view.term!==this.term||view.host!==this.host){this.resync("host-change");return;}
  if(view.serial<=this.serial||view.frame<s.anchor.frame)return;
  const now=performance.now();
  if(view.frame>s.anchor.frame)this.last=now;
  const n=view.revision-s.revision;
  if(this.owner){
   if(!this.matches(view)){this.resync("host-confirmation-mismatch");return;}
   if(view.frame>this.checked){
    for(const [frame,issued]of this.sent){
     if(frame>view.frame)break;
     this.record(unpackOrders(issued.packet.operations));
     if(issued.cache){
      try{sessionStorage.setItem(cacheKey,issued.cache);}catch{}
     }
     this.sent.delete(frame);
    }
   }
   this.owner.automated=view.automated;
   for(const op of unpackOrders(view.queue))this.owner.order(op);
  }else if(view.frame>s.state.frame){
   if(view.frame>s.state.frame+120){this.resync("frame-gap");return;}
   const ops=n?unpackOrders(view.operations).slice(-n):[];
   if(ops.length!==n||view.recover&&n){this.resync("revision-gap");return;}
   replayFrames(s.state,ops,view.frame);
   if(!sameSeats(view.sequences,s.state.sequences)||s.state.checksum()!==view.checksum){s.recover("hash-mismatch",view.frame);return;}
   this.record(ops);
   this.projection=null;
   if(s.state.frame>=this.nextSave){
    save(s.state,{...view,identity:s.identity});this.nextSave=s.state.frame+200;
   }
  }else if(n!==0){
   this.resync("revision-gap");return;
  }
  s.automated=view.automated;
  if(view.frame!==s.anchor.frame)s.anchor={frame:view.frame,time:now};
  s.revision=view.revision;
  this.serial=view.serial;this.checked=view.frame;this.view=view;
  s.unconfirmed=s.unconfirmed.filter(op=>op.sequence>view.sequences[op.actor]);
  if(s.actor>=0){
   s.sequence=Math.max(s.sequence,view.sequences[s.actor]);
   if(!this.owner)for(const op of unpackOrders(view.queue)){
    if(op.actor===s.actor&&op.sequence>s.sequence){
     s.unconfirmed.push(op);s.sequence=op.sequence;
    }
   }
  }
 }
 record(ops){
  const {messages}=this.stream;
  for(const op of ops)messages.push({type:op.type,bytes:encodeOperation(op).byteLength});
  if(messages.length>100)messages.splice(0,messages.length-100);
 }
 order(type,fields,makeAction){
  const s=this.stream;
  if(s.actor<0||!this.connected||s.recovering||s.state.phase==="ended"||s.unconfirmed.length>=(this.owner?96:8)||type==="restart")return false;
  const op=decodeOperation(encodeOperation({...fields,type,actor:s.actor,sequence:s.sequence+1,frame:s.state.frame+1}));
  if(this.owner){
   if(!this.owner.order(op))return false;
  }else{
   s.platform.send("operation",{...makeAction(s.epoch,op),term:this.term});
   this.projection=null;
  }
  s.sequence=op.sequence;s.unconfirmed.push(op);
  return true;
 }
 transmit(packet){
  const s=this.stream;
  const sequences=s.state.sequences.slice(),revision=sequences.reduce((a,b)=>a+b,0);
  const entry={packet,checksum:packet.checksum,revision,sequences};
  if(packet.frame>=this.nextSave){
   try{
    entry.cache=JSON.stringify({epoch:s.epoch,identity:s.identity,frame:packet.frame,revision,checksum:packet.checksum,state:s.state.snapshotData()});
   }catch{}
   this.nextSave=packet.frame+200;
  }
  if(!this.sent.size)this.last=performance.now();
  this.sent.set(packet.frame,entry);
  s.platform.send("operation",packet);
 }
 tick(time){
  const s=this.stream;
  if(!s.state||s.recovering)return;
  if(!this.connected){
   this.next=0;this.last=time;
   s.onChange(s.state,s.state);return;
  }
  if(this.owner){
   if(!this.next)this.next=time+50;
   if(time-this.last>3200&&this.sent.size){this.resync("confirmation-timeout",true);return;}
   if(time-this.next>1500)this.next=time+50;
   for(let i=0;i<8&&time>=this.next&&s.state.phase!=="ended";i++){
    if(this.sent.size>=maxPackets||s.state.frame>=this.checked+120)break;
    const batch=this.sent.size>=6||s.automated.every((bot,i)=>bot||i===s.actor);
    const packet=this.owner.step(batch?4:1);
    if(packet)this.transmit(packet);
    this.next+=50;
   }
   s.onChange(s.state,s.state);return;
  }
  if(s.actor>=0&&s.state.frame===this.view.frame){
   const message={epoch:s.epoch,term:this.term,frame:this.view.frame,checksum:this.view.checksum};
   if(this.view.winner>=0){
    if(!this.view.votes?.[s.actor]&&s.state.phase==="ended"&&s.state.winner===this.view.winner&&time>=this.voteAt){
     s.platform.send("operation",{...message,type:"hostResult",winner:s.state.winner});
     this.voteAt=time+2000;
    }
   }else if(time-this.last>=claimDelay(s.actor,this.latency,document.hidden)&&time>=this.claimAt){
    s.platform.send("operation",{...message,type:"hostClaim"});
    this.claimAt=time+2000;
   }
  }
  const lead=Math.max(s.unconfirmed.length?1:0,Math.min(12,Math.floor((time-s.anchor.time)/50)));
  if(!this.projection){
   this.projection=this.display??=new DotaMatch(s.grid,s.data,"duel");
   this.projection.restoreOwned(s.state.checkpoint());
   this.projection.events=s.state.events.slice();
   for(const op of s.unconfirmed)this.projection.apply({...op,frame:s.state.frame+1});
  }
  while(this.projection.frame<s.state.frame+lead&&this.projection.phase!=="ended")this.projection.advance();
  s.onChange(this.projection,s.state);
 }
}
