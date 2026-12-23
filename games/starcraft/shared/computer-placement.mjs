import {catalog,tileSize,isHidden,isFlying} from "./catalog.mjs";
import {footprint} from "./pathing.mjs";

const placements=new WeakMap();

function placementEntry(context){
 const game=context.game,map=game.map;let entry=placements.get(context);if(!entry||entry.generation!==game.generation){const occupied=new Uint8Array(map.width*map.height);for(const unit of game.objects)if(unit.hp>0&&!isHidden(unit)&&!isFlying(unit)&&(catalog[unit.kind].solid||unit.kind==="larva"||unit.kind==="egg")){const col=Math.floor(unit.x/tileSize),row=Math.floor(unit.y/tileSize);if(col>=0&&row>=0&&col<map.width&&row<map.height)occupied[row*map.width+col]=1;}entry={generation:game.generation,occupied,maps:new Map()};placements.set(context,entry);}return entry;
}
export function occupiedBuildArea(context,box){const entry=placementEntry(context),width=context.game.map.width;for(let row=box.top/tileSize;row<box.bottom/tileSize;row++)for(let col=box.left/tileSize;col<box.right/tileSize;col++)if(entry.occupied[row*width+col])return true;return false;}
export function canPlace(context,actor,kind,x,y){
 const spec=catalog[kind];if(!spec?.building)return false;if(spec.gasBuilding)return true;if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return false;const game=context.game,map=game.map,box=footprint({kind,x,y});if(box.left<0||box.top<0||box.right>map.width*tileSize||box.bottom>map.height*tileSize||box.left%tileSize||box.top%tileSize)return false;
 const entry=placementEntry(context);
 const mode=spec.race!=="zerg"?"dry":spec.requiresCreep?"creep":"any",key=actor+":"+mode,width=map.width+1;let prefix=entry.maps.get(key);if(!prefix){const seen=game.visibility[actor];if(!seen)return false;const blocked=game.blockedTiles();prefix=new Uint32Array(width*(map.height+1));for(let row=0;row<map.height;row++){let sum=0;for(let col=0;col<map.width;col++){const at=row*map.width+col,invalid=!seen.has(at)||!map.build[at]||blocked[at]||entry.occupied[at]||mode==="dry"&&game.ecology.creep[at]||mode==="creep"&&!game.ecology.creep[at];sum+=Number(Boolean(invalid));prefix[(row+1)*width+col+1]=prefix[row*width+col+1]+sum;}}entry.maps.set(key,prefix);}
 const left=box.left/tileSize,right=box.right/tileSize,top=box.top/tileSize,bottom=box.bottom/tileSize;return prefix[bottom*width+right]-prefix[bottom*width+left]-prefix[top*width+right]+prefix[top*width+left]===0;
}
