import assert from "node:assert/strict";
import {initializeAnimation} from "../shared/animation.mjs";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

export function createRosterFixture(map,race,requireBuild=false){
 const game=new BroodWarMatch(map,{races:[race,"terran"]}),sources={};game.players[0].minerals=5000;game.players[0].gas=5000;
 function building(kind){
  let point=game.findBuildSite(0,kind);
  if(!point&&catalog[kind].requiresPower){building("pylon");point=game.findBuildSite(0,kind);}
  assert(point,"No fixture building site "+kind);const unit=game.add(kind,0,point.x,point.y);game.updateVisibility();sources[kind]=unit.id;return unit;
 }
 function addon(parent,kind){
  const spec=catalog[kind],x=parent.x+(catalog[parent.kind].w+spec.w)*tileSize/2,y=parent.y+(catalog[parent.kind].h-spec.h)*tileSize/2;assert(game.canBuild(0,kind,x,y),"No fixture addon site "+kind);
  const unit=game.add(kind,0,x,y,{parent:parent.id});parent.addon=unit.id;sources[kind]=unit.id;game.updateVisibility();return unit;
 }
 if(race==="terran"){
  for(let index=0;index<3;index++)building("supply-depot");building("barracks");building("academy");building("factory");const starport=building("starport");addon(starport,"control-tower");const first=building("science-facility");addon(first,"physics-lab");const second=building("science-facility");addon(second,"covert-ops");building("armory");
 }else if(race==="protoss"){
  building("pylon");building("pylon");building("gateway");building("cybernetics-core");building("citadel-of-adun");building("templar-archives");building("stargate");building("robotics-facility");building("observatory");
 }else{
  const base=game.owned(0,"hatchery")[0];base.kind="hive";initializeAnimation(game,base);base.hp=catalog.hive.hp*fixedScale;sources.hive=base.id;game.generation++;
  game.add("overlord",0,base.x+3*tileSize,base.y);game.add("overlord",0,base.x+3*tileSize,base.y-tileSize);game.updateVisibility();building("spawning-pool");building("hydralisk-den");const spire=building("spire");spire.kind="greater-spire";initializeAnimation(game,spire);spire.hp=catalog["greater-spire"].hp*fixedScale;game.generation++;building("ultralisk-cavern");
 }
 const anchor=createFormationFixture(map,["marine"],requireBuild).units[0],fight={x:anchor.x+8*tileSize,y:anchor.y+3*tileSize},parking={x:fight.x-4*tileSize,y:fight.y};
 const enemies=[game.add(race==="zerg"?"marine":"wraith",1,fight.x,fight.y,{order:{type:"hold"},cooldown:100000}),game.add(race==="zerg"?"marine":"wraith",1,fight.x+(race==="zerg"?2:1)*tileSize,fight.y,{order:{type:"hold"},cooldown:100000})];
 game.add("observer",0,fight.x,fight.y-2*tileSize);game.updateVisibility();return {game,sources,fight,parking,enemies};
}
