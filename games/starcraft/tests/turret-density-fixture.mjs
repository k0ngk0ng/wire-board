import {BroodWarMatch} from "../shared/match.mjs";

export function createTurretDensityFixture(map,matchType=BroodWarMatch){
 const game=new matchType(map,{races:Array(8).fill("terran"),automated:Array(8).fill(true)}),units=[],initialCount=game.objects.length;
 for(const player of game.players){player.minerals=50000;player.gas=10000;player.upgrades["siege-mode"]=1;}
 for(let index=0;game.objects.length<1000;index++){const actor=index%8,start=map.starts[actor],point=game.findFree(start.x,start.y),kind=["goliath","siege-tank","siege-tank-deployed"][Math.floor(index/8)%3];units.push(game.add(kind,actor,point.x,point.y,{heading:index%32}));}
 if(game.objects.length!==1000||units.length!==1000-initialCount||units.length<700)throw Error("Invalid independent turret workload");game.updateVisibility();return {game,units};
}
