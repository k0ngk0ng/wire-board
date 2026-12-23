import {createFormationFixture} from "./formation-fixture.mjs";
import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";

export function maintenanceFixture(map,kind="supply-depot",count=1){
 const {game,units}=createFormationFixture(map,Array(count).fill("scv")),origin=units[0],site=catalog[kind].building?game.snapBuild(kind,origin.x+5*tileSize,origin.y):{x:origin.x+5*tileSize,y:origin.y},target=game.add(kind,0,site.x,site.y,{hp:Math.floor(catalog[kind].hp*fixedScale/2),order:{type:"hold"},cooldown:100000});
 for(const [index,worker]of units.entries()){worker.x=target.x-catalog[kind].bounds.left-catalog.scv.bounds.right-5*fixedScale;worker.y=target.y+index*fixedScale;}
 game.players[0].minerals=10000;game.players[0].gas=10000;game.updateVisibility();return {game,workers:units,target};
}
