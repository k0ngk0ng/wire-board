import {catalog,tileSize,fixedScale,squareDistance,isFlying,isHidden,canMove,attackWeapon,clampInteger} from "./catalog.mjs";
import {spellCatalog,spellKnown} from "./spells.mjs";
import {sightRange,rectangleDistance} from "./abilities.mjs";
import {allied,hostile,visionMask} from "./diplomacy.mjs";
import {inArea,fieldContains} from "./areas.mjs";
import {canRecharge} from "./arsenal.mjs";
import {scoutDestination,groundConnected} from "./scouting.mjs";
import {terrainFree} from "./pathing.mjs";
import {assembleComputer} from "./computer-economy.mjs";
import {planningUnits} from "./computer-context.mjs";
import {groundComponent,groundScoutMap} from "./computer-navigation.mjs";
import spellData from "./spell-data.json" with {type:"json"};

const priorities={marine:["stim-packs"],firebat:["stim-packs"],vulture:["spider-mines"],ghost:["lockdown"],"science-vessel":["irradiate","emp-shockwave","defensive-matrix"],battlecruiser:["yamato-gun"],medic:["restoration","healing","optical-flare"],"comsat-station":["scanner-sweep"],queen:["infestation","spawn-broodlings","ensnare","parasite"],defiler:["consume","plague","dark-swarm"],"high-templar":["psionic-storm","hallucination"],arbiter:["stasis-field","recall"],corsair:["disruption-web"],"dark-archon":["mind-control","maelstrom","feedback"]};
function value(unit){const spec=catalog[unit.kind];return spec.minerals+2*spec.gas;}
function combatant(unit){const spec=catalog[unit.kind];return !spec.worker&&!spec.building&&!spec.fighter&&!spec.special&&Boolean(spec.damage||spec.fighterKind);}
function weapon(unit,target){const kind=catalog[unit.kind].fighterKind;return attackWeapon(kind?{kind}:unit,target);}
function sorted(origin,units){return units.slice().sort((a,b)=>value(b)-value(a)||squareDistance(a,origin)-squareDistance(b,origin)||a.id-b.id);}
function near(origin,units,radius){return units.filter(unit=>squareDistance(origin,unit)<=radius*radius);}
function supportUnit(unit){const spec=catalog[unit.kind];return !spec.worker&&!spec.building&&!spec.special&&!spec.fighter&&!combatant(unit)&&spec.speed>0;}
function safePoint(context,point,radius,predicate=()=>true){return !context.visible.some(unit=>allied(context.game,context.actor,unit.actor)&&!catalog[unit.kind].building&&predicate(unit)&&inArea(point,radius,unit));}
function inRange(context,source,spec,point){const range=spec.weapon?.range??sightRange(context.game,source)*tileSize;return spec.global||(point.kind?rectangleDistance(source,point):squareDistance(source,point))<=range*range;}
function statusBad(context,unit){return Boolean(unit.blind||unit.lockdownTicks||unit.irradiateTicks||unit.ensnareTicks||unit.plagueTicks||unit.maelstromTicks||unit.acidSpores?.length||unit.parasiteMask&~visionMask(context.game,context.actor));}
function scanDestination(context,source){
 const {game,actor}=context,map=game.map,original=()=>scoutDestination(map,game.explored[actor],actor,source,true);if(game.explored[actor].length!==map.width*map.height)return original();
 const opponents=game.players.filter(player=>!player.defeated&&hostile(game,actor,player.actor)).sort((a,b)=>(a.actor-actor+game.players.length)%game.players.length-(b.actor-actor+game.players.length)%game.players.length);if(!opponents.length)return original();
 const visited=game.tape.filter(command=>command.actor===actor&&command.type==="cast"&&command.kind==="scanner-sweep"&&Number.isSafeInteger(command.x)&&Number.isSafeInteger(command.y)),radius=spellData.scan.sight*tileSize;
 const choices=[],seen=new Set();for(const [dx,dy]of [[0,0],[8,0],[0,8],[-8,0],[0,-8],[8,8],[-8,8],[8,-8],[-8,-8]])for(const player of opponents){const start=map.starts[player.actor],x=clampInteger(Math.floor(start.x/(8*tileSize))*8*tileSize+(4+dx)*tileSize,0,map.width*tileSize-1),y=clampInteger(Math.floor(start.y/(8*tileSize))*8*tileSize+(4+dy)*tileSize,0,map.height*tileSize-1),key=x+":"+y;if(seen.has(key))continue;seen.add(key);const last=visited.reduce((frame,command)=>squareDistance(command,{x,y})<=radius*radius?Math.max(frame,command.frame):frame,-1);choices.push({x,y,last,index:choices.length});}
 choices.sort((a,b)=>a.last-b.last||a.index-b.index);return choices.length?{x:choices[0].x,y:choices[0].y}:original();
}
function choice(context,source,kind,enemies,friends){
 const {game,actor}=context,spec=spellCatalog[kind],nearby=sorted(source,enemies.filter(unit=>!unit.stasisTicks&&!catalog[unit.kind].invincible&&inRange(context,source,spec,unit))),units=nearby.filter(unit=>!catalog[unit.kind].building),friendly=friends.filter(unit=>unit.id!==source.id&&!catalog[unit.kind].building&&!unit.stasisTicks&&inRange(context,source,spec,unit));
 if(kind==="stim-packs")return source.stimTicks||source.hp<=20*fixedScale||!near(source,nearby,7*tileSize).some(unit=>weapon(source,unit))?null:{};
 if(kind==="scanner-sweep"){if(game.scans.some(scan=>scan.actor===actor&&scan.until>game.frame))return null;return scanDestination(context,source);}
 if(kind==="spider-mines"){if(!source.mines||!near(source,nearby,7*tileSize).some(unit=>!isFlying(unit)&&!catalog[unit.kind].worker)||context.own.some(unit=>unit.kind==="spider-mine"&&squareDistance(unit,source)<=(2*tileSize)**2)||!terrainFree(game.map,source.x,source.y)||game.blockedTiles()[Math.floor(source.y/tileSize)*game.map.width+Math.floor(source.x/tileSize)])return null;return {x:source.x,y:source.y};}
 if(kind==="infestation"){const target=nearby.find(unit=>unit.kind==="command-center"&&!unit.remaining&&unit.hp*2<catalog[unit.kind].hp*fixedScale&&!context.own.some(queen=>queen.infesterHost===unit.id));return target&&{target:target.id};}
 if(kind==="lockdown"){const target=units.find(unit=>catalog[unit.kind].mechanical&&!unit.lockdownTicks);return target&&{target:target.id};}
 if(kind==="irradiate"){const target=units.find(unit=>catalog[unit.kind].organic&&!unit.irradiateTicks&&safePoint(context,unit,2*tileSize));return target&&{target:target.id};}
 if(kind==="yamato-gun"){const target=nearby.find(unit=>unit.hp+unit.shields>=100*fixedScale);return target&&{target:target.id};}
 if(kind==="parasite"){const target=units.find(unit=>!(unit.parasiteMask&(1<<actor))&&(value(unit)>=100||catalog[unit.kind].worker));return target&&{target:target.id};}
 if(kind==="spawn-broodlings"){const target=units.find(unit=>!isFlying(unit)&&!catalog[unit.kind].robotic&&value(unit)>=100);return target&&{target:target.id};}
 if(kind==="feedback"){const target=units.find(unit=>catalog[unit.kind].hasEnergy);return target&&{target:target.id};}
 if(kind==="mind-control"){const target=units.find(unit=>!["larva","egg","lurker-egg","cocoon","spider-mine","interceptor","scarab","nuclear-missile"].includes(unit.kind)&&(value(unit)>=150||catalog[unit.kind].worker&&!context.own.some(own=>catalog[own.kind].worker&&catalog[own.kind].race===catalog[unit.kind].race)));return target&&{target:target.id};}
 if(kind==="optical-flare"){const target=units.find(unit=>!unit.blind);return target&&{target:target.id};}
 if(kind==="restoration"){const target=friendly.find(unit=>statusBad(context,unit));return target&&{target:target.id};}
 if(kind==="healing"){const target=friendly.filter(unit=>catalog[unit.kind].organic&&!isFlying(unit)&&unit.hp<catalog[unit.kind].hp*fixedScale).sort((a,b)=>a.hp*catalog[b.kind].hp-b.hp*catalog[a.kind].hp||a.id-b.id)[0];return target&&{target:target.id};}
 if(kind==="defensive-matrix"){const target=friendly.find(unit=>combatant(unit)&&!unit.matrixHp&&unit.hp<catalog[unit.kind].hp*fixedScale&&near(unit,nearby,8*tileSize).length);return target&&{target:target.id};}
 if(kind==="consume"){if(source.energy>=150*fixedScale)return null;const target=context.own.filter(unit=>["zergling","broodling"].includes(unit.kind)&&context.ready(unit)&&inRange(context,source,spec,unit)).sort((a,b)=>a.hp-b.hp||a.id-b.id)[0];return target&&{target:target.id};}
 if(kind==="hallucination"){const target=sorted(source,friendly.filter(unit=>combatant(unit)&&!unit.hallucination&&value(unit)>=100))[0];return target&&nearby.length?{target:target.id}:null;}
 if(kind==="recall"){if(!near(source,enemies,10*tileSize).length)return null;const target=context.own.filter(unit=>combatant(unit)&&context.ready(unit)&&!unit.burrowed&&squareDistance(unit,source)>(12*tileSize)**2&&!context.own.some(worker=>catalog[worker.kind].worker&&inArea(unit,64*fixedScale,worker))).sort((a,b)=>squareDistance(b,source)-squareDistance(a,source)||a.id-b.id)[0];return target&&{x:target.x,y:target.y};}
 if(kind==="dark-swarm"){const target=friendly.find(unit=>combatant(unit)&&!isFlying(unit)&&(catalog[unit.kind].groundWeapon?.range??0)<=2*tileSize&&near(unit,enemies,8*tileSize).some(enemy=>(catalog[enemy.kind].groundWeapon?.range??0)>2*tileSize));return target&&!game.fields.some(field=>field.actor===actor&&field.kind===kind&&fieldContains(field,target))?{x:target.x,y:target.y}:null;}
 const target=nearby.find(unit=>{
  if(!safePoint(context,unit,3*tileSize,ally=>kind==="emp-shockwave"?ally.shields>0||catalog[ally.kind].hasEnergy:kind==="disruption-web"?!isFlying(ally):true))return false;
  if(kind==="emp-shockwave")return unit.shields>0||catalog[unit.kind].hasEnergy;
  if(kind==="disruption-web")return !isFlying(unit)&&Boolean(catalog[unit.kind].damage)&&!game.fields.some(field=>field.actor===actor&&field.kind===kind&&fieldContains(field,unit));
  if(kind==="psionic-storm")return !unit.stormTicks&&(near(unit,units,3*tileSize).length>=2||value(unit)>=150);
  if(kind==="plague")return !unit.plagueTicks&&unit.hp>fixedScale&&(near(unit,units,3*tileSize).length>=2||value(unit)>=150);
  if(kind==="ensnare")return !unit.ensnareTicks&&near(unit,units,3*tileSize).length>=2;
  if(kind==="stasis-field")return !unit.stasisTicks&&(near(unit,units,3*tileSize).length>=2||value(unit)>=150);
  if(kind==="maelstrom")return catalog[unit.kind].organic&&!unit.maelstromTicks&&near(unit,units.filter(enemy=>catalog[enemy.kind].organic),3*tileSize).length>=2;
  return false;
 });return target&&{x:target.x,y:target.y};
}
function specialMovement(context,source,enemies){
 const {game,actor}=context,ground=enemies.filter(unit=>!isFlying(unit)&&!unit.stasisTicks&&!catalog[unit.kind].invincible),nearby=near(source,ground,12*tileSize),close=near(source,ground,2*tileSize);
 if(source.kind==="siege-tank"&&game.players[actor].upgrades["siege-mode"]&&nearby.length&&!close.length)return context.emit({type:"siege",units:[source.id]});
 if(source.kind==="siege-tank-deployed"&&(!nearby.length||close.length))return context.emit({type:"siege",units:[source.id]});
 if(source.kind==="lurker"){const wanted=near(source,ground,7*tileSize).length>0;if(Boolean(source.burrowed)!==wanted)return context.emit({type:"burrow",units:[source.id],enabled:wanted});}
 else if(source.burrowed&&game.players[actor].upgrades.burrowing)return context.emit({type:"burrow",units:[source.id],enabled:false});
 const tech=catalog[source.kind].cloakTech;if(tech&&game.players[actor].upgrades[tech]){const threatened=near(source,enemies,10*tileSize).length>0;if(!source.cloaked&&threatened&&source.energy>=100*fixedScale)return context.emit({type:"cloak",units:[source.id],enabled:true});if(source.cloaked&&!threatened&&source.energy<25*fixedScale)return context.emit({type:"cloak",units:[source.id],enabled:false});}
 return false;
}
function nuclear(context,source,enemies){
 if(source.kind!=="ghost"||!context.own.some(silo=>silo.kind==="nuclear-silo"&&!silo.remaining&&context.game.get(silo.nuke)?.nukePhase==="ready"))return false;const radius=sightRange(context.game,source)*tileSize,target=sorted(source,enemies).find(unit=>squareDistance(unit,source)<=radius*radius&&(catalog[unit.kind].building||near(unit,enemies,4*tileSize).length>=3)&&safePoint(context,unit,8*tileSize));return target?context.emit({type:"nuclear-strike",units:[source.id],x:target.x,y:target.y}):false;
}
function transportLanding(context,carrier,passenger,target){
 const origins=[...target?[target]:[],carrier,...context.own.filter(unit=>catalog[unit.kind].building&&!isFlying(unit)&&!unit.remaining).sort((a,b)=>squareDistance(a,carrier)-squareDistance(b,carrier)||a.id-b.id)];for(const origin of origins){const point=context.game.landing({...carrier,x:origin.x,y:origin.y},passenger);if(point)return point;}return null;
}
function transport(context,enemies,army){
 const {game}=context;
 for(const bunker of context.own.filter(unit=>catalog[unit.kind].garrison&&context.ready(unit)&&game.transportReady(unit))){const space=game.transportSpace(bunker),candidates=army.filter(unit=>context.ready(unit)&&game.canBoard(unit,bunker)&&!["attack","attack-move","patrol"].includes(unit.order?.type)&&squareDistance(unit,bunker)<=(8*tileSize)**2).sort((a,b)=>squareDistance(a,bunker)-squareDistance(b,bunker)||a.id-b.id),selected=[];let remaining=space.capacity-space.used-space.pending;for(const unit of candidates){const needed=catalog[unit.kind].spaceRequired;if(needed<=remaining){selected.push(unit);remaining-=needed;}if(!remaining)break;}if(selected.length&&context.emit({type:"load",units:selected.map(unit=>unit.id),target:bunker.id}))context.busy.add(bunker.id);}
 const target=sorted(army[0]??context.own[0],enemies)[0];
 for(const carrier of context.own.filter(unit=>!catalog[unit.kind].garrison&&context.ready(unit)&&game.transportReady(unit))){const passengers=game.passengers(carrier),space=game.transportSpace(carrier);if(passengers.length){const landing=transportLanding(context,carrier,passengers[0],target);if(landing)context.emit({type:"unload",units:[carrier.id],x:landing.x,y:landing.y});continue;}if(!target||space.pending)continue;const candidates=army.filter(unit=>context.ready(unit)&&game.canBoard(unit,carrier)&&squareDistance(unit,carrier)<=(8*tileSize)**2);if(!candidates.length||groundConnected(game.map,candidates[0],target))continue;let remaining=space.capacity-space.used;const selected=[];for(const unit of candidates){const needed=catalog[unit.kind].spaceRequired;if(needed<=remaining){selected.push(unit);remaining-=needed;}if(selected.length===12)break;}if(selected.length&&context.emit({type:"load",units:selected.map(unit=>unit.id),target:carrier.id}))context.busy.add(carrier.id);}
}
function nydusExitSite(context,entrance,goal){
 const {game,actor}=context,originDistance=squareDistance(entrance,goal),points=[];
 for(const at of game.visibility[actor]){if(!game.knownCreep[actor][at])continue;const point=game.snapBuild("nydus-canal",at%game.map.width*tileSize,Math.floor(at/game.map.width)*tileSize),distance=squareDistance(point,goal);if(squareDistance(point,entrance)<(8*tileSize)**2||distance+25*tileSize*tileSize>=originDistance)continue;points.push({...point,distance});}
 points.sort((a,b)=>a.distance-b.distance||a.y-b.y||a.x-b.x);for(const point of points)if(game.canBuild(actor,"nydus-canal",point.x,point.y,true))return {x:point.x,y:point.y};return null;
}
function nydus(context,enemies,army){
 const {game}=context,goal=enemies[0];if(!goal)return;const travelers=[...army,...context.own.filter(supportUnit)];
 for(const entrance of context.own.filter(unit=>unit.kind==="nydus-canal"&&!unit.remaining)){const exit=game.get(entrance.nydusExit);if(!exit){if(context.ready(entrance)){const point=nydusExitSite(context,entrance,goal);if(point&&context.emit({type:"nydus-exit",units:[entrance.id],...point})){const planned=context.reserveBuilding("nydus-canal",point);planned.freeNydusExit=true;}}continue;}if(exit.remaining)continue;const units=travelers.filter(unit=>context.ready(unit)&&catalog[unit.kind].race==="zerg"&&!isFlying(unit)&&!unit.burrowed&&squareDistance(unit,entrance)<=(8*tileSize)**2&&squareDistance(exit,goal)+25*tileSize*tileSize<squareDistance(unit,goal)).slice(0,12);if(units.length)context.emit({type:"nydus-enter",units:units.map(unit=>unit.id),target:entrance.id});}
}
function advanceArmy(context,enemies,army){
 if(!army.length)return;const {game,actor}=context,opponents=enemies.filter(enemy=>!enemy.stasisTicks&&!catalog[enemy.kind].invincible),targets=new Map(),scouts=new Map(),airColumns=Math.ceil(game.map.width/8);
 function targetFor(unit){if(!targets.has(unit.id)){let closest=null,distance=Number.MAX_SAFE_INTEGER;for(const enemy of opponents){if(!weapon(unit,enemy))continue;const candidate=squareDistance(unit,enemy);if(!closest||candidate<distance||candidate===distance&&enemy.id<closest.id){closest=enemy;distance=candidate;}}targets.set(unit.id,closest);}return targets.get(unit.id);}
 function region(unit,flying){return flying?1+Math.floor(unit.y/(8*tileSize))*airColumns+Math.floor(unit.x/(8*tileSize)):groundComponent(context,unit);}
 function scouting(unit,flying,group){const key=flying?"air:"+group:group;if(!scouts.has(key)){const leader=flying?unit:army.find(candidate=>canMove(candidate)&&!isHidden(candidate)&&!candidate.burrowed&&!isFlying(candidate)&&groundComponent(context,candidate)===group)??unit,map=flying?game.map:groundScoutMap(context,leader);scouts.set(key,map?scoutDestination(map,game.explored[actor],actor,leader,flying,8):null);}return scouts.get(key);}
 function redirect(unit){const target=targetFor(unit),order=unit.order,anchor={x:order.anchorX??order.x,y:order.anchorY??order.y};if(target){const closer=squareDistance(unit,target)<squareDistance(unit,anchor),held=opponents.some(enemy=>enemy.x===anchor.x&&enemy.y===anchor.y&&weapon(unit,enemy));return squareDistance(anchor,target)>(8*tileSize)**2&&(closer||catalog[target.kind].building&&!held);}const crowded=order.formation&&unit.arrivalX===order.x&&unit.arrivalY===order.y&&(unit.arrivalStalled??0)>=96&&((unit.blockedSteps??0)>0||(unit.stalledSteps??0)>0);if((unit.blockedSteps??0)<12&&(unit.stalledSteps??0)<12&&!crowded)return false;const flying=Boolean(isFlying(unit)),group=region(unit,flying),goal=group?scouting(unit,flying,group):null;return Boolean(goal&&squareDistance(anchor,goal)>(8*tileSize)**2);}
 for(const flying of [false,true]){
  const candidates=army.filter(unit=>context.ready(unit)&&canMove(unit)&&Boolean(isFlying(unit))===flying&&!unit.burrowed&&!["attack","patrol"].includes(unit.order?.type)&&(unit.order?.type!=="attack-move"||redirect(unit))),available=planningUnits(game,candidates,flying?12:Math.max(0,12-(context.groundMoves??0)));if(!available.length)continue;const groups=new Map();for(const unit of available){const key=region(unit,flying);if(!key)continue;const cluster=flying?key+":"+unit.kind:key+":"+Math.floor(unit.x/(8*tileSize))+":"+Math.floor(unit.y/(8*tileSize))+":"+unit.kind;let group=groups.get(cluster);if(!group){group={region:key,units:[]};groups.set(cluster,group);}group.units.push(unit);}
  const batches=new Map();for(const {region:group,units}of groups.values()){if(army.length<6&&game.frame<14000&&!enemies.some(enemy=>near(enemy,units,9*tileSize).length))continue;const target=targetFor(units[0]),goal=target??scouting(units[0],flying,group);if(!goal)continue;const key=group+":"+goal.x+":"+goal.y;let batch=batches.get(key);if(!batch){batch={units:[],x:goal.x,y:goal.y};batches.set(key,batch);}batch.units.push(...units.map(unit=>unit.id));}
  for(const batch of batches.values())if(context.emit({type:"attack-move",...batch})&&!flying)context.groundMoves=(context.groundMoves??0)+batch.units.length;
 }
}
function support(context,enemies,army){
 const {game}=context,lead=army.filter(unit=>!isHidden(unit)&&!unit.burrowed).sort((a,b)=>enemies.length?squareDistance(a,enemies[0])-squareDistance(b,enemies[0])||a.id-b.id:a.id-b.id)[0];if(!lead)return;let overlords=0;
 for(const unit of context.own.filter(unit=>context.ready(unit)&&supportUnit(unit))){if(unit.kind==="overlord"&&++overlords>2)continue;if(unit.order?.type==="move"||unit.order?.type==="follow"&&unit.order.target===lead.id)continue;context.emit({type:"follow",units:[unit.id],target:lead.id});}
 for(const unit of army.filter(unit=>context.ready(unit)&&unit.shields<catalog[unit.kind].shields*fixedScale/2)){const battery=context.own.find(target=>target.kind==="shield-battery"&&squareDistance(unit,target)<=(8*tileSize)**2&&canRecharge(game,unit,target));if(battery)context.emit({type:"recharge",units:[unit.id],target:battery.id});}
}
export function directComputer(context){
 const {game,actor}=context,enemies=context.visible.filter(unit=>hostile(game,actor,unit.actor)),friends=context.visible.filter(unit=>allied(game,actor,unit.actor)),pending=context.own.filter(unit=>unit.order?.type==="cast").map(unit=>unit.order);
 for(const source of context.own){if(!context.ready(source)||source.hallucination)continue;if(specialMovement(context,source,enemies)||nuclear(context,source,enemies))continue;for(const kind of priorities[source.kind]??[]){const spec=spellCatalog[kind];if(!spellKnown(game,source,kind)||source.energy<spec.energy*fixedScale||source.spellCooldown>0)continue;const input=choice(context,source,kind,enemies,friends);if(!input||pending.some(order=>order.kind===kind&&(input.target?order.target===input.target:Number.isSafeInteger(order.x)&&squareDistance(order,input)<=(3*tileSize)**2)))continue;if(context.emit({type:"cast",kind,units:[source.id],...input})){pending.push({kind,...input});break;}}}
 const army=context.own.filter(unit=>combatant(unit)&&!unit.hallucination);nydus(context,enemies,army);transport(context,enemies,army);assembleComputer(context);advanceArmy(context,enemies,army);support(context,enemies,army);
}
