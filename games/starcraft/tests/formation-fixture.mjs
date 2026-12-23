import assert from "node:assert/strict";
import {BroodWarMatch} from "../shared/match.mjs";
import {tileSize,squareDistance} from "../shared/catalog.mjs";

export function createFormationFixture(map,kinds=Array(12).fill("marine"),requireBuild=false){
 const game=new BroodWarMatch(map),blocked=game.blockedTiles();let field;
 for(let y=16;y<map.height-30&&!field;y++)for(let x=16;x<map.width-30&&!field;x++){
  let free=true;for(let dy=0;dy<14;dy++)for(let dx=0;dx<14;dx++)if(!map.walk[(y+dy)*map.width+x+dx]||requireBuild&&!map.build[(y+dy)*map.width+x+dx]||blocked[(y+dy)*map.width+x+dx])free=false;
  const point={x:(x+7)*tileSize,y:(y+7)*tileSize};
  if(free&&!game.owned(1).some(o=>squareDistance(o,point)<(20*tileSize)**2)&&!game.owned(0).some(o=>squareDistance(o,point)<(12*tileSize)**2))field={x,y};
 }
 assert(field,"No open reference-map field for movement regression");
 game.players[0].minerals=100;
 for(let index=0;index<2;index++){const site=game.findBuildSite(0,"supply-depot");assert(site);game.add("supply-depot",0,site.x,site.y);}
 const units=kinds.map((kind,index)=>game.add(kind,0,(field.x+2+index%3)*tileSize+tileSize/2,(field.y+4+Math.floor(index/3))*tileSize+tileSize/2));
 const destination={x:(field.x+10)*tileSize+tileSize/2,y:(field.y+7)*tileSize+tileSize/2};game.updateVisibility();return {game,units,destination};
}
