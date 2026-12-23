import assert from "node:assert/strict";
import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";
import {researchCatalog} from "../shared/research.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

export function createArcaneFixture(map,race){
 const {game,sources,fight}=createRosterFixture(map,race),units={},targets={};game.players[0].minerals=10000;game.players[0].gas=10000;
 function building(kind){let site=game.findBuildSite(0,kind);if(!site&&catalog[kind].requiresPower){building("pylon");site=game.findBuildSite(0,kind);}assert(site,kind);const unit=game.add(kind,0,site.x,site.y);sources[kind]=unit.id;game.updateVisibility();return unit;}
 if(race==="protoss"){building("pylon");building("pylon");building("arbiter-tribunal");}
 else{building("queens-nest");building("defiler-mound");}
 const definitions=race==="protoss"?[["templar","high-templar",-6,-4],["second","high-templar",-4,-4],["dark","dark-templar",-6,-2],["other","dark-templar",-4,-2],["archon","dark-archon",-2,-4],["arbiter","arbiter",-6,-8],["corsair","corsair",-2,-8],["ally","marine",-2,-2]]:[["queen","queen",-6,-8],["defiler","defiler",-6,-4],["food","zergling",-5,-4]];
 for(const [key,kind,dx,dy]of definitions){const point=catalog[kind].flying?{x:fight.x+dx*tileSize,y:fight.y+dy*tileSize}:game.findFree(fight.x+dx*tileSize,fight.y+dy*tileSize),unit=game.add(kind,0,point.x,point.y,{energy:200*fixedScale,cooldown:100000,order:{type:"hold"}});units[key]=unit.id;}
 for(const [key,kind,dx,dy]of [["tank","siege-tank",-2,2],["battlecruiser","battlecruiser",4,2],["marine","marine",2,2],["dragoon","dragoon",0,2]]){const unit=game.add(kind,1,fight.x+dx*tileSize,fight.y+dy*tileSize,{energy:200*fixedScale,cooldown:100000,order:{type:"hold"}});targets[key]=unit.id;}
 for(const [kind,spec]of Object.entries(researchCatalog))if(spec.type==="technology")game.players[0].upgrades[kind]=1;
 game.updateVisibility();return {game,sources,units,targets};
}
