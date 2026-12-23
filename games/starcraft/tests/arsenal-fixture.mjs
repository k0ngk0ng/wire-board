import assert from "node:assert/strict";
import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

export function createArsenalFixture(map){
 const {game,sources,fight,enemies}=createRosterFixture(map,"protoss",true),units={},targets={};game.players[0].minerals=10000;game.players[0].gas=10000;for(const enemy of enemies)game.destroy(enemy);
 function building(kind){let site=game.findBuildSite(0,kind);if(!site&&catalog[kind].requiresPower){building("pylon");site=game.findBuildSite(0,kind);}assert(site,kind);const unit=game.add(kind,0,site.x,site.y);sources[kind]=unit.id;game.updateVisibility();return unit;}
 building("pylon");building("pylon");building("fleet-beacon");building("robotics-support-bay");
 for(const [kind,dx,dy]of [["carrier",-9,-6],["reaver",-9,-1],["shuttle",-11,-1]]){const position=catalog[kind].flying?{x:fight.x+dx*tileSize,y:fight.y+dy*tileSize}:game.findFree(fight.x+dx*tileSize,fight.y+dy*tileSize),unit=game.add(kind,0,position.x,position.y,{order:{type:"hold"}});units[kind]=unit.id;}
 game.get(units.reaver).shields=0;
 function forwardBuilding(kind,center){for(let radius=0;radius<=6;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){const site=game.snapBuild(kind,center.x+dx*tileSize,center.y+dy*tileSize);if(!game.canBuild(0,kind,site.x,site.y))continue;const unit=game.add(kind,0,site.x,site.y);game.updateVisibility();return unit;}assert.fail("No battle fixture site "+kind);}
 forwardBuilding("pylon",{x:fight.x-11*tileSize,y:fight.y+3*tileSize});units.battery=forwardBuilding("shield-battery",{x:fight.x-9*tileSize,y:fight.y+3*tileSize}).id;
 targets.ground=game.add("command-center",1,fight.x+3*tileSize,fight.y,{order:{type:"hold"},cooldown:100000}).id;targets.air=game.add("battlecruiser",1,fight.x+3*tileSize,fight.y-3*tileSize,{order:{type:"hold"},cooldown:100000}).id;
 game.updateVisibility();return {game,sources,units,targets};
}
