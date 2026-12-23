import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {HostedSession,mergeRoomViews,roomViewsSince} from "../web/hosted-session.mjs";
import {BroodWarMatch} from "../shared/match.mjs";
import {BrowserHost,predictHosted} from "../shared/hosting.mjs";
import {ruleVersion,tileSize} from "../shared/catalog.mjs";
import hostData from "../shared/host-data.json" with {type:"json"};

const out=new URL("../../../.local/starcraft/validation/session/",import.meta.url),map=JSON.parse(await readFile(new URL("../../assets/map.json",out))),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function copy(value){return structuredClone(value);}
class Relay{
 constructor(){this.time=0;this.last=0;this.clients=[];this.messages=[];this.deferred=new Set();this.deliveries=[];this.snapshots=0;this.data={identity:hostData.identity,protocol:hostData.protocol,epoch:"session-acceptance",host:0,term:1,control:0,frame:0,revision:0,serial:0,seed:1161,checksum:"",winner:null,options:{map:"heartbreak-ridge",races:["terran","zerg"]},sequences:[0,0],automated:[false,false],initialAutomated:[false,false],controls:[],inputs:[],queue:[]};}
 async open(actor){const session=new HostedSession({map,actor,now:()=>this.time,visible:()=>true,snapshot:async()=>{this.snapshots++;return {...copy(this.data),actor};},send:async message=>this.send(actor,message)});this.clients.push(session);await session.load();session.transport(true);return session;}
 send(actor,message){this.messages.push({actor,...copy(message)});let inputs=[];
  if(message.type==="order")this.data.queue.push({actor,sequence:message.sequence,command:copy(message.command),at:this.data.frame});
  else if(message.type==="hostFrame"){assert.equal(actor,this.data.host);assert.equal(message.base,this.data.frame);inputs=message.inputs??[];this.data.inputs.push(...copy(inputs));this.data.queue=this.data.queue.filter(request=>!inputs.some(input=>input.actor===request.actor&&input.sequence===request.sequence));Object.assign(this.data,{frame:message.frame,revision:message.revision,sequences:message.sequences,checksum:message.checksum});this.last=this.time;if(message.winner!==undefined){this.data.winner=message.winner;this.data.winners=copy(message.winners);this.data.votes=[actor===0,actor===1];}}
  else if(message.type==="hostClaim"){assert(this.time-this.last>=2500);assert.equal(message.frame,this.data.frame);this.data.host=actor;this.data.term++;this.last=this.time;}
  else if(message.type==="hostResult")this.data.votes[actor]=true;
  this.data.serial++;const view={...copy(this.data),inputs:copy(inputs)};for(const client of this.clients)if(!client.offline){if(this.deferred.has(client))this.deliveries.push({client,view:copy(view)});else client.receive(view);}
 }
 tick(time){this.time=time;for(const session of this.clients)if(!session.offline)session.tick(time);}
 control(values){this.data.automated=values;this.data.control++;this.data.controls.push({frame:this.data.frame,automated:values});this.data.serial++;for(const client of this.clients)client.receive({...copy(this.data),inputs:[]});}
}
async function settle(){for(let index=0;index<5;index++)await new Promise(resolve=>setTimeout(resolve,0));}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
function workload(run){
 const value={advancedFrames:0,advanceCalls:0,forks:0,checksums:0},prototype=BroodWarMatch.prototype,advance=prototype.advance,fork=prototype.fork,checksum=prototype.checksum;
 prototype.advance=function(...args){const before=this.frame;value.advanceCalls++;const result=advance.apply(this,args);value.advancedFrames+=this.frame-before;return result;};prototype.fork=function(...args){value.forks++;return fork.apply(this,args);};prototype.checksum=function(...args){value.checksums++;return checksum.apply(this,args);};
 try{run();}finally{prototype.advance=advance;prototype.fork=fork;prototype.checksum=checksum;}return value;
}
await scenario("host-clock-and-peer-confirmed-replay",async row=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);for(let time=0;time<=840;time+=14)relay.tick(time);await settle();assert(host.confirmed.frame>0);assert.equal(host.confirmed.checksum(),peer.confirmed.checksum());assert(relay.messages.some(message=>message.type==="hostFrame"));assert(!relay.messages.some(message=>message.actor===1&&message.type==="hostFrame"));row.confirmed=host.confirmed.frame;host.dispose();peer.dispose();
});
await scenario("guest-predicts-before-transport-ack-and-never-backdates-new-input",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.tick(0);peer.tick(210);const shown=peer.display().frame,worker=peer.confirmed.owned(1,"drone")[0],before=peer.confirmed.checksum();assert(peer.order({type:"gather",units:[worker.id],target:peer.confirmed.nearestMineral(worker).id}));assert(peer.display().frame>=shown);assert(peer.pending[0].frame>=shown);assert.equal(peer.display().get(worker.id).order.type,"gather");assert.equal(peer.confirmed.checksum(),before);relay.tick(252);await settle();assert.equal(host.confirmed.checksum(),peer.confirmed.checksum());assert.equal(peer.pending.length,0);host.dispose();peer.dispose();
});
await scenario("automatic-eligible-host-handoff-and-original-host-return",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);for(let time=0;time<=420;time+=42)relay.tick(time);host.offline=true;host.transport(false);relay.tick(3500);await settle();relay.tick(3600);await settle();assert.equal(relay.data.host,1);assert.equal(peer.term,2);assert(peer.owner);host.offline=false;host.transport(true);await settle();assert(!host.owner);assert.equal(host.confirmed.checksum(),peer.confirmed.checksum());host.dispose();peer.dispose();
});
await scenario("control-change-recovery-preserves-world-and-manual-return",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.tick(0);relay.tick(84);relay.control([true,false]);await settle();relay.tick(168);await settle();assert(host.confirmed.players[0].automated);assert.equal(peer.confirmed.checksum(),host.confirmed.checksum());relay.control([false,false]);await settle();relay.tick(252);await settle();assert(!host.confirmed.players[0].automated);host.dispose();peer.dispose();
});
await scenario("same-frame-terminal-input-produces-independent-result-vote",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.tick(0);assert(host.order({type:"surrender"}));relay.tick(84);await settle();relay.tick(98);await settle();assert.equal(peer.confirmed.winner,1);assert.deepEqual(relay.data.votes,[true,true]);host.dispose();peer.dispose();
});
await scenario("independent-result-vote-does-not-wait-for-render-loop",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);assert(host.order({type:"surrender"}));relay.time=84;host.tick(84);await settle();assert.equal(peer.confirmed.winner,1);assert.deepEqual(relay.data.votes,[true,true]);host.dispose();peer.dispose();
});
await scenario("result-vote-includes-independently-replayed-winner-list",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);assert(host.order({type:"surrender"}));relay.time=84;host.tick(84);await settle();const vote=relay.messages.find(message=>message.type==="hostResult"&&message.actor===1);assert.deepEqual(vote.winners,[1]);host.dispose();peer.dispose();
});
await scenario("mismatched-winner-list-never-produces-an-independent-vote",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);peer.offline=true;assert(host.order({type:"surrender"}));relay.time=84;host.tick(84);await settle();peer.offline=false;const before=relay.messages.filter(message=>message.type==="hostResult"&&message.actor===1).length;relay.data.winners=[0];peer.receive({...copy(relay.data),inputs:copy(relay.data.inputs)});await settle();assert.equal(relay.messages.filter(message=>message.type==="hostResult"&&message.actor===1).length,before);host.dispose();peer.dispose();
});
await scenario("bounded-guest-pending-queue-and-spectator-control",async()=>{
 const relay=new Relay(),peer=await relay.open(1),watcher=await relay.open(-1),unit=peer.confirmed.owned(1,"drone")[0];for(let index=0;index<8;index++)assert(peer.order({type:"stop",units:[unit.id]}));assert(!peer.order({type:"stop",units:[unit.id]}));assert(!watcher.order({type:"stop",units:[unit.id]}));assert(peer.display().frame<=peer.confirmed.frame+12);peer.dispose();watcher.dispose();
});
await scenario("merged-react-views-preserve-all-intermediate-operations",()=>{
 const a={epoch:"same",term:1,control:0,serial:1,revision:1,frame:1,inputs:[{actor:0,sequence:1}]},b={...a,serial:2,revision:2,frame:2,inputs:[{actor:1,sequence:1}]},c=mergeRoomViews(a,b);assert.deepEqual(roomViewsSince(c,0).map(view=>view.serial),[1,2]);assert.equal(mergeRoomViews(c,a).serial,2);const switched=mergeRoomViews(c,{...b,term:2,serial:3});assert.equal(roomViewsSince(switched,0).length,1);
});
await scenario("disposed-session-does-not-send-or-advance-old-match",async()=>{
 const relay=new Relay(),host=await relay.open(0);relay.tick(0);host.dispose();const frame=host.confirmed.frame,count=relay.messages.length;relay.tick(10000);assert.equal(host.confirmed.frame,frame);assert.equal(relay.messages.length,count);assert(!host.order({type:"surrender"}));
});
await scenario("spectator-repaints-confirmed-frames-without-opening-input",async()=>{
 const relay=new Relay(),host=await relay.open(0),watcher=await relay.open(-1);watcher.transport(false);for(let time=0;time<=840;time+=14)relay.tick(time);await settle();assert(host.confirmed.frame>0);assert.equal(watcher.tick(840).frame,host.confirmed.frame);assert.equal(watcher.display().checksum(),host.confirmed.checksum());assert.equal(relay.messages.filter(message=>message.actor===-1).length,0);assert(!watcher.order({type:"surrender"}));host.dispose();watcher.dispose();
});
await scenario("owner-confirmations-adopt-issued-worlds-without-repeating-simulation",async row=>{
 const relay=new Relay(),host=await relay.open(0);relay.deferred.add(host);const issued=workload(()=>{for(const time of [84,168,252])relay.tick(time);});assert.equal(host.owner.game.frame,6);assert.equal(host.confirmed.frame,0);const confirmed=workload(()=>host.receive(relay.deliveries[0].view));assert.equal(host.confirmed.frame,2);assert.equal(host.confirmed.checksum(),relay.deliveries[0].view.checksum);const merged=workload(()=>host.receive(relay.deliveries[2].view));assert.equal(host.confirmed.frame,6);assert.equal(host.confirmed.checksum(),relay.data.checksum);assert.equal(confirmed.advancedFrames,0);assert.equal(merged.advancedFrames,0);assert.equal(confirmed.forks+merged.forks,0);assert.equal(issued.advancedFrames,6);row.work={issued,confirmed,merged};host.dispose();
});
await scenario("owner-keeps-live-world-identity-and-planning-caches-between-packets",async()=>{
 const relay=new Relay(),host=await relay.open(0),world=host.owner.game;for(const time of [84,168,252]){relay.tick(time);assert.equal(host.owner.game,world);}assert.equal(world.frame,6);host.dispose();
});
await scenario("acknowledged-world-remains-immutable-while-owner-advances",async row=>{
 const relay=new Relay(),host=await relay.open(0);relay.deferred.add(host);relay.tick(84);host.receive(relay.deliveries[0].view);const before=host.confirmed.checkpoint(),checksum=host.confirmed.checksum();relay.tick(168);assert.equal(host.owner.game.frame,4);assert.equal(host.confirmed.frame,2);assert.equal(host.confirmed.checksum(),checksum);assert.deepEqual(host.confirmed.checkpoint(),before);row.confirmedFrame=2;row.liveFrame=4;host.dispose();
});
await scenario("owner-at-authority-boundary-renders-without-a-prediction-copy",async row=>{
 const relay=new Relay(),host=await relay.open(0);let shown;const measured=workload(()=>{shown=host.display();});assert.equal(shown,host.owner.game);assert.equal(measured.forks,0);assert.equal(measured.advancedFrames,0);row.work=measured;host.dispose();
});
await scenario("guest-prediction-advances-incrementally-between-authority-updates",async row=>{
 const relay=new Relay(),peer=await relay.open(1),checksum=peer.confirmed.checksum();let projected;const measured=workload(()=>{for(const time of [42,84,126]){relay.time=time;const next=peer.tick(time);if(projected)assert.equal(next,projected);projected=next;}});assert.equal(projected.frame,3);assert.equal(measured.advancedFrames,3);assert.equal(measured.forks,1);assert.equal(measured.checksums,0);assert.equal(peer.confirmed.checksum(),checksum);assert.deepEqual(projected.checkpoint(),predictHosted(peer.confirmed,[],3,[]).checkpoint());row.work=measured;peer.dispose();
});
await scenario("new-local-input-extends-existing-prediction-without-replaying-history",async row=>{
 const relay=new Relay(),peer=await relay.open(1);relay.time=84;peer.tick(84);const worker=peer.confirmed.owned(1,"drone")[0],before=peer.confirmed.checksum(),request={type:"gather",units:[worker.id],target:peer.confirmed.nearestMineral(worker).id},measured=workload(()=>assert(peer.order(request)));assert.equal(peer.display().frame,3);assert.equal(peer.pending[0].frame,2);assert.equal(measured.advancedFrames,1);assert.equal(measured.forks,1);assert.equal(peer.confirmed.checksum(),before);assert.deepEqual(peer.display().checkpoint(),predictHosted(peer.confirmed,peer.pending,3,[]).checkpoint());assert.equal(peer.display().tape.filter(command=>command.actor===1&&command.type==="gather").length,1);row.work=measured;peer.dispose();
});
await scenario("unchanged-prediction-does-not-fork-advance-or-hash",async row=>{
 const relay=new Relay(),peer=await relay.open(1);relay.time=126;peer.tick(126);const before=peer.display(),measured=workload(()=>{for(let index=0;index<60;index++)assert.equal(peer.display(),before);});assert.deepEqual(measured,{advancedFrames:0,advanceCalls:0,forks:0,checksums:0});row.work=measured;peer.dispose();
});
await scenario("authority-correction-rebases-prediction-and-keeps-new-input-after-shown-frame",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.time=210;peer.tick(210);const before=peer.display(),worker=peer.confirmed.owned(1,"drone")[0];assert(peer.order({type:"stop",units:[worker.id]}));const shown=peer.display().frame;relay.time=252;host.tick(252);await settle();const corrected=peer.display();assert.notEqual(corrected,before);assert(corrected.frame>=shown);assert.deepEqual(corrected.checkpoint(),predictHosted(peer.confirmed,peer.pending,corrected.frame-peer.confirmed.frame,peer.view.controls).checkpoint());host.dispose();peer.dispose();
});
await scenario("disconnect-discards-unconfirmed-world-and-freezes-acknowledged-frame",async row=>{
 const relay=new Relay(),host=await relay.open(0);relay.tick(84);const frame=host.confirmed.frame,checksum=host.confirmed.checksum();relay.deferred.add(host);relay.tick(168);assert(host.owner.game.frame>frame);host.transport(false);const measured=workload(()=>{relay.time=420;assert.equal(host.tick(420).frame,frame);assert.equal(host.display().checksum(),checksum);});assert.equal(measured.advancedFrames,0);assert.equal(measured.forks,0);assert.equal(host.confirmed.frame,frame);row.confirmedFrame=frame;row.work=measured;host.dispose();
});
await scenario("coalesced-owner-ack-consumes-rejection-once-and-retains-next-sequence",async row=>{
 const relay=new Relay(),host=await relay.open(0),rejected=[];host.onRejected=command=>rejected.push(command);const enemy=host.confirmed.owned(1,"drone")[0],own=host.confirmed.owned(0,"scv")[0];relay.send(0,{type:"order",sequence:1,command:{type:"stop",units:[enemy.id]}});relay.send(0,{type:"order",sequence:2,command:{type:"stop",units:[own.id]}});relay.deferred.add(host);relay.tick(84);relay.tick(168);const latest=relay.deliveries.at(-1).view;host.receive(latest);host.receive(latest);assert.equal(rejected.length,1);assert.deepEqual(host.confirmed.relaySequences,[2,0]);assert.equal(host.confirmed.sequences[0],1);assert.equal(host.confirmed.checksum(),relay.data.checksum);row.requests=2;row.ruleCommands=1;row.rejected=1;host.dispose();
});
await scenario("owner-rejects-tampered-issued-ack-before-adopting-state",async row=>{
 const variants=[view=>({...view,checksum:"bad"}),view=>({...view,revision:view.revision+1}),view=>({...view,sequences:[1,0]})];row.recoveries=[];for(const change of variants){const relay=new Relay(),host=await relay.open(0);relay.deferred.add(host);relay.tick(84);const before=relay.snapshots;host.receive(change(relay.deliveries[0].view));await settle();assert.equal(relay.snapshots,before+1);assert.equal(host.confirmed.frame,relay.data.frame);assert.equal(host.confirmed.checksum(),relay.data.checksum);row.recoveries.push(relay.snapshots-before);host.dispose();}
});
await scenario("unconfirmed-owner-packets-and-guest-prediction-remain-bounded",async row=>{
 const relay=new Relay(),host=await relay.open(0);relay.deferred.add(host);for(let time=84;time<=4200;time+=84)relay.tick(time);assert.equal(host.sent.size,16);assert(host.owner.game.frame<=host.confirmed.frame+120);assert(host.display().frame<=host.owner.game.frame+12);const measured=workload(()=>{relay.time=8400;host.tick(8400);host.display();});assert.equal(host.sent.size,16);assert.equal(measured.advancedFrames,0);assert.equal(measured.forks,0);row.packets=host.sent.size;row.lead=host.owner.game.frame-host.confirmed.frame;host.dispose();
});
await scenario("guest-confirmation-reuses-matching-predicted-history-without-replaying",async row=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.deferred.add(peer);relay.time=252;const projected=peer.tick(252);assert.equal(projected.frame,6);host.tick(84);const view=relay.deliveries[0].view,measured=workload(()=>{peer.receive(view);assert.equal(peer.display(),projected);});assert.equal(peer.confirmed.frame,2);assert.equal(peer.confirmed.checksum(),view.checksum);assert.equal(measured.advancedFrames,0);assert.equal(measured.forks,0);assert.equal(measured.checksums,1);assert(peer.forecast.history.size<=13);row.work=measured;host.dispose();peer.dispose();
});
await scenario("prediction-history-cannot-hide-a-rejected-transport-revision",async()=>{
 const relay=new Relay(),host=await relay.open(0),peer=await relay.open(1);relay.time=252;peer.tick(252);const worker=host.confirmed.owned(1,"drone")[0];relay.send(0,{type:"order",sequence:1,command:{type:"stop",units:[worker.id]}});host.tick(84);assert.equal(peer.confirmed.frame,2);assert.equal(peer.confirmed.relaySequences[0],1);assert.equal(peer.revision,1);assert.equal(peer.confirmed.checksum(),relay.data.checksum);assert.deepEqual(peer.display().checkpoint(),predictHosted(peer.confirmed,peer.pending,peer.display().frame-peer.confirmed.frame,peer.view.controls).checkpoint());host.dispose();peer.dispose();
});
await scenario("delayed-confirmations-preserve-render-clock-phase-and-prediction-bound",async row=>{
 const relay=new Relay(),peer=await relay.open(1),authority=new BrowserHost(peer.confirmed.fork(),relay.data),updates=new Set(),recovered=new Set(),pending=[];relay.deferred.add(peer);let next=84,index=0;
 for(let time=0;time<=7000;time+=16){relay.time=time;while(time>=next){relay.send(0,authority.step(2));pending.push({at:next+(time<4200?750:25),view:relay.deliveries.at(-1).view});next+=84;}pending.splice(index,pending.length-index,...pending.slice(index).sort((a,b)=>a.at-b.at));while(index<pending.length&&pending[index].at<=time)peer.receive(pending[index++].view);const shown=peer.tick(time);assert(shown.frame<=peer.confirmed.frame+12);if(time>=2800&&time<=3900)updates.add(shown.frame);if(time>=5600&&time<=6700)recovered.add(shown.frame);}
 assert(updates.size>=20,"Delayed confirmations reduced visible logic updates to "+updates.size);assert(recovered.size>=20,"Latency recovery reduced visible logic updates to "+recovered.size);assert(peer.forecast.history.size<=13);row.recoveryDistinctFrames=recovered.size;row.distinctFrames=updates.size;row.cachedFrames=peer.forecast.history.size;peer.dispose();
});
await scenario("slow-owner-paints-one-ahead-without-recomputing-forecast-frames",async row=>{
 row.samples=[];for(const lead of [3,4,8,12]){const relay=new Relay(),host=await relay.open(0),reference=new BrowserHost(host.owner.game.fork(),relay.data);relay.time=lead*42;let before;const measured=workload(()=>{before=host.display();assert.equal(before.frame,1,"Owner without new input predicted beyond its next display frame");host.tick(relay.time);});const packets=relay.messages.filter(message=>message.type==="hostFrame");assert(packets.length);for(const {actor,...packet}of packets){assert.equal(packet.frame-packet.base,2);assert.deepEqual(packet,reference.step(2));}assert.deepEqual(host.owner.game.checkpoint(),reference.game.checkpoint());assert.equal(host.confirmed.checksum(),host.owner.game.checksum());assert.equal(measured.advancedFrames,host.display().frame,"Owner repeated frames that had already been computed");assert(host.display().frame<=host.owner.game.frame+1);row.samples.push({lead,executed:measured.advancedFrames,shown:host.display().frame,confirmed:host.confirmed.frame});host.dispose();}
});
await scenario("local-owner-input-retains-immediate-prediction-beyond-the-idle-horizon",async()=>{
 for(const lead of [3,12]){const relay=new Relay(),host=await relay.open(0);relay.time=lead*42;host.display();const unit=host.confirmed.owned(0,"scv")[0],before={x:unit.x,y:unit.y};assert(host.order({type:"gather",units:[unit.id],target:host.confirmed.nearestMineral(unit).id}));const request=host.pending[0],shown=host.display(),worker=shown.get(unit.id);assert(shown.frame>=request.frame+1);assert(shown.frame<=host.owner.game.frame+12);assert.equal(worker.order.type,"gather");assert(worker.x!==before.x||worker.y!==before.y);host.tick(relay.time);await settle();assert.equal(host.pending.length,0);assert.equal(host.confirmed.checksum(),relay.data.checksum);assert(host.display().frame>=shown.frame,"Acknowledging owner input moved the displayed clock backwards");host.dispose();}
});
await scenario("guest-keeps-full-twelve-frame-prediction-under-the-owner-only-limit",async()=>{
 const relay=new Relay(),peer=await relay.open(1);relay.time=12*42;const shown=peer.display();assert.equal(shown.frame,12);assert.equal(peer.confirmed.frame,0);peer.dispose();
});
report.passed=report.errors.length===0;await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
