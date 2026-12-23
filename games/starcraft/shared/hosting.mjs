import {BroodWarMatch} from "./match.mjs";
import {catalog,tileSize} from "./catalog.mjs";
import {researchCatalog} from "./research.mjs";
import {spellCatalog} from "./spells.mjs";
import data from "./host-data.json" with {type:"json"};
import maps from "./maps.json" with {type:"json"};

export const protocolVersion="broodwar-browser-host-2";
const commands=new Set(["surrender","move","attack-move","attack","gather","stop","hold","repair","resume","lift","land","rally","patrol","follow","recharge","merge","cast","cloak","burrow","nydus-exit","nydus-enter","nuclear-strike","load","unload","return-cargo","research","siege","train","addon","morph","build","cancel"]),fields=new Set(["type","units","kind","target","x","y","queue","enabled","passenger"]),pointCommands=new Set(["move","attack-move","build","land","patrol","nydus-exit","nuclear-strike"]),targetCommands=new Set(["attack","gather","repair","resume","follow","load","nydus-enter"]),kindCommands=new Set(["train","addon","morph","build","research","cast","merge"]);
function integer(value,low,high){return Number.isSafeInteger(value)&&value>=low&&value<=high;}
export function validateOrder(order,map={width:128,height:96}){
 if(!order||typeof order!=="object"||Array.isArray(order)||Object.keys(order).some(key=>!fields.has(key))||!commands.has(order.type))return false;
 if(order.type==="surrender")return Object.keys(order).length===1;
 if(!Array.isArray(order.units)||!integer(order.units.length,1,12)||new Set(order.units).size!==order.units.length||order.units.some(id=>!integer(id,1,4294967295)))return false;
 if(order.x!==undefined||order.y!==undefined){if(!integer(order.x,0,map.width*tileSize-1)||!integer(order.y,0,map.height*tileSize-1))return false;}else if(pointCommands.has(order.type))return false;
 for(const field of ["target","passenger"])if(order[field]!==undefined&&!integer(order[field],1,4294967295))return false;
 if(targetCommands.has(order.type)&&order.target===undefined)return false;
 if(["rally","recharge"].includes(order.type)&&order.target===undefined&&order.x===undefined)return false;
 if(order.queue!==undefined&&typeof order.queue!=="boolean"||order.enabled!==undefined&&(typeof order.enabled!=="boolean"||!["cloak","burrow"].includes(order.type)))return false;
 if(kindCommands.has(order.type))return typeof order.kind==="string"&&Boolean(order.type==="research"?researchCatalog[order.kind]:order.type==="cast"?spellCatalog[order.kind]:catalog[order.kind]);
 return order.kind===undefined;
}
function controlAt(game,controls,frame){
 for(const control of controls)if(control.frame===frame)for(const {actor}of game.players)if(game.players[actor].automated!==control.automated[actor]){
  if(!game.command({actor,sequence:game.sequences[actor]+1,type:"automation",enabled:control.automated[actor]}))throw Error("托管切换无法重演");
 }
}
function applyReceipt(game,input){
 if(game.winner!==null||!integer(input.actor,0,game.players.length-1)||input.frame!==game.frame||!validateOrder(input.command,game.map)||typeof input.accepted!=="boolean"||input.sequence!==game.relaySequences[input.actor]+1)throw Error("确认操作不连续");
 const accepted=game.command({...input.command,actor:input.actor,sequence:game.sequences[input.actor]+1});
 if(accepted!==input.accepted)throw Error("确认操作与本地规则不符");game.relaySequences[input.actor]=input.sequence;
}
export function replayInputs(game,inputs,frame,controls=[]){
 if(!integer(frame,game.frame,4294967295)||!Array.isArray(inputs))throw Error("无效的确认帧");
 game.relaySequences??=game.players.map(()=>0);let index=0;
 while(game.frame<frame&&game.winner===null){
  controlAt(game,controls,game.frame);
  while(index<inputs.length&&inputs[index].frame===game.frame)applyReceipt(game,inputs[index++]);
  if(game.winner===null)game.advance(1,true);
 }
 if(game.frame!==frame)throw Error("确认帧越过对局结束");
 if(index<inputs.length){controlAt(game,controls,game.frame);while(index<inputs.length&&inputs[index].frame===game.frame)applyReceipt(game,inputs[index++]);if(game.winner===null)throw Error("未推进的操作不是结算边界");}
 if(index!==inputs.length)throw Error("确认操作帧越界");
 return game;
}
function validView(map,view){
 const entry=Object.hasOwn(maps,view.options?.map)?maps[view.options.map]:null,count=view.options?.races?.length;
 if(view.identity!==data.identity||view.protocol!==protocolVersion||!entry||map.sourceHash!==entry.sourceHash||view.mapHash!==undefined&&view.mapHash!==entry.sourceHash||map.width!==entry.width||map.height!==entry.height||!Array.isArray(view.options.races)||!integer(count,2,entry.slots)||view.options.races.some(race=>!["terran","zerg","protoss"].includes(race))||!integer(view.seed,0,4294967295)||!integer(view.frame,0,4294967295)||!Array.isArray(view.inputs)||view.revision!==view.inputs.length||!Array.isArray(view.initialAutomated)||view.initialAutomated.length!==count||view.initialAutomated.some(value=>typeof value!=="boolean")||!Array.isArray(view.sequences)||view.sequences.length!==count||view.sequences.some(value=>!integer(value,0,4294967295))||!Array.isArray(view.controls))throw Error("房间规则、地图或恢复记录不一致");
 let previous=-1;for(const control of view.controls){if(!integer(control.frame,0,view.frame)||control.frame<previous||!Array.isArray(control.automated)||control.automated.length!==count||control.automated.some(value=>typeof value!=="boolean"))throw Error("控制记录无效");previous=control.frame;}
}
export async function restoreHosted(map,view,cache){
 validView(map,view);const options={seed:view.seed,races:view.options.races,teams:view.options.teams,automated:view.initialAutomated};let game=new BroodWarMatch(map,options),revision=0;
 if(cache&&cache.identity===view.identity&&cache.epoch===view.epoch&&integer(cache.frame,0,view.frame)&&integer(cache.revision,0,view.revision)&&Array.isArray(cache.sequences)){
  try{const candidate=BroodWarMatch.restore(map,cache.state);if(candidate.frame!==cache.frame||candidate.checksum()!==cache.checksum||cache.sequences.length!==game.players.length||candidate.initialSeed!==view.seed||candidate.players.length!==game.players.length||candidate.players.some((player,actor)=>player.race!==game.players[actor].race||player.team!==game.players[actor].team))throw Error("恢复缓存不符");game=candidate;revision=cache.revision;game.relaySequences=cache.sequences.slice();}catch{game=new BroodWarMatch(map,options);}
 }
 game.relaySequences??=game.players.map(()=>0);
 try{
  while(game.frame<view.frame){const end=Math.min(view.frame,game.frame+120),start=revision;while(revision<view.inputs.length&&view.inputs[revision].frame<end)revision++;replayInputs(game,view.inputs.slice(start,revision),end,view.controls);if(game.frame<view.frame)await new Promise(resolve=>setTimeout(resolve,0));}
  if(revision<view.inputs.length)replayInputs(game,view.inputs.slice(revision),view.frame,view.controls);
  if(view.checksum&&game.checksum()!==view.checksum||view.sequences.some((value,actor)=>value!==game.relaySequences[actor]))throw Error("房间独立重演校验失败");
 }catch(error){if(cache)return restoreHosted(map,view);throw error;}
 return game;
}
export function predictHosted(game,requests,frames,controls=[]){
 return new HostedPrediction(game).display(requests,frames,controls);
}
export class HostedPrediction{
 constructor(game,options={}){this.source=game;this.base=game.frame;this.game=game.fork();this.requests=[];this.applied=0;this.revision=options.revision??0;this.track=Boolean(options.history);this.tracking=false;this.history=new Map([[game.frame,{game,applied:0}]]);this.sourceGeneration=game.generation;this.sourceSequences=game.sequences.slice();this.claimed=false;}
 take(game,frames,controls,revision){
  if(this.claimed||this.track||this.source!==game||this.base!==game.frame||this.revision!==revision||this.sourceGeneration!==game.generation||this.requests.length||this.applied||!this.game||this.game.frame<=game.frame||this.game.frame>game.frame+frames||this.sourceSequences.some((value,actor)=>value!==game.sequences[actor])||this.controlKey!==JSON.stringify(controls)||controls.some(control=>control.frame===this.game.frame))return null;
  const value=this.game;value.relaySequences=game.relaySequences.slice();this.claimed=true;this.game=null;return value;
 }
 capture(){
  if(!this.tracking)return;const game=this.game.fork();game.relaySequences=this.source.relaySequences.slice();this.history.set(game.frame,{game,applied:this.applied});for(const frame of this.history.keys())if(frame<game.frame-12)this.history.delete(frame);
 }
 accept(view){
  const prior=this.history.get(view.frame);if(this.claimed||!this.tracking||view.revision!==this.revision||!prior||prior.applied!==0||!Array.isArray(view.sequences)||prior.game.relaySequences.some((value,actor)=>value!==view.sequences[actor])||prior.game.relaySequences.length!==view.sequences.length||prior.game.checksum()!==view.checksum)return null;
  this.source=prior.game;this.base=view.frame;for(const frame of this.history.keys())if(frame<view.frame)this.history.delete(frame);return prior.game;
 }
 display(requests,frames,controls=[]){
 if(this.claimed)throw Error("预测已交给主机");this.controlKey=JSON.stringify(controls);
 if(!integer(frames,0,12)||!Array.isArray(requests)||requests.length>8)throw Error("预测超出上限");
 for(const request of requests)if(!integer(request.actor,0,this.source.players.length-1)||!validateOrder(request.command,this.source.map)||request.frame!==undefined&&!integer(request.frame,0,4294967295))throw Error("预测操作无效");
 const target=this.base+frames;
 if(target<this.game.frame||this.requests.some((request,index)=>request!==requests[index])||requests.slice(this.requests.length).some(request=>(request.frame??this.base)<this.game.frame)){this.game=this.source.fork();this.applied=0;this.history=new Map([[this.base,{game:this.source,applied:0}]]);}
 if(this.track&&frames>=4&&!this.tracking){this.tracking=true;this.capture();}
 this.requests=requests.slice();const copy=this.game,apply=()=>{while(this.applied<requests.length&&copy.winner===null&&(requests[this.applied].frame??this.base)<=copy.frame){const request=requests[this.applied++];copy.command({...request.command,actor:request.actor,sequence:copy.sequences[request.actor]+1});}};
 while(copy.frame<target&&copy.winner===null){controlAt(copy,controls,copy.frame);apply();copy.advance(1,true);this.capture();}
 if(copy.winner===null){controlAt(copy,controls,copy.frame);apply();}return copy;
 }
}
export class BrowserHost{
 constructor(game,view){
  if(view.identity!==data.identity||view.protocol!==protocolVersion||game.frame!==view.frame||view.checksum&&game.checksum()!==view.checksum)throw Error("主机进度或版本不一致");
  this.game=game;this.view=structuredClone(view);this.base=game.frame;this.received=view.sequences.slice();this.game.relaySequences=view.sequences.slice();this.queue=[];this.revision=view.revision;
  for(const request of view.queue??[])if(!this.order(request))throw Error("待处理请求不连续");
 }
 order(request){
  if(this.game.winner!==null||!integer(request.actor,0,this.game.players.length-1)||request.sequence!==this.received[request.actor]+1||!validateOrder(request.command,this.game.map)||this.queue.length>=64||request.sequence>this.game.relaySequences[request.actor]+8)return false;
  this.received[request.actor]=request.sequence;this.queue.push(structuredClone(request));return true;
 }
 step(frames=1,forecast){
  if(!integer(frames,1,120))throw Error("主机推进超出上限");if(this.game.winner!==null)return null;
  const inputs=[],start=this.game.frame,adopted=!this.queue.length&&forecast instanceof HostedPrediction?forecast.take(this.game,frames,this.view.controls,this.revision):null;if(adopted)this.game=adopted;
  for(let count=this.game.frame-start;count<frames&&this.game.winner===null;count++){
   controlAt(this.game,this.view.controls,this.game.frame);
   for(const request of this.queue){if(this.game.winner!==null)break;const accepted=this.game.command({...request.command,actor:request.actor,sequence:this.game.sequences[request.actor]+1});this.game.relaySequences[request.actor]=request.sequence;inputs.push({actor:request.actor,sequence:request.sequence,frame:this.game.frame,command:request.command,accepted});}
   this.queue=[];this.game.advance(1,true);
  }
  const packet={type:"hostFrame",epoch:this.view.epoch,identity:data.identity,term:this.view.term,control:this.view.control,base:this.base,frame:this.game.frame,checksum:this.game.checksum(),revision:this.revision+inputs.length,sequences:this.game.relaySequences.slice()};
  if(inputs.length)packet.inputs=inputs;if(this.game.winner!==null){packet.winner=this.game.winner;packet.winners=this.game.winners.slice();}
  this.base=this.game.frame;this.revision=packet.revision;return packet;
 }
}
