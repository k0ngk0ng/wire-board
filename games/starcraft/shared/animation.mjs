import data from "./animation-data.json" with {type:"json"};
import {catalog,fixedScale} from "./catalog.mjs";

const a={kind:0,generation:1,serial:2,nextId:3,first:4,main:5,moving:6,attemptAt:7,blocked:8,work:9,target:10,workAt:11,images:12,nobrk:13,signals:14,speed:15,unresolved:16,heading:17,blockedAt:18};
const i={instance:0,type:1,animation:2,pc:3,returnAddress:4,wait:5,frame:6,x:7,y:8,normal:9,entry:10,seed:11,draws:12,heading:13,flags:14,previous:15,next:16,executions:17};
const observers=new WeakMap();
const directionObservers=new WeakMap();
const terrainIndexes={badlands:0,space:1,installation:2,ashworld:3,jungle:4,desert:5,ice:6,twilight:7};
function stateOf(unit){if(!unit.animation||unit.animation[a.kind]!==unit.kind)throw Error("图像实例与对象类型不一致");return unit.animation;}
function emit(game,unit,row,event){const listeners=observers.get(unit);if(listeners)for(const listener of listeners)listener({frame:game.frame,id:unit.id,generation:unit.animation[a.generation],instance:row[i.instance],imageId:row[i.type],execution:row[i.executions],...event});}
function unresolved(unit,opcode,identity){const state=stateOf(unit),key=opcode*1024+identity;if(!state[a.unresolved].includes(key))state[a.unresolved].push(key);}
function random(row,limit){row[i.seed]=(Math.imul(row[i.seed],22695477)+1)>>>0;row[i.draws]++;return (row[i.seed]>>>16&32767)%limit;}
function randomByte(row){return random(row,32768)&255;}
function setVisualHeading(unit,heading){for(const row of stateOf(unit)[a.images])if(row){row[i.heading]=heading;row[i.flags]=row[i.flags]&~1|Number(heading>16);}}
export function setAnimationHeading(unit,heading){if(!Number.isSafeInteger(heading)||heading<0||heading>31)throw Error("无效图像朝向");const state=stateOf(unit);setVisualHeading(unit,heading);if(unit.heading===heading)state[a.heading]=heading;}
function removeImage(unit,slot){const state=stateOf(unit),rows=state[a.images],row=rows[slot];if(!row)return;const before=row[i.previous],after=row[i.next];if(before>=0)rows[before][i.next]=after;else state[a.first]=after;if(after>=0)rows[after][i.previous]=before;rows[slot]=null;if(state[a.main]===slot)state[a.main]=state[a.first];while(rows.length&&rows.at(-1)===null)rows.pop();}
function createImage(game,unit,type,x,y,relative=-1,above=true,depth=0){
 if(depth>32)throw Error("图像 Init 递归超过有效程序范围");
 const state=stateOf(unit),rows=state[a.images];if(!data.images[type]||!data.scripts[data.images[type][0]]?.[0])throw Error("缺少原始图像 Init 入口："+type);
 let slot=rows.indexOf(null);if(slot<0)slot=rows.length;
 const instance=state[a.nextId]++,heading=relative<0?unit.heading??0:rows[relative][i.heading],seed=(Math.imul(game.initialSeed??game.seed??1161,1103515245)^Math.imul(unit.id,2654435761)^Math.imul(state[a.generation],2246822519)^Math.imul(instance,3266489917)^type)>>>0;
 const row=[instance,type,0,0,0,0,0,x,y,-1,0,seed,0,heading,Number(heading>16),-1,-1,0];rows[slot]=row;
 if(relative<0){state[a.first]=slot;state[a.main]=slot;}else{const anchor=rows[relative],before=above?anchor[i.previous]:relative,after=above?relative:anchor[i.next];row[i.previous]=before;row[i.next]=after;if(before>=0)rows[before][i.next]=slot;else state[a.first]=slot;if(after>=0)rows[after][i.previous]=slot;}
 if(!runEntry(game,unit,slot,0,"create",depth))throw Error("原始图像在 Init 中结束："+type);emit(game,unit,row,{type:"image-created",slot});return slot;
}
function targetOf(game,unit){const id=unit.order?.target??unit.gatherTarget;return typeof game.get==="function"?game.get(id):undefined;}
function visualToIdle(game,unit,row){const old=row[i.animation],animation=old===3||old===6?9:old===2||old===5||old===15?8:12;const entry=data.scripts[data.images[row[i.type]][0]]?.[animation];if(!entry)throw Error("缺少原始图像 idle 入口");row[i.animation]=animation;row[i.pc]=entry;row[i.returnAddress]=0;row[i.wait]=0;stateOf(unit)[a.nobrk]=0;}
function execute(game,unit,slot,depth=0){
 const state=stateOf(unit),rows=state[a.images],row=rows[slot];if(!row)return false;if(depth>32)throw Error("图像 Init 递归超过有效程序范围");row[i.executions]++;
 if(row[i.wait]){row[i.wait]--;return true;}
 for(let steps=0;steps<4096;steps++){
  const pc=row[i.pc],instruction=data.program[pc];if(!instruction)throw Error("无效原始图像 PC："+pc);
  const op=instruction[0],next=instruction[1];row[i.pc]=next;
  if(op===0)row[i.frame]=instruction[2];
  else if(op===1){const tile=terrainIndexes[game.map?.terrain??"jungle"];if(tile===undefined)throw Error("未知图像地形索引");const frame=instruction[2]+tile,count=data.frameCounts[row[i.type]];if(count===undefined||frame<count)row[i.frame]=frame;}
  else if(op===2)row[i.x]=instruction[2];
  else if(op===3){if(!unit.cloaked&&!unit.passiveCloak)row[i.y]=instruction[2];}
  else if(op===4){row[i.x]=instruction[2];row[i.y]=instruction[3];}
  else if(op===5){if(instruction[2]<1)throw Error("无效图像 wait");row[i.wait]=instruction[2]-1;return true;}
  else if(op===6){const wait=instruction[2]+randomByte(row)%(instruction[3]-instruction[2]+1);if(wait<1)throw Error("无效图像 waitrand");row[i.wait]=wait-1;emit(game,unit,row,{type:"random-wait",wait,pc});return true;}
  else if(op===7)row[i.pc]=instruction[2];
  else if((op>=8&&op<=11||op===13||op===14||op===61)){
   const type=op===61?row[i.type]+1:instruction[2],special=(op===10||op===11||op===13||op===14),x=(op===10||op===11)?0:row[i.x]+(instruction[op===61?2:3]??0),y=(op===10||op===11)?0:row[i.y]+(instruction[op===61?3:4]??0);
   const child=createImage(game,unit,type,x,y,slot,(op===8||op===10||op===13),depth+1);if(special){rows[child][i.flags]|=4;unresolved(unit,op,type);}
  }else if((op>=15&&op<=21||op===66)){unresolved(unit,op,instruction[2]??0);emit(game,unit,row,{type:"sprite",sprite:instruction[2],opcode:op,arguments:instruction.slice(2),pc});}
  else if(op===22){emit(game,unit,row,{type:"image-ended",pc});removeImage(unit,slot);return false;}
  else if(op===23)row[i.flags]=row[i.flags]&~1|Number(Boolean(instruction[2]));
  else if((op>=24&&op<=26||op===28)){const sound=op===24?instruction[2]:op===26?instruction[2]+random(row,instruction[3]-instruction[2]+1):instruction[3+random(row,instruction[2])];emit(game,unit,row,{type:"sound",sound,opcode:op,pc});}
  else if(op===29){const main=rows[state[a.main]];if(main){row[i.frame]=main[i.frame];row[i.heading]=main[i.heading];row[i.flags]=row[i.flags]&~1|main[i.flags]&1;}}
  else if(op===30){if(randomByte(row)<=instruction[2])row[i.pc]=instruction[3];}
  else if((op>=31&&op<=34||op===52)){if(op!==33||!targetOf(game,unit)){const heading=rows[state[a.main]]?.[i.heading]??0,change=op===31?-instruction[2]:op===32?instruction[2]:op===33?1:op===34?(random(row,4)===1?-instruction[2]:instruction[2]):0;setVisualHeading(unit,op===52?instruction[2]%32:(heading+change+32)%32);if(op===52)directionObservers.get(unit)?.(instruction[2]%32);}}
  else if(op===36)state[a.signals]|=instruction[2];
  else if((op===27||op>=37&&op<=40||op===49||op===68))emit(game,unit,row,{type:op===40?"weapon":"rule-output",weapon:instruction[2],opcode:op,pc});
  else if(op===41){state[a.speed]=instruction[2]*fixedScale;emit(game,unit,row,{type:"speed",speed:state[a.speed],pc});}
  else if(op===42)emit(game,unit,row,{type:"repeat-attack",pc});
  else if(op===43||op===44){const main=rows[state[a.main]];if(!main)throw Error("引擎图像缺少主图像");const count=data.frameCounts[main[i.type]];if(op===44&&count===undefined)throw Error("引擎图像缺少原始主体帧数");row[i.frame]=op===43?instruction[2]:main[i.frame]+count*instruction[2];row[i.heading]=main[i.heading];row[i.flags]=row[i.flags]&~1|main[i.flags]&1;}
  else if(op===46)state[a.nobrk]=1;
  else if(op===47)state[a.nobrk]=0;
  else if(op===48){if(!targetOf(game,unit)){visualToIdle(game,unit,row);}else{row[i.wait]=10;row[i.pc]=pc;return true;}}
  else if(op===50)row[i.flags]|=2;
  else if(op===51)row[i.flags]&=~2;
  else if(op===53){row[i.returnAddress]=next;row[i.pc]=instruction[2];}
  else if(op===54){if(!row[i.returnAddress])throw Error("图像 return 缺少单一返回地址");row[i.pc]=row[i.returnAddress];}
  else if(op===55){emit(game,unit,row,{type:"top-speed",speed:instruction[2],pc});}
  else if(op===56){const resource=typeof game.get==="function"&&unit.gasNode?game.get(unit.gasNode):unit,type=(resource?.amount?430:435)+instruction[2],child=createImage(game,unit,type,row[i.x],row[i.y],slot,true,depth+1);rows[child][i.flags]|=4;unresolved(unit,op,type);}
  else if(op===57){if(slot!==state[a.main])row[i.pc]=instruction[2];}
  else if(op===58){const target=targetOf(game,unit);if(target&&(target.x-unit.x)**2+(target.y-unit.y)**2<=(instruction[2]*fixedScale)**2)row[i.pc]=instruction[3];}
  else if(op===59||op===60){const target=targetOf(game,unit),angle=op===60?(rows[state[a.main]]?.[i.heading]??0)*8:target?(Math.round(Math.atan2(target.x-unit.x,unit.y-target.y)*128/Math.PI)+256)%256:null;if(angle!==null){const distance=Math.abs(((angle-instruction[2]+128)%256+256)%256-128);if(distance<instruction[3])row[i.pc]=instruction[4];}}
  else if(op===63){if(unit.lifted||catalog[unit.kind]?.flying)row[i.pc]=instruction[2];}
  else if(op===64){unresolved(unit,op,instruction[2]);emit(game,unit,row,{type:"warp-modifier",value:instruction[2],pc});}
  else if(op===65)state[a.signals]&=~instruction[2];
  else throw Error("原始图像操作码尚未实现："+op+" @ "+pc);
 }
 throw Error("原始图像程序没有在有效边界内 yield");
}
function runEntry(game,unit,slot,animation,reason,depth=0){const state=stateOf(unit),row=state[a.images][slot];row[i.animation]=animation;row[i.pc]=data.scripts[data.images[row[i.type]][0]][animation];row[i.returnAddress]=0;row[i.wait]=0;row[i.entry]++;const survived=execute(game,unit,slot,depth);emit(game,unit,row,{type:"entry",animation,reason,pc:row[i.pc],wait:row[i.wait],frameBase:row[i.frame]});return survived;}
function resetAnimation(game,unit,type){const generation=(unit.animation?.[a.generation]??0)+1;unit.animation=[unit.kind,generation,0,1,-1,-1,0,-1,0,0,0,-1,[],0,0,0,[],unit.heading??0,-1];if(type===undefined)throw Error("对象没有原始图像映射："+unit.kind);createImage(game,unit,type,0,0);return true;}
export function initializeAnimation(game,unit,type=data.kinds[unit.kind]){if(unit.animation?.[a.kind]===unit.kind)return false;return resetAnimation(game,unit,type);}
export function restartAnimation(game,unit){return resetAnimation(game,unit,data.kinds[unit.kind]);}
export function enterAnimation(game,unit,animation,reason="explicit",event){
 if(!Number.isSafeInteger(animation)||animation<0||animation>27||event!==undefined&&(!Number.isSafeInteger(event)||event<0))throw Error("无效动画入口或事件");
 const state=stateOf(unit),serial=event??state[a.serial]+1;if(serial<=state[a.serial])return false;
 const plans=[];for(let slot=state[a.first];slot>=0;slot=state[a.images][slot][i.next]){const row=state[a.images][slot],old=row[i.animation],metadata=data.images[row[i.type]];if(animation===1&&old===1||!metadata[2]&&animation!==0&&animation!==1||[11,19].includes(animation)&&animation===old)continue;const selected=animation===5&&old!==5&&old!==2?2:animation===6&&old!==6&&old!==3?3:animation;if(!data.scripts[metadata[0]]?.[selected])throw Error("图像不支持原始动画入口："+row[i.type]+" / "+selected);plans.push([slot,row[i.instance],selected]);}
 state[a.serial]=serial;for(const [slot,instance,selected]of plans)if(state[a.images][slot]?.[i.instance]===instance)runEntry(game,unit,slot,selected,reason);return plans.length>0;
}
export function advanceAnimation(game,unit){initializeAnimation(game,unit);const state=stateOf(unit),rows=state[a.images],heading=unit.heading??0;if(heading!==state[a.heading]){state[a.heading]=heading;setVisualHeading(unit,heading);}let advanced=false;for(let slot=state[a.first];slot>=0;){const row=rows[slot],next=row[i.next];if(row[i.normal]!==game.frame){row[i.normal]=game.frame;execute(game,unit,slot);advanced=true;if(rows[slot]===row&&observers.has(unit))emit(game,unit,row,{type:"normal",pc:row[i.pc],wait:row[i.wait],frameBase:row[i.frame]});}slot=next;}return advanced;}
export function animationMovement(game,unit,status){initializeAnimation(game,unit);const state=stateOf(unit);state[a.attemptAt]=game.frame;if(status==="blocked"){if(state[a.blockedAt]!==game.frame){state[a.blockedAt]=game.frame;state[a.blocked]++;}if(state[a.blocked]<=2||state[a.nobrk])return;}else if(status==="waiting")return;else if(status==="moving")state[a.blocked]=0;const moving=status==="moving";if(Boolean(state[a.moving])===moving)return;state[a.moving]=Number(moving);if(!state[a.nobrk])enterAnimation(game,unit,moving?11:12,moving?"motion-start":"motion-stop");}
export function startAnimationWork(game,unit,target,kind){initializeAnimation(game,unit);const state=stateOf(unit),work={gather:1,gas:2,repair:3,construct:4}[kind];if(!work)throw Error("无效工作阶段");if(state[a.work]===work&&state[a.target]===target.id&&state[a.workAt]>=game.frame-1){state[a.workAt]=game.frame;return false;}animationMovement(game,unit,"arrived");state[a.work]=work;state[a.target]=target.id;state[a.workAt]=game.frame;const heading=(Math.round(Math.atan2(target.x-unit.x,unit.y-target.y)*16/Math.PI)+32)%32;setAnimationHeading(unit,heading);enterAnimation(game,unit,15,"work-start");return true;}
export function stopAnimationWork(game,unit,reason="order-exit"){initializeAnimation(game,unit);const state=stateOf(unit);if(!state[a.work])return false;state[a.work]=0;state[a.target]=0;state[a.workAt]=-1;enterAnimation(game,unit,["repair-finished","construction-finished"].includes(reason)?12:8,reason);return true;}
export function startAnimationAttack(game,unit,air){initializeAnimation(game,unit);const state=stateOf(unit),row=state[a.images][state[a.main]],animation=air?6:5,initial=air?3:2;if(!row||!data.scripts[data.images[row[i.type]][0]][initial])return false;stopAnimationWork(game,unit,"attack-committed");animationMovement(game,unit,"arrived");setAnimationHeading(unit,unit.heading??0);return enterAnimation(game,unit,animation,"attack-committed");}
export function stopAnimationAttack(game,unit,reason="order-exit"){initializeAnimation(game,unit);const state=stateOf(unit),row=state[a.images][state[a.main]];if(!row||![2,3,5,6].includes(row[i.animation]))return false;state[a.nobrk]=0;return enterAnimation(game,unit,[3,6].includes(row[i.animation])?9:8,reason);}
export function finishAnimationFrame(game,unit){initializeAnimation(game,unit);const state=stateOf(unit);if(unit.hp<=0){if(state[a.images].length){state[a.images]=[];state[a.first]=-1;state[a.main]=-1;state[a.moving]=0;state[a.work]=0;state[a.target]=0;state[a.workAt]=-1;state[a.nobrk]=0;}return;}if(state[a.moving]&&state[a.attemptAt]!==game.frame)animationMovement(game,unit,"arrived");if(state[a.work]&&state[a.workAt]!==game.frame)stopAnimationWork(game,unit,"work-left");advanceAnimation(game,unit);}
export function animationFrame(unit){const state=stateOf(unit),row=state[a.images][state[a.main]];if(!row||row[i.flags]&2)return null;const direction=data.images[row[i.type]][1]?(row[i.heading]<=16?row[i.heading]:32-row[i.heading]):0;return row[i.frame]+direction;}
export function animationHeading(unit){const state=stateOf(unit);return state[a.images][state[a.main]]?.[i.heading]??unit.heading??0;}
export function animationFlipped(unit){const state=stateOf(unit);return Boolean(state[a.images][state[a.main]]?.[i.flags]&1);}
export function animationOffsetX(unit){const state=stateOf(unit);return state[a.images][state[a.main]]?.[i.x]??0;}
export function animationOffsetY(unit){const state=stateOf(unit);return state[a.images][state[a.main]]?.[i.y]??0;}
export function animationMoving(unit){return Boolean(stateOf(unit)[a.moving]);}
export function animationNobrk(unit){return Boolean(stateOf(unit)[a.nobrk]);}
export function animationSignals(unit){return stateOf(unit)[a.signals];}
export function consumeAnimationSignal(unit,signal){const state=stateOf(unit),present=Boolean(state[a.signals]&signal);state[a.signals]&=~signal;return present;}
export function animationSnapshot(unit){const state=stateOf(unit),images=state[a.images].flatMap((row,slot)=>row?[{slot,instance:row[i.instance],imageId:row[i.type],animation:row[i.animation],pc:row[i.pc],returnAddress:row[i.returnAddress],wait:row[i.wait],frameBase:row[i.frame],offsetX:row[i.x],offsetY:row[i.y],lastNormalFrame:row[i.normal],entry:row[i.entry],seed:row[i.seed],randomDraws:row[i.draws],heading:row[i.heading],flipped:Boolean(row[i.flags]&1),hidden:Boolean(row[i.flags]&2),unresolvedOffset:Boolean(row[i.flags]&4),executions:row[i.executions]}]:[]);return {kind:state[a.kind],generation:state[a.generation],serial:state[a.serial],moving:Boolean(state[a.moving]),work:state[a.work],workTarget:state[a.target],speed:state[a.speed],nobrk:Boolean(state[a.nobrk]),signals:state[a.signals],unresolved:state[a.unresolved].slice(),body:images.find(row=>row.slot===state[a.main]),images};}
export function watchAnimation(unit,listener){let listeners=observers.get(unit);if(!listeners){listeners=new Set();observers.set(unit,listeners);}listeners.add(listener);return ()=>{listeners.delete(listener);if(!listeners.size)observers.delete(unit);};}
export function watchAnimationDirection(unit,listener){if(directionObservers.has(unit))throw Error("图像已有方向处理器");directionObservers.set(unit,listener);return ()=>directionObservers.delete(unit);}
export function validateAnimationCheckpoint(checkpoint,mainImage){
 if(!Array.isArray(checkpoint.objects)||!Number.isSafeInteger(checkpoint.frame)||checkpoint.frame<0)throw Error("无效图像检查点");
 for(const unit of checkpoint.objects){
  const state=unit.animation;if(!Array.isArray(state)||state.length!==19||state[a.kind]!==unit.kind||data.kinds[unit.kind]===undefined||!Array.isArray(state[a.images])||!Array.isArray(state[a.unresolved]))throw Error("图像检查点缺少实例或类型不一致");
  for(const index of [1,2,3,4,5,6,7,8,9,10,11,13,14,15,17,18])if(!Number.isSafeInteger(state[index]))throw Error("图像检查点包含非整数状态");
  if(state[a.generation]<1||state[a.serial]<0||state[a.nextId]<1||![0,1].includes(state[a.moving])||![0,1].includes(state[a.nobrk])||state[a.blocked]<0||state[a.work]<0||state[a.work]>4||state[a.target]<0||state[a.signals]<0||state[a.signals]>255||state[a.speed]<0||state[a.speed]>65280||state[a.heading]<0||state[a.heading]>31)throw Error("图像检查点状态越界");
  for(const index of [a.attemptAt,a.workAt,a.blockedAt])if(state[index]<-1||state[index]>checkpoint.frame)throw Error("图像检查点时间越界");
  if(state[a.unresolved].some(value=>!Number.isSafeInteger(value)||value<0))throw Error("无效图像依赖记录");
  const rows=state[a.images],instances=new Set();let count=0;
  for(let slot=0;slot<rows.length;slot++){
   const row=rows[slot];if(row===null)continue;if(!Array.isArray(row)||row.length!==18||row.some(value=>!Number.isSafeInteger(value)))throw Error("图像实例格式错误");
   const metadata=data.images[row[i.type]],entries=metadata&&data.scripts[metadata[0]];
   if(row[i.instance]<1||row[i.instance]>=state[a.nextId]||instances.has(row[i.instance])||!metadata||!entries?.[row[i.animation]]||!data.program[row[i.pc]]||row[i.returnAddress]!==0&&!data.program[row[i.returnAddress]]||row[i.wait]<0||row[i.wait]>254||row[i.frame]<0||row[i.normal]<-1||row[i.normal]>checkpoint.frame||row[i.entry]<1||row[i.seed]<0||row[i.seed]>4294967295||row[i.draws]<0||row[i.heading]<0||row[i.heading]>31||row[i.flags]<0||row[i.flags]>7||row[i.executions]<row[i.entry])throw Error("图像实例指令、时间或身份错误");
   for(const link of [row[i.previous],row[i.next]])if(link!==-1&&(link<0||link>=rows.length||!rows[link]))throw Error("图像实例链断裂");
   instances.add(row[i.instance]);count++;
  }
  if(!count){if(rows.length||state[a.first]!==-1||state[a.main]!==-1||unit.hp>0)throw Error("图像主实例缺失");continue;}
  if(state[a.first]<0||!rows[state[a.first]]||state[a.main]<0||!rows[state[a.main]]||rows[state[a.main]][i.type]!==(mainImage??data.kinds[unit.kind]))throw Error("图像主实例或首节点错误");
  const main=rows[state[a.main]],direction=data.images[main[i.type]][1]?(main[i.heading]<=16?main[i.heading]:32-main[i.heading]):0,frameCount=data.frameCounts[main[i.type]];if(frameCount!==undefined&&main[i.frame]+direction>=frameCount)throw Error("图像主体帧越界");
  const visited=new Set();let previous=-1;for(let slot=state[a.first];slot>=0;slot=rows[slot][i.next]){if(visited.has(slot)||rows[slot][i.previous]!==previous)throw Error("图像链重复或方向错误");visited.add(slot);previous=slot;}
  if(visited.size!==count||!visited.has(state[a.main]))throw Error("图像实例不在所属链中");
 }
}
