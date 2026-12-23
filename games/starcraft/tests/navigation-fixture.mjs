import {catalog,tileSize} from "../shared/catalog.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

export function createNavigationFixture(map,race){
 const {game,sources,fight,enemies}=createRosterFixture(map,race,true),units={};for(const enemy of enemies)game.destroy(enemy);game.players[0].minerals=10000;game.players[0].gas=10000;
 function add(kind,dx,dy){const raw={x:fight.x+dx*tileSize,y:fight.y+dy*tileSize},point=catalog[kind].building?game.snapBuild(kind,raw.x,raw.y):catalog[kind].flying?raw:game.findFree(raw.x,raw.y),unit=game.add(kind,0,point.x,point.y,{order:{type:"hold"},cooldown:100000});units[kind]=unit.id;return unit;}
 const soldier=add(race==="terran"?"marine":race==="protoss"?"zealot":"hydralisk",-6,4),worker=add(race==="terran"?"scv":race==="protoss"?"probe":"drone",-2,4),rally={x:soldier.x,y:soldier.y+tileSize};let factory=null,shop=null,landing=null,origin=null;
 if(race==="terran"){
  factory=add("factory",-4,-4);const spec=catalog["machine-shop"],x=factory.x+(catalog.factory.w+spec.w)*tileSize/2,y=factory.y+(catalog.factory.h-spec.h)*tileSize/2;shop=game.add("machine-shop",0,x,y,{parent:factory.id});factory.addon=shop.id;origin={x:factory.x,y:factory.y};landing=game.snapBuild("factory",factory.x,factory.y+5*tileSize);
 }
 soldier.cooldown=0;game.updateVisibility();return {game,sources,units,soldier:soldier.id,worker:worker.id,rally,factory:factory?.id,shop:shop?.id,origin,landing};
}
