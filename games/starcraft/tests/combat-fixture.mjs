import {BroodWarMatch} from "../shared/match.mjs";
import {fixedScale,tileSize} from "../shared/catalog.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

export function createCombatFixture(map,kind){
 const anchor=createFormationFixture(map,[kind]).units[0],race=kind==="mutalisk"?"zerg":"terran",game=new BroodWarMatch(map,{races:[race,"terran"]}),unit=game.add(kind,0,anchor.x,anchor.y),victims=[];
 const spawn=(type,actor,x,y)=>{const object=game.add(type,actor,x,y,{order:{type:"hold"},cooldown:10000});if(actor===1)victims.push(object);return object;};
 let main,ally;
 if(kind==="siege-tank-deployed"){
  main=spawn("siege-tank",1,unit.x+5*tileSize,unit.y);spawn("marine",1,main.x,main.y+tileSize);ally=spawn("marine",0,main.x,main.y-tileSize);
 }else if(kind==="firebat"){
  main=spawn("marine",1,unit.x+52*fixedScale,unit.y);spawn("marine",1,unit.x+80*fixedScale,unit.y);ally=spawn("marine",0,unit.x+80*fixedScale,unit.y-tileSize);
 }else{
  main=spawn("marine",1,unit.x+96*fixedScale,unit.y);spawn("wraith",1,unit.x+160*fixedScale,unit.y);spawn("marine",1,unit.x+160*fixedScale,unit.y+64*fixedScale);ally=spawn("marine",0,unit.x+128*fixedScale,unit.y-tileSize);
 }
 game.add("overlord",0,main.x,main.y-2*tileSize);game.updateVisibility();return {game,unit,main,ally,victims};
}
