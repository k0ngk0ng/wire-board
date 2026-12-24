import {BrowserHost,HostedPrediction,restoreHosted,replayInputs,validateOrder} from "../shared/hosting.mjs";
import {tickMillis} from "../shared/catalog.mjs";

function nativeView(view){if(!view)return view;const {scViews,...value}=view;return value;}
export function mergeRoomViews(previous,incoming){
 if(!incoming||typeof incoming!=="object")return incoming;
 if(previous?.epoch===incoming.epoch&&previous.term===incoming.term&&previous.control===incoming.control&&previous.serial>=incoming.serial)return previous;
 const next=nativeView(incoming),same=previous?.epoch===next.epoch&&previous.term===next.term&&previous.control===next.control,history=same?previous.scViews??[nativeView(previous)]:[];
 return {...next,scViews:[...history,next].slice(-64)};
}
export function roomViewsSince(view,serial){return (view?.scViews??(view?[nativeView(view)]:[])).filter(value=>value.serial>serial);}
function key(view){return view.frame+":"+view.revision;}
function same(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((value,index)=>value===b[index]);}

export class HostedSession{
 constructor(options){
  Object.assign(this,options);this.now=options.now??(()=>Math.floor(performance.now()));this.visible=options.visible??(()=>!document.hidden);this.pending=[];this.sent=new Map();this.states=new WeakMap();this.backlog=[];this.connected=false;this.closed=false;this.recovering=false;this.serial=-1;this.sequence=0;this.lastShown=0;this.dirty=true;this.lastHostAt=this.now();this.nextAt=0;this.voteAt=0;this.claimAt=0;this.failed=false;
 }
 async load(){await this.recover();if(!this.confirmed)throw Error(this.error??"无法恢复房间");return this.display();}
 async recover(){
  if(this.closed||this.recovering)return;
  const previous=this.confirmed;
  this.recovering=true;this.onStatus?.("正在同步对局");
  try{
   const view=await this.snapshot();if(this.closed)return;
   if(view.actor!==undefined&&view.actor!==this.actor)throw Error("房间席位已经改变");
   const cache=this.confirmed&&this.view?.epoch===view.epoch?{identity:this.view.identity,epoch:this.view.epoch,frame:this.confirmed.frame,revision:this.revision,checksum:this.confirmed.checksum(),sequences:this.confirmed.relaySequences,state:this.confirmed.checkpoint()}:undefined,game=await restoreHosted(this.map,view,cache);if(this.closed)return;
   this.confirmed=game;this.view=view;this.term=view.term;this.control=view.control;this.serial=view.serial;this.revision=view.revision;this.lastShown=game.frame;this.origin=this.now()-game.frame*tickMillis;this.lastHostAt=this.now();this.nextAt=this.now()+2*tickMillis;
   this.pending=this.pending.filter(request=>request.sequence>view.sequences[this.actor]&&this.actor>=0&&view.winner===null);this.sequence=this.actor>=0?Math.max(view.sequences[this.actor],...this.pending.map(request=>request.sequence)):0;
   for(const request of view.queue??[])if(request.actor===this.actor&&!this.pending.some(pending=>pending.sequence===request.sequence)){this.pending.push({...request,frame:game.frame});this.sequence=Math.max(this.sequence,request.sequence);}
   this.owner=this.actor===view.host?new BrowserHost(game.fork(),view):null;this.sent.clear();this.states=new WeakMap();this.projection=null;this.forecast=null;this.dirty=true;this.failed=false;this.error="";this.onStatus?.("");
   if(previous&&!this.closed)this.onRecovered?.(game);
   if(this.connected)for(const request of this.pending){if(this.owner){if(request.sequence>this.owner.received[request.actor])this.owner.order(request);}else if(!(view.queue??[]).some(input=>input.actor===request.actor&&input.sequence===request.sequence))this.emit(this.message({type:"order",sequence:request.sequence,command:request.command}));}
  }catch(error){if(!this.closed){this.error=error instanceof Error?error.message:String(error);this.onStatus?.(this.error);this.onError?.(this.error);}}
  finally{
   this.recovering=false;const buffered=this.backlog;this.backlog=[];for(const view of buffered)if(!this.closed)this.receive(view);this.voteResult();
  }
 }
 message(fields){return {epoch:this.view.epoch,identity:this.view.identity,term:this.term,control:this.control,...fields};}
 emit(message){
  if(this.closed||!this.connected)return;
  try{void Promise.resolve(this.send(message)).catch(()=>{if(this.closed||message.epoch!==this.view?.epoch||message.term!==this.term||message.control!==this.control)return;this.failed=true;void this.recover();});}
  catch{this.failed=true;void this.recover();}
 }
 transport(connected){
  if(this.closed||connected===this.connected)return;
  this.connected=connected;this.nextAt=0;
  if(!connected){this.disconnectedAt=this.now();this.lastShown=this.confirmed?.frame??0;this.projection=null;this.dirty=true;return;}
  if(this.wasLive&&(this.failed||this.now()-(this.disconnectedAt??this.now())>1000)){void this.recover();return;}
  if(!this.wasLive&&this.confirmed)this.origin=this.now()-this.confirmed.frame*tickMillis;
  this.wasLive=true;this.nextAt=this.now()+2*tickMillis;this.voteResult();
 }
 receive(view){
  if(this.closed||!view)return;
  if(this.recovering||!this.confirmed){this.backlog.push(nativeView(view));if(this.backlog.length>64)this.backlog.splice(0,this.backlog.length-64);return;}
  if(view.epoch!==this.view.epoch||view.term!==this.term||view.control!==this.control){void this.recover();return;}
  if(view.serial<=this.serial||view.frame<this.confirmed.frame)return;
  try{
   const changed=view.frame!==this.confirmed.frame||view.revision!==this.revision;
   let inputs=[],validated=false;
   if(changed){
    if(this.owner){
     const issued=this.sent.get(key(view)),state=issued&&this.states.get(issued);if(!issued||!state||issued.checksum!==view.checksum||issued.revision!==view.revision||!same(issued.sequences,view.sequences))throw Error("主机确认不符");
     for(const [id,packet]of this.sent){inputs.push(...packet.inputs??[]);this.sent.delete(id);if(id===key(view))break;}this.confirmed=state;
    }else{
     const count=view.revision-this.revision;inputs=(view.inputs??[]).slice(-count||view.inputs?.length||0);if(count===0)inputs=[];
     if(count<0||inputs.length!==count||view.recover||view.frame>this.confirmed.frame+120)throw Error("确认操作缺口");const predicted=this.forecast?.accept(view);if(predicted){this.confirmed=predicted;this.sourceFrame=view.frame;this.sourceRevision=view.revision;validated=true;}else{this.forecast=null;replayInputs(this.confirmed,inputs,view.frame,this.view.controls);}
    }
    if(!this.owner&&!validated&&(this.confirmed.checksum()!==view.checksum||!same(this.confirmed.relaySequences,view.sequences)))throw Error("对局重演不一致");this.lastHostAt=this.now();this.dirty=true;
   }
   for(const input of inputs)if(input.actor===this.actor&&!input.accepted)this.onRejected?.(input.command,this.confirmed);
   this.pending=this.pending.filter(request=>request.sequence>view.sequences[this.actor]&&view.winner===null);this.sequence=this.actor>=0?Math.max(this.sequence,view.sequences[this.actor]):0;
   if(this.owner)for(const request of view.queue??[])if(request.sequence>this.owner.received[request.actor]&&!this.owner.order(request))throw Error("待处理请求不连续");
   this.revision=view.revision;this.serial=view.serial;this.view={...this.view,...nativeView(view),controls:this.view.controls};this.voteResult();
  }catch{void this.recover();}
 }
 voteResult(){
  if(this.closed||!this.connected||this.recovering||!this.confirmed||this.actor<0||this.view.winner===null||this.confirmed.winner!==this.view.winner||!same(this.confirmed.winners,this.view.winners)||this.view.votes?.[this.actor]||this.now()<this.voteAt)return;
  this.voteAt=this.now()+1000;this.emit(this.message({type:"hostResult",frame:this.confirmed.frame,checksum:this.confirmed.checksum(),winner:this.confirmed.winner,winners:this.confirmed.winners.slice()}));
 }
 order(command){
  if(this.closed||!this.connected||this.recovering||!this.confirmed||this.actor<0||this.view.automated[this.actor]||this.confirmed.winner!==null||this.pending.length>=8||!validateOrder(command,this.map))return false;
  const shown=this.display(),candidate=shown.fork();if(!candidate.command({...command,actor:this.actor,sequence:candidate.sequences[this.actor]+1}))return false;
  const request={actor:this.actor,sequence:this.sequence+1,frame:Math.max(shown.frame,this.lastShown),command:structuredClone(command)};
  if(this.owner&&!this.owner.order(request))return false;
  this.pending.push(request);this.sequence=request.sequence;this.dirty=true;
  if(!this.owner)this.emit(this.message({type:"order",sequence:request.sequence,command:request.command}));
  this.display(request.frame+1);return true;
 }
 display(minimum=0){
  if(!this.confirmed)return null;
  const source=this.connected?this.owner?.game??this.confirmed:this.confirmed,now=this.now(),elapsed=now-this.origin,clock=Math.floor(elapsed/tickMillis),pending=this.connected?this.pending.filter(request=>request.sequence>(source.relaySequences?.[request.actor]??0)):[],revision=this.owner?this.owner.revision:this.revision;
  const horizon=this.owner&&!pending.length?Math.min(12,Math.max(1,this.lastShown-source.frame,minimum-source.frame)):12,target=this.connected?Math.min(source.frame+horizon,Math.max(source.frame,this.lastShown,minimum,clock)):source.frame;if(this.connected&&clock>target)this.origin=now-target*tickMillis;else if(this.connected&&clock<source.frame)this.origin=now-source.frame*tickMillis-elapsed%tickMillis;
  if(target===source.frame&&!pending.length){this.projection=source;this.forecast=null;}
  else{if(!this.forecast||this.forecast.source!==source||this.sourceFrame!==source.frame||this.sourceRevision!==revision)this.forecast=new HostedPrediction(source,{history:!this.owner,revision});this.projection=this.forecast.display(pending,target-source.frame,this.view.controls);}
  this.sourceFrame=source.frame;this.sourceRevision=revision;this.dirty=false;
  this.lastShown=Math.max(this.lastShown,this.projection.frame);this.onChange?.(this.projection,this.confirmed);return this.projection;
 }
 tick(value){
  if(this.closed||!this.confirmed)return this.projection;const now=Math.floor(value);
  if(!this.connected)return this.display();if(this.recovering)return this.projection??this.confirmed;
  if(this.owner&&this.visible()){
   if(!this.nextAt)this.nextAt=now+2*tickMillis;if(now-this.nextAt>1000)this.nextAt=now+2*tickMillis;
   for(let step=0;step<4&&now>=this.nextAt&&this.owner.game.winner===null;step++){
    if(this.sent.size>=16||this.owner.game.frame>=this.confirmed.frame+120)break;
    const packet=this.owner.step(2,this.forecast),state=this.owner.game.fork();state.relaySequences=packet.sequences.slice();this.sent.set(key(packet),packet);this.states.set(packet,state);this.nextAt+=2*tickMillis;this.dirty=true;this.emit(packet);
   }
  }else if(this.actor>=0&&this.visible()&&this.view.winner===null&&now-this.lastHostAt>=2600+this.actor*20&&now>=this.claimAt){this.claimAt=now+2000;this.emit(this.message({type:"hostClaim",frame:this.confirmed.frame,checksum:this.confirmed.checksum()}));}
  this.voteResult();
  return this.display();
 }
 inspect(){return {actor:this.actor,connected:this.connected,recovering:this.recovering,visible:this.visible(),host:this.view?.host,term:this.term,control:this.control,frame:this.projection?.frame,confirmedFrame:this.confirmed?.frame,confirmedWinner:this.confirmed?.winner,reportedWinner:this.view?.winner,voteConfirmed:this.view?.votes?.[this.actor]??false,pending:this.pending.length,unconfirmedPackets:this.sent.size,checksum:this.confirmed?.checksum(),error:this.error??""};}
 dispose(){this.closed=true;this.connected=false;this.pending=[];this.sent.clear();this.states=new WeakMap();this.forecast=null;this.projection=null;this.backlog=[];}
}
