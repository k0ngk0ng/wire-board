import {DotaMatch} from "../shared/match.mjs";
import {heroes,worldPoint} from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {Battlefield} from "../web/battlefield.mjs";
import {OperationStream} from "../web/synchronization.mjs";

let field,stream;
const prepare=Battlefield.prototype.prepare,install=OperationStream.prototype.installCheckpoint;
Battlefield.prototype.prepare=function(){
  field=this;
  return prepare.call(this);
};
OperationStream.prototype.installCheckpoint=function(packet) {
  stream=this;
  const original=packet.state;
  if(original.phase==="picking"&&original.frame===1&&original.sequences[1]===1) {
    const match=new DotaMatch(this.grid,this.data,"duel",{playerTeams:[0,1,0]});
    match.round=original.round;
    for(const [actor,key] of [[1,"sniper"],[2,"lina"]]) {
      const op=decodeOperation(encodeOperation({actor,type:"pick",arg:heroes.indexOf(key),frame:1,sequence:1}));
      if(!match.apply(op))throw Error("Unable to seat "+key);
    }
    match.advance();
    packet={...packet,state:match.checkpoint()};
  }
  return install.call(this,packet);
};

function arrangeTeam(){
  const result=window.registeredEffects.arrange();
  const match=stream.state,ally=match.hero(2);
  Object.assign(ally,worldPoint(-500,832),{level:16,idleAggro:false,order:{type:"hold"},hp:70000,maxHp:200000});
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  field.lastFrame=-1;
  stream.onChange(match,match);
  return {...result,ally:ally.id};
}

function measurePing(){
  const match=stream.state,view=field.minimapView,ctx=field.minimap.getContext("2d");
  const sample=(team,observer=false)=>{
    const pixels=showPings=>{
      view.draw(match,team,{observer,showPings,showViewport:false});
      return ctx.getImageData(0,0,256,256).data;
    };
    const before=pixels(false),after=pixels(true);
    let red=0,other=0;
    for(let index=0;index<before.length;index+=4) {
      if(after[index]>before[index])red++;
      if(before[index+1]!==after[index+1]||before[index+2]!==after[index+2])other++;
    }
    return {red,other,pings:view.inspect().pings};
  };
  const before=match.checksum();
  const result=[sample(0),sample(1),sample(0,true)];
  view.draw(match,0);
  if(before!==match.checksum())throw Error("Minimap mutated match");
  return result;
}

function inspectTeam(){
  const match=stream.state,hero=match.hero(0),egg=match.units.get(hero.skillState.phoenix?.egg?.unit);
  return {x:hero.x,y:hero.y,hp:hero.hp,hidden:Boolean(hero.hidden),selection:window.dota.inspect().selection,
    camera:[...field.world.cameraTarget],moving:hero.skillState.phoenix?.ray?.moving,egg:egg?{key:egg.key,hp:egg.hp,id:egg.id}:null,
    charge:Boolean(hero.skillState.wisp?.charge),mode:hero.skillState.wisp?.spirits?.mode,frame:match.frame,
    events:match.events.filter(item=>["selectUnit","cameraPan","supernovaRebirth","relocateTrip"].includes(item.kind))};
}

function teamAim(id) {
  const object=field.dynamic.get(id),world=field.world;
  const box=object.hitBox??object.instance.nativeBounds;
  for(const height of [(box.min.z+box.max.z)*object.scale/2,70,35,90]) {
    const projected=world.project(object,height);
    for(const dy of [0,-5,5,-15,15])for(const dx of [0,-5,5]) {
      const client=world.clientPoint(projected[0]+dx,projected[1]+dy);
      const x=Math.round(client.x),y=Math.round(client.y),logical=world.framePoint(x,y);
      if(document.elementFromPoint(x,y)===world.canvas&&world.pick(logical.x,logical.y)===object)return [x,y];
    }
  }
  throw Error("Unable to select team mate");
}

await import("./registered_hero_effects_scene.mjs");
Object.assign(window.registeredEffects,{arrangeTeam,teamAim,inspectTeam,measurePing});
