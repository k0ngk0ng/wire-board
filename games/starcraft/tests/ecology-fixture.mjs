import {BroodWarMatch} from "../shared/match.mjs";
import {tileSize} from "../shared/catalog.mjs";

export function ecologyFixture(map,race="zerg"){
 const terrain=structuredClone(map),size=map.width*map.height;terrain.walk=Array(size).fill(1);terrain.build=Array(size).fill(1);terrain.creepEligible=Array(size).fill(1);terrain.initialCreep=Array(size).fill(0);terrain.resources=[];terrain.geysers=[];
 const game=new BroodWarMatch(terrain,{races:[race,"terran"]}),point={x:64*tileSize,y:48*tileSize+tileSize/2};game.players[0].minerals=100000;game.players[0].gas=100000;
 return {game,point,terrain};
}
