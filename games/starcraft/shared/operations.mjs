import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,squareDistance,isHidden,clampInteger,isFlying} from "./catalog.mjs";
import {rectangleDistance,unitVisible,sightRange} from "./abilities.mjs";
import {hostile} from "./diplomacy.mjs";
import {upgradeLevel} from "./research.mjs";
import {terrainFree} from "./pathing.mjs";
import {launchAttack} from "./combat.mjs";
import {underField} from "./areas.mjs";
import data from "./spell-data.json" with {type:"json"};

function validPoint(game,point){return Number.isSafeInteger(point.x)&&Number.isSafeInteger(point.y)&&point.x>=0&&point.y>=0&&point.x<game.map.width*tileSize&&point.y<game.map.height*tileSize;}
function finish(unit){unit.order=unit.orders.shift()??{type:"stop"};unit.path=[];unit.casting=null;unit.operationPose=null;}
export function canInfest(game,target){return Boolean(target&&target.kind==="command-center"&&!target.remaining&&target.hp>0&&target.hp*2<catalog[target.kind].hp*fixedScale&&!target.stasisTicks);}
export function operationSpell(game,units,input){
 if(input.kind==="spider-mines"){
  if(!validPoint(game,input)||!terrainFree(game.map,input.x,input.y)||game.blockedTiles()[Math.floor(input.y/tileSize)*game.map.width+Math.floor(input.x/tileSize)]||units.some(unit=>unit.kind!=="vulture"||unit.hallucination||!unit.mines||!upgradeLevel(game,unit.actor,"spider-mines")))return false;
 }else if(input.kind==="infestation"){
  const target=game.get(input.target);if(!canInfest(game,target)||target.infestingQueen||units.some(unit=>unit.kind!=="queen"||unit.hallucination||!unitVisible(game,unit.actor,target)))return false;
 }else return false;
 for(const unit of units)game.setOrder(unit,{type:"cast",kind:input.kind,target:input.target,x:input.x,y:input.y},Boolean(input.queue));return true;
}
export function advanceOperationOrder(game,unit){
 const order=unit.order;
 if(unit.kind==="infested-terran"){
  if(!order||["hold","stop"].includes(order.type)){if(unit.orders.length)finish(unit);return true;}
  if(order.type==="attack-move"){if(squareDistance(unit,order)<=(4*fixedScale)**2||game.move(unit,order)){launchAttack(game,unit,{x:unit.x,y:unit.y},catalog[unit.kind].groundWeapon);game.destroy(unit);}return true;}
 }
 if(order?.type==="cast"&&order.kind==="spider-mines"){
  if(!unit.mines||!upgradeLevel(game,unit.actor,"spider-mines")||!terrainFree(game.map,order.x,order.y)){finish(unit);return true;}
  if(squareDistance(unit,order)>(20*fixedScale)**2){game.move(unit,order);return true;}
  const box=catalog["spider-mine"].bounds,x=clampInteger(order.x,box.left,game.map.width*tileSize-box.right-1),y=clampInteger(order.y,box.top,game.map.height*tileSize-box.bottom-1),mine=game.add("spider-mine",unit.actor,x,y,{heading:unit.heading});unit.mines--;finish(unit);appendEvent(game,{type:"mine-placed",frame:game.frame,actor:unit.actor,source:unit.id,id:mine.id});return true;
 }
 if(order?.type==="cast"&&order.kind==="infestation"){
  const target=game.get(order.target);if(!canInfest(game,target)||target.infestingQueen||!unitVisible(game,unit.actor,target)){finish(unit);return true;}
  if(!game.move(unit,target))return true;
  unit.infesterHost=target.id;unit.infesterUntil=game.frame+60;unit.path=[];target.infestingQueen=unit.id;target.infestingAt=game.frame+4;target.order={type:"stop"};target.orders=[];target.path=[];game.generation++;appendEvent(game,{type:"infestation-start",frame:game.frame,actor:unit.actor,source:unit.id,target:target.id});return true;
 }
 if(order?.type==="nydus-enter"){
  const entry=game.get(order.target);if(!canEnterNydus(game,unit,entry)){finish(unit);return true;}
  if(rectangleDistance(unit,entry)>(16*fixedScale)**2){game.move(unit,entry);return true;}
  const exit=game.get(entry.nydusExit),point=game.landing(exit,unit);if(!point){unit.path=[];return true;}
  unit.x=point.x;unit.y=point.y;finish(unit);game.generation++;appendEvent(game,{type:"nydus-travel",frame:game.frame,actor:unit.actor,id:unit.id,entry:entry.id,exit:exit.id});game.updateVisibility();return true;
 }
 if(order?.type==="nuclear-strike"){
  const target=game.get(order.target),goal=target??order;if(!validPoint(game,goal)||order.target&&!target){finish(unit);return true;}
  if(squareDistance(unit,goal)>(sightRange(game,unit)*tileSize)**2){game.move(unit,goal);return true;}
  const silo=game.owned(unit.actor,"nuclear-silo").find(building=>!building.remaining&&game.get(building.nuke)?.nukePhase==="ready"),missile=game.get(silo?.nuke);if(!missile){finish(unit);return true;}
  silo.nuke=null;Object.assign(missile,{docked:false,nukeSilo:null,nukeGhost:unit.id,nukePhase:"ascent",nukeTarget:{x:goal.x,y:goal.y},nukeUntil:game.frame+90,path:[],nukeWarningAt:game.frame+45});unit.nukeMissile=missile.id;unit.operationPose={kind:"ghostPaint",start:game.frame};unit.path=[];unit.order={type:"nuke-track"};game.generation++;appendEvent(game,{type:"nuclear-launched",frame:game.frame,actor:unit.actor,source:unit.id,id:missile.id,x:goal.x,y:goal.y});game.updateVisibility();return true;
 }
 return order?.type==="nuke-track";
}
function mineTarget(game,unit,target){return target.hp>0&&target.id!==unit.id&&hostile(game,unit.actor,target.actor)&&!isHidden(target)&&!target.burrowed&&!target.stasisTicks&&!catalog[target.kind].invincible&&!isFlying(target)&&!catalog[target.kind].building&&catalog[target.kind].hoverClass!==193;}
function burrowMine(game,unit){unit.minePhase="burrowing";unit.mineAt=game.frame+data.operations.mineBurrow.delay;unit.operationPose={kind:"mineBurrow",start:game.frame};unit.path=[];game.generation++;}
function advanceMine(game,unit){
 if(unit.minePhase==="arming"){if(game.frame>=unit.mineAt)burrowMine(game,unit);return;}
 if(unit.minePhase==="burrowing"){if(game.frame>=unit.mineAt){unit.minePhase="armed";unit.burrowed=true;unit.cloaked=true;unit.operationPose=null;game.generation++;}return;}
 if(unit.minePhase==="armed"){
  if(underField(game,unit,"disruption-web"))return;
  const target=game.objects.filter(target=>mineTarget(game,unit,target)&&rectangleDistance(unit,target)<=(catalog[unit.kind].seek*tileSize)**2).sort((a,b)=>rectangleDistance(unit,a)-rectangleDistance(unit,b)||a.id-b.id)[0];if(!target)return;
  unit.mineTarget=target.id;unit.minePhase="unburrowing";unit.mineAt=game.frame+data.operations.mineUnburrow.delay;unit.operationPose={kind:"mineUnburrow",start:game.frame};return;
 }
 if(unit.minePhase==="unburrowing"){if(game.frame>=unit.mineAt){unit.minePhase="chase";unit.burrowed=false;unit.cloaked=false;unit.operationPose=null;unit.path=[];game.generation++;}return;}
 const target=game.get(unit.mineTarget);if(!target||!mineTarget(game,unit,target)||rectangleDistance(unit,target)>(576*fixedScale)**2){burrowMine(game,unit);return;}
 if(rectangleDistance(unit,target)<=(30*fixedScale)**2){launchAttack(game,unit,{x:unit.x,y:unit.y},catalog[unit.kind].groundWeapon);game.destroy(unit);return;}
 if(game.move(unit,target))burrowMine(game,unit);
}
function releaseQueen(game,unit){unit.infesterHost=null;unit.infesterUntil=null;finish(unit);game.generation++;appendEvent(game,{type:"infestation-return",frame:game.frame,actor:unit.actor,id:unit.id});}
export function abandonAddon(game,unit){
 const addon=game.get(unit.addon);unit.addon=null;if(!addon)return;
 const player=game.players[addon.actor];addon.parent=null;
 if(addon.remaining){if(player){player.minerals+=Math.floor(catalog[addon.kind].minerals*3/4);player.gas+=Math.floor(catalog[addon.kind].gas*3/4);}game.destroy(addon);return;}
 if(player){for(const entry of addon.queue){player.minerals+=catalog[entry.kind].minerals;player.gas+=catalog[entry.kind].gas;}if(addon.research){player.minerals+=addon.research.minerals;player.gas+=addon.research.gas;}}
 addon.actor=-1;addon.neutralStructure=true;addon.queue=[];addon.research=null;addon.order={type:"stop"};addon.orders=[];addon.path=[];game.generation++;appendEvent(game,{type:"addon-abandoned",frame:game.frame,id:addon.id});
}
function advanceInfestation(game,host){
 const queen=game.get(host.infestingQueen);if(!queen||!canInfest(game,host)){host.infestingQueen=null;host.infestingAt=null;if(queen)releaseQueen(game,queen);return;}
 if(game.frame<host.infestingAt)return;
 const previous=host.actor;abandonAddon(game,host);
 for(const entry of host.queue){game.players[queen.actor].minerals+=catalog[entry.kind].minerals;game.players[queen.actor].gas+=catalog[entry.kind].gas;}
 Object.assign(host,{kind:"infested-command-center",actor:queen.actor,hp:catalog["infested-command-center"].hp*fixedScale,shields:0,queue:[],research:null,infestingQueen:null,infestingAt:null,remaining:0,order:{type:"stop"},orders:[],path:[]});game.generation++;appendEvent(game,{type:"infested",frame:game.frame,actor:queen.actor,previous,source:queen.id,id:host.id});game.updateVisibility();
}
export function canEnterNydus(game,unit,entry){const exit=game.get(entry?.nydusExit);return Boolean(unit&&entry&&exit&&unit.hp>0&&entry.kind==="nydus-canal"&&exit.kind==="nydus-canal"&&!entry.remaining&&!exit.remaining&&unit.actor===entry.actor&&entry.actor===exit.actor&&!isHidden(unit)&&!unit.hallucination&&!unit.remaining&&!unit.burrowed&&!unit.summon&&!isFlying(unit)&&!catalog[unit.kind].building&&catalog[unit.kind].race==="zerg"&&catalog[unit.kind].speed);}
export function issueNydus(game,units,input){
 if(input.type==="nydus-enter"){
  const entry=game.get(input.target);if(units.some(unit=>!canEnterNydus(game,unit,entry)))return false;for(const unit of units)game.setOrder(unit,{type:"nydus-enter",target:entry.id},Boolean(input.queue));return true;
 }
 const entry=units[0];if(units.length!==1||entry.kind!=="nydus-canal"||entry.remaining||game.get(entry.nydusExit)||!validPoint(game,input)||!game.canBuild(entry.actor,"nydus-canal",input.x,input.y,true))return false;
 const exit=game.add("nydus-canal",entry.actor,input.x,input.y,{remaining:catalog["nydus-canal"].time,started:true,hp:Math.floor(catalog["nydus-canal"].hp*fixedScale/10),freeNydusExit:true,nydusExit:entry.id});entry.nydusExit=exit.id;appendEvent(game,{type:"nydus-exit",frame:game.frame,actor:entry.actor,id:exit.id,entry:entry.id});game.updateVisibility();return true;
}
export function issueNuclear(game,units,input){
 if(units.length!==1||units[0].kind!=="ghost"||units[0].hallucination||!validPoint(game,input)||!game.owned(units[0].actor,"nuclear-silo").some(silo=>!silo.remaining&&game.get(silo.nuke)?.nukePhase==="ready"))return false;
 if(input.target){const target=game.get(input.target);if(!target||!unitVisible(game,units[0].actor,target))return false;}
 game.setOrder(units[0],{type:"nuclear-strike",x:input.x,y:input.y,target:input.target},Boolean(input.queue));return true;
}
export function cancelNuclear(game,ghost){const missile=game.get(ghost.nukeMissile);ghost.nukeMissile=null;ghost.operationPose=null;if(missile&&!["descent","impact"].includes(missile.nukePhase))game.destroy(missile);}
function advanceNuke(game,missile){
 if(missile.nukePhase==="ready"){const silo=game.get(missile.nukeSilo);if(!silo){game.destroy(missile);return;}missile.x=silo.x;missile.y=silo.y;return;}
 const ghost=game.get(missile.nukeGhost);
 if(!["descent","impact"].includes(missile.nukePhase)&&(!ghost||ghost.nukeMissile!==missile.id)){game.destroy(missile);return;}
 if(missile.nukePhase==="ascent"){
  const reached=game.move(missile,{x:missile.x,y:catalog[missile.kind].bounds.top});if((reached||game.frame>=missile.nukeWarningAt)&&!missile.nukeWarned){missile.nukeWarned=true;appendEvent(game,{type:"nuclear-warning",frame:game.frame,actor:missile.actor,id:missile.id});}
  if(reached||game.frame>=missile.nukeUntil){missile.nukePhase="warp";missile.nukeUntil=game.frame+data.operations.nukeWarp.signals.find(signal=>signal.value&2).at;missile.path=[];game.generation++;}return;
 }
 if(missile.nukePhase==="warp"){
  if(game.frame<missile.nukeUntil)return;
  missile.nukePhase="descent";missile.x=missile.nukeTarget.x;missile.y=Math.max(catalog[missile.kind].bounds.top,missile.nukeTarget.y-320*fixedScale);missile.path=[];if(ghost){ghost.nukeMissile=null;finish(ghost);}game.generation++;game.updateVisibility();return;
 }
 if(missile.nukePhase==="descent"){
  if(squareDistance(missile,missile.nukeTarget)>(10*fixedScale)**2){game.move(missile,missile.nukeTarget);return;}
  missile.nukePhase="impact";launchAttack(game,missile,{x:missile.x,y:missile.y},data.weapons[31]);game.destroy(missile);
 }
}
export function advanceOperationUnit(game,unit){
 if(unit.infestingQueen){advanceInfestation(game,unit);return true;}
 if(unit.infesterHost){const host=game.get(unit.infesterHost);if(!host||game.frame>=unit.infesterUntil)releaseQueen(game,unit);return true;}
 if(unit.kind==="spider-mine"){advanceMine(game,unit);return true;}
 if(unit.kind==="nuclear-missile"){advanceNuke(game,unit);return true;}
 return false;
}
export function destroyOperationLinks(game,unit){
 if(unit.addon)abandonAddon(game,unit);
 if(unit.nukeMissile)cancelNuclear(game,unit);
 const missile=game.get(unit.nuke);if(missile)game.destroy(missile);unit.nuke=null;
 if(unit.nukeSilo){const silo=game.get(unit.nukeSilo);if(silo?.nuke===unit.id)silo.nuke=null;}
 if(unit.nukeGhost){const ghost=game.get(unit.nukeGhost);if(ghost?.nukeMissile===unit.id){ghost.nukeMissile=null;finish(ghost);}}
 const exit=game.get(unit.nydusExit);unit.nydusExit=null;if(exit){exit.nydusExit=null;game.destroy(exit);}
 const queen=game.get(unit.infestingQueen);if(queen)releaseQueen(game,queen);
 if(unit.infesterHost){const host=game.get(unit.infesterHost);if(host?.infestingQueen===unit.id){host.infestingQueen=null;host.infestingAt=null;}}
}
