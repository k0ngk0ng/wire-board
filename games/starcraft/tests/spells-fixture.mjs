import {catalog,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

export function createSpellsFixture(map){
 const {game,sources,fight}=createRosterFixture(map,"terran"),units={};
 for(const old of game.objects)if(old.actor>=0&&!catalog[old.kind].building){old.cooldown=100000;old.order={type:"hold"};}
 for(const kind of ["medic","science-vessel","ghost","battlecruiser","marine"]){const offsets={medic:[-6,-4],"science-vessel":[-6,-8],ghost:[-4,-4],battlecruiser:[2,-8],marine:[-2,-4]},[dx,dy]=offsets[kind],point=game.findFree(fight.x+dx*tileSize,fight.y+dy*tileSize);units[kind]=game.add(kind,0,point.x,point.y,{energy:200*fixedScale,cooldown:100000,order:{type:"hold"}}).id;}
 const site=game.findBuildSite(0,"command-center"),parent=game.add("command-center",0,site.x,site.y),spec=catalog["comsat-station"],comsat=game.add("comsat-station",0,parent.x+(catalog[parent.kind].w+spec.w)*tileSize/2,parent.y+(catalog[parent.kind].h-spec.h)*tileSize/2,{parent:parent.id,energy:200*fixedScale});parent.addon=comsat.id;units["comsat-station"]=comsat.id;
 const targets={};
 for(const [index,kind]of ["wraith","dragoon","ultralisk","battlecruiser","observer"].entries()){const unit=game.add(kind,1,fight.x+(index-2)*2*tileSize,fight.y+tileSize,{cooldown:100000,order:{type:"hold"},energy:200*fixedScale});targets[kind]=unit.id;}
 const hidden=game.add("dark-templar",1,90*tileSize,70*tileSize,{order:{type:"hold"},cooldown:100000});targets.hidden=hidden.id;
 for(const kind of ["stim-packs","lockdown","emp-shockwave","irradiate","yamato-gun","restoration","optical-flare"])game.players[0].upgrades[kind]=1;
 game.updateVisibility();return {game,sources,units,targets,scan:{x:hidden.x,y:hidden.y}};
}
