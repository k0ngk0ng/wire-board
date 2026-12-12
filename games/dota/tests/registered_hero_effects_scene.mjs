import * as THREE from "three";
import {DotaMatch} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {decodeOperation,encodeOperation} from "../shared/movement.mjs";
import {fixed} from "../shared/navigation.mjs";
import {worldPoint} from "../shared/simulation-units.mjs";
import {getNativeRoar} from "../shared/powerups.mjs";
import {isSilenced} from "../shared/silence.mjs";
import {OperationStream} from "../web/synchronization.mjs";
import {Battlefield} from "../web/battlefield.mjs";
import {nativeModelTree} from "../web/model.mjs";
import {resourceDigest} from "../web/assets.mjs";

let stream, field, world, round=1, key="";
const operations=[],pointers=[],keys=[];
document.addEventListener("keydown",event=>keys.push({key:event.key.toLowerCase(),trusted:event.isTrusted}),true);
document.addEventListener("pointerdown",event=>pointers.push({kind:event.pointerType,trusted:event.isTrusted,x:Math.round(event.clientX),y:Math.round(event.clientY)}),true);
const prepare=Battlefield.prototype.prepare;
Battlefield.prototype.prepare=async function(){
  field=this;world=this.world;
  return prepare.call(this);
};
function install(state){
  stream.installCheckpoint({actor:0,token:"",mode:"duel",tickMs:50,identity:stream.identity,state});
}
function sync(){field.lastFrame=-1;stream.onChange(stream.state,stream.state);}
function advance(){
  stream.step();
  sync();
}
OperationStream.prototype.connect=function(){
  stream=this;
  this.socket={readyState:WebSocket.OPEN,send:bytes=>{
    const op=decodeOperation(bytes);
    if(!this.state.apply(op))throw Error("Encoded operation rejected: "+JSON.stringify(op));
    operations.push({...op,bytes:bytes.byteLength});
    this.prediction=null;this.unconfirmed=[];advance();
  }};
  install(new DotaMatch(this.grid,this.data,"duel").checkpoint());
};
OperationStream.prototype.update=function(){if(this.state)this.onChange(this.state,this.state);};
function clientPoint(x,y,height=0){
  const projected=world.project({x,y},height),point=world.clientPoint(...projected);
  return [Math.round(point.x),Math.round(point.y)];
}
function center(x,y){
  world.cameraTarget=[x,y];world.updateCamera();world.camera.updateMatrixWorld();sync();
}
function clickable(object){
  const bounds=object.hitBox??object.instance.nativeBounds;
  const heights=[Math.round((bounds.min.z+bounds.max.z)*object.scale/2),65,32,96,12];
  for(const h of heights){
    const projected=world.project(object,h);
    for(const dy of [0,-8,8,-20,20])for(const dx of [0,-8,8,-20,20]){
      const point=world.clientPoint(projected[0]+dx,projected[1]+dy);
      const x=Math.round(point.x),y=Math.round(point.y),logical=world.framePoint(x,y);
      if(document.elementFromPoint(x,y)!==world.canvas||world.pick(logical.x,logical.y)!==object)continue;
      return [x,y];
    }
  }
  throw Error("No selectable pixel for "+object.type);
}
function reset(hero){
  const match=new DotaMatch(stream.grid,stream.data,"duel");
  match.round=++round;key=hero;
  const op=decodeOperation(encodeOperation({actor:1,type:"pick",arg:heroes.indexOf(hero==="sniper"?"sven":"sniper"),sequence:1,frame:1}));
  if(!match.apply(op))throw Error("Opponent pick rejected");
  match.advance();
  install(match.checkpoint());operations.length=0;pointers.length=0;keys.length=0;sync();
  const tavern=world.taverns.find(item=>item.type===match.data.heroes[key].tavern);
  center(tavern.x,tavern.y);
  return {tavern:clickable(tavern),type:tavern.type};
}
function arrange(){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  if(owner?.key!==key||!enemy)throw Error("Expected real tavern pick for "+key);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [unit,x] of [[owner,-960],[enemy,-760]]){
    Object.assign(unit,worldPoint(x,832),{level:25,points:25,idleAggro:false,order:{type:"hold"},nextAttack:0});
    match.updateVitals(unit);unit.hp=unit.maxHp=2000000;unit.mana=unit.maxMana=1000000;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);center(-845,832);
  return state(0);
}
function state(slot){
  const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
  const walls=[...match.destructibles.temporary.values()];
  const visibleWallIds=walls.filter(entry=>match.vision.stateAt(hero.team,entry.x,entry.y)===2).map(entry=>entry.id).sort((a,b)=>a-b);
  return {wallIds:walls.map(entry=>entry.id),visibleWallIds,renderedWallIds:[...field.dynamicDestructibles.records.keys()].sort((a,b)=>a-b),source:hero.id,hero:hero.key,frame:match.frame,skills:[...hero.skills],until:hero.cooldowns[slot]??0,target:enemy.id,targetHp:enemy.hp,stunUntil:enemy.stunUntil,stunBuff:enemy.stunBuff,slows:enemy.skillState?.slows??[],armorMods:enemy.skillState?.armorBonuses??[],silenced:isSilenced(match,enemy),walls:field.dynamicDestructibles.records.size};
}
function aim(type){
  const match=stream.state,enemy=match.hero(1);
  if(type==="unit")return clickable(field.dynamic.get(enemy.id));
  return clientPoint(-650,832);
}
function awaitEvent(kind,slot){
  const match=stream.state,source=match.hero(0).id;
  for(let n=0;n<=100;n++){
    const found=match.events.find(event=>event.kind===kind&&event.source===source&&(kind!=="cast"||event.skill===slot));
    if(found)return found;
    if(n<100)advance();
  }
  throw Error("Missing "+kind+" for "+key+"; events "+match.events.slice(-16).map(e=>e.kind)+"; operations "+JSON.stringify(operations));
}
function models(path){
  const visuals=field.visuals,rows=[];
  for(const [kind,items] of [["flight",visuals.flights.values()],["attachment",visuals.attachments.values()],["status",visuals.statuses.values()],["effect",visuals.skillEffects.values()],["burst",visuals.bursts],["wall",field.dynamicDestructibles.records.values()]]){
    for(const item of items)if(item.mesh&&item.mesh.source.path===path&&item.mesh.visible)rows.push({kind,mesh:item.mesh,attachedTo:item.target??null,attachment:item.point??item.attachment??null});
  }
  return rows;
}
function pixels(rows){
  const renderer=world.renderer,emitters=field.visuals.emitters,selected=new Set(rows.flatMap(item=>nativeModelTree(item.mesh)));
  const viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),scissorTest=renderer.getScissorTest(),previous=renderer.getRenderTarget();
  const target=new THREE.WebGLRenderTarget(world.canvas.width,world.canvas.height);
  const originalParticles=emitters.particles,originalStates=emitters.states;
  const capture=()=>{
    const buffer=new Uint8Array(target.width*target.height*4);
    renderer.setRenderTarget(target);renderer.setViewport(0,0,target.width,target.height);renderer.setScissorTest(false);
    renderer.clear();renderer.render(world.scene,world.camera);renderer.readRenderTargetPixels(target,0,0,target.width,target.height,buffer);
    return buffer;
  };
  try{
    const a=capture();
    for(const {mesh} of rows)mesh.visible=false;
    emitters.particles=originalParticles.filter(particle=>!selected.has(particle.record.state.instance));
    emitters.states=new Set([...originalStates].filter(s=>!selected.has(s.instance)));
    emitters.draw();
    const b=capture();
    let count=0,maximum=0;
    for(let i=0;i<a.length;i+=4){
      const diff=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      if(diff>8)count++;
      maximum=Math.max(maximum,diff);
    }
    return {pixels:count,maximum,width:target.width,height:target.height,roots:rows.length,roles:rows.map(({kind,attachedTo,attachment})=>({kind,attachedTo,attachment}))};
  }finally{
    for(const {mesh} of rows)mesh.visible=true;
    emitters.particles=originalParticles;emitters.states=originalStates;emitters.draw();
    renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);target.dispose();
  }
}
async function measure(path){
  const match=stream.state;
  for(let n=0;n<=45;n++){
    const rows=models(path);
    if(rows.length){
      let last;
      for(let sample=0;sample<9;sample++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        last=pixels(rows);
        if(last.pixels>=4&&last.maximum>12)return {...last,frame:match.frame};
      }
      if(n===45)return {...last,frame:match.frame};
    }
    if(n<45)advance();
  }
  throw Error("No visible original GPU model "+path+"; effects "+JSON.stringify(field.visuals.inspect().attachments.map(item=>[item.path,item.kind])));
}
async function measureCurrent(path){
  const rows=models(path);
  if(!rows.length)return {path,frame:stream.state.frame,pixels:0,roles:[],roots:0,stunBuff:stream.state.hero(1).stunBuff};
  for(let n=0;n<12;n++){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const result=pixels(rows);
    if(result.pixels>=4||n===11)return result;
  }
}
function motion(path){
  const start=models(path)[0];
  if(!start)throw Error("Original shot missing before movement "+path);
  const coords=mesh=>mesh.position.toArray().map(value=>Math.round(value*fixed));
  const startFixed=coords(start.mesh);
  advance();
  field.animate(0);
  const end=models(path)[0];
  if(!end)throw Error("Original shot disappeared before next sample "+path);
  return {startFixed,endFixed:coords(end.mesh),frame:stream.state.frame};
}
function persistent(){
  return [
    ...[...field.visuals.attachments.values()].map(row=>[row.key,row.path,row.target??null,row.point??null]),
    ...[...field.dynamicDestructibles.records.values()].map(row=>[row.id,row.entry.model,row.phase])
  ].map(row=>JSON.stringify(row)).sort();
}
function fixtureDrop(){
  const match=stream.state,hero=match.hero(0),drop={id:match.nextId++,itemId:"I00K",charges:1,x:hero.x-72*fixed,y:hero.y};
  if(match.data.powerups.runeProducer.enabled)throw Error("Natural rune producer unexpectedly enabled");
  match.drops.push(drop);sync();
  return {id:drop.id,screen:clickable(field.ground.get(drop.id)),itemId:drop.itemId};
}
function digestState(match){
  const body=JSON.stringify(match.checkpoint(),(_,value)=>{
    if(!value||typeof value!=="object"||Array.isArray(value))return value;
    return Object.fromEntries(Object.keys(value).sort().map(name=>[name,value[name]]));
  });
  return resourceDigest(new TextEncoder().encode(body));
}
async function replay(slot){
  const original=stream.state;
  const encoded=JSON.stringify(original.checkpoint());
  const before=original.checksum(),visibleBefore=persistent();
  field.visuals.reset();field.dynamicDestructibles.reset();
  install(JSON.parse(encoded));sync();
  const restored=stream.state.checksum(),visibleRestored=persistent(),expected=[],actual=[];
  const originalSha256=[await digestState(original)],restoredSha256=[await digestState(stream.state)];
  for(let n=0;n<5;n++){
    original.advance();advance();
    expected.push(original.checksum());actual.push(stream.state.checksum());
    originalSha256.push(await digestState(original));restoredSha256.push(await digestState(stream.state));
  }
  return {before,restored,visibleBefore,visibleRestored,expected,actual,originalSha256,restoredSha256,after:state(slot)};
}
function trace(){
  return {operations,pointers,keys,lateAssetRequests:window.dota.inspect().lateAssetRequests,errors:window.dota.inspect().errors,events:stream.state.events.slice(-14).map(e=>[e.kind,e.frame]),selection:window.dota.inspect().selection,targeting:window.dota.inspect().targeting};
}
function stockDust(slot){
  const match=stream.state,hero=match.hero(0);
  hero.inventory.fill(null);
  hero.inventory[slot]=match.itemRules.newEntry("I0GH",0);
  hero.itemCooldowns={};
  match.syncInventory(hero);
  sync();
  return hero.inventory[slot].charges;
}
window.registeredEffects={reset,arrange,state,aim,awaitEvent,measure,measureCurrent,motion,replay,trace,fixtureDrop,dropPoint:id=>clickable(field.ground.get(id)),step:count=>{for(let n=0;n<count;n++)advance();return stream.state.frame;},roar:()=>getNativeRoar(stream.state,stream.state.hero(0))?.buff};
window.specialOrders={
  stockDust,
  inventorySync(phase){
    const match=stream.state,hero=match.hero(0);
    const now=(match.frame-match.started)*50;
    if(phase==="start"){
      hero.inventory.fill(null);
      hero.inventory[0]=match.itemRules.newEntry("I05G",now);
      hero.itemCooldowns={};
    }else if(phase==="confirm")hero.inventory[0].acquiredAtMs+=50;
    else if(phase==="adjacent")hero.inventory[1]=match.itemRules.newEntry("I05I",now);
    else if(phase==="replace")hero.inventory[0]=match.itemRules.newEntry("I04H",now);
    else if(phase==="empty")hero.inventory[0]=null;
    else throw Error("Invalid inventory correction");
    match.syncInventory(hero);
    sync();
    const current=document.querySelector('[data-item="0"]');
    if(phase==="start"){
      this.pressed=current;
      const r=current.getBoundingClientRect();
      return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)];
    }
    return {retained:this.pressed===current,first:hero.inventory[0]?.id,other:hero.inventory[1]?.id,charges:hero.inventory[0]?.charges};
  },
  host(){
    const match=stream.state,hero=match.hero(0);
    const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===hero.team&&unit.role==="melee");
    Object.assign(creep,worldPoint(-1100,832),{hp:creep.maxHp,order:{type:"hold"},idleAggro:false});
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    sync();
    return clickable(field.dynamic.get(creep.id));
  },
  views(){
    const hero=stream.state.hero(0);
    return {hidden:hero.hidden===true,active:Boolean(hero.skillState?.lifestealer?.infest),visible:world.hero?.instance.visible??false,commands:Array.from(document.querySelectorAll("[data-command]"),b=>b.dataset.command),skills:hero.skills};
  },
  pan(actor,moved){
    center(-845,832);
    stream.state.emit("glimpseReturn",{ownerActor:actor,target:actor+1,x:500,y:500,moved});
    sync();
    return [...world.cameraTarget];
  },
  teleport(actor,minimumDistance){
    center(-845,832);
    const x=Math.round(world.camera.position.x),y=Math.round(world.camera.position.y);
    stream.state.emit("cameraPan",{audienceActor:actor,x:x+1450,y,minimumDistance});
    sync();
    return {camera:[...world.cameraTarget],target:[x+1450,y]};
  }
};
await import("../web/client.mjs");
