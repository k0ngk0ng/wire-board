import assert from "node:assert/strict";
import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

export function createOperationsFixture(map,race){
 const {game,sources,fight,enemies}=createRosterFixture(map,race),units={},targets={};for(const enemy of enemies)game.destroy(enemy);game.players[0].minerals=10000;game.players[0].gas=10000;
 function add(kind,dx,dy,actor=0,extra={}){const center={x:fight.x+dx*tileSize,y:fight.y+dy*tileSize},point=catalog[kind].building?game.snapBuild(kind,center.x,center.y):catalog[kind].flying?center:game.findFree(center.x,center.y),unit=game.add(kind,actor,point.x,point.y,{order:{type:"hold"},cooldown:100000,...extra});units[kind]=unit.id;return unit;}
 function addon(parent,kind){const spec=catalog[kind],x=parent.x+(catalog[parent.kind].w+spec.w)*tileSize/2,y=parent.y+(catalog[parent.kind].h-spec.h)*tileSize/2;assert(game.canBuild(0,kind,x,y),kind);const unit=game.add(kind,0,x,y,{parent:parent.id});parent.addon=unit.id;sources[kind]=unit.id;return unit;}
 let exitPoint=null;
 if(race==="terran"){
  addon(game.get(sources.factory),"machine-shop");addon(game.owned(0,"command-center")[0],"nuclear-silo");add("vulture",-8,-4);add("ghost",-8,3);targets.ground=add("siege-tank",1,-4,1).id;targets.building=add("command-center",3,2,1).id;const target=game.get(targets.building);game.add("observer",0,target.x+9*tileSize,target.y);
 }else{
  add("hive",-8,6);add("nydus-canal",-5,5);add("hydralisk",-6,2);add("queen",-5,-3);targets.building=add("command-center",3,-1,1,{hp:500*fixedScale}).id;game.updateVisibility();exitPoint=game.findBuildSite(0,"nydus-canal");assert(exitPoint);
 }
 game.updateVisibility();return {game,sources,units,targets,exitPoint};
}
