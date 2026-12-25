import {appendEvent,appendCommand,copyLedger,freezeLedger} from "./history.mjs";
import {catalog,races,fixedScale,tileSize,ruleVersion,isBuilding,isWorker,squareDistance,clampInteger,matchesKind,isHidden,attackWeapon,isFlying,canMove} from "./catalog.mjs";
import {canLand,issueNavigation,advanceFlight,advanceFollow,advancePatrol,preparePatrol,applyRally,forgetNavigationTarget,airPoint} from "./navigation.mjs";
import {pathTo,footprint,terrainFree,tileIndex,economyAccess,preservesEconomyAccess} from "./pathing.mjs";
import {computerOrders} from "./computer.mjs";
import {prepareTerrainRouting} from "./path-regions.mjs";
import {researchCatalog,researchCost,upgradeLevel} from "./research.mjs";
import {formationDestinations} from "./formation.mjs";
import {launchAttack,advanceProjectiles} from "./combat.mjs";
import {sightRange,unitVisible,toggleCloak,toggleBurrow,advanceAbilities,energyMaximum} from "./abilities.mjs";
import {startUnitMorph,advanceUnitMorph,cancelUnitMorph} from "./morph.mjs";
import {issueSpell,advanceSpell,advanceMedic,advanceStatuses,disabled} from "./spells.mjs";
import {issueMerge,advanceMerge,updateAuras} from "./arcane.mjs";
import {operationSpell,advanceOperationOrder,advanceOperationUnit,issueNydus,issueNuclear,cancelNuclear,destroyOperationLinks} from "./operations.mjs";
import {underField} from "./areas.mjs";
import {canManufacture,stopFighters,destroyFighters,maintainFighters,advanceArsenal,advanceFighter,issueRecharge,advanceRecharge} from "./arsenal.mjs";
import {advanceHarvest,releaseGathering,maintainGathering} from "./economy.mjs";
import {issueMaintenance,advanceMaintenance,advanceConstructionOrder,releaseConstruction,activeBuilder,working,finishWorkerOrder,growConstruction,repairPositionClear} from "./maintenance.mjs";
import {initializeEcology,poweredAt,advanceVitals,creepAt,synchronizeEcology,advanceEcology,rememberCreep} from "./ecology.mjs";
import {allied,hostile,visionMask} from "./diplomacy.mjs";
import {beginTargetSearch,endTargetSearch,invalidateTargetSearch,updateTargetSearch,nearbyTargets,movementTargets} from "./target-search.mjs";
import {initializeAnimation,restartAnimation,finishAnimationFrame,animationMovement,stopAnimationWork,startAnimationAttack,stopAnimationAttack,setAnimationHeading,validateAnimationCheckpoint} from "./animation.mjs";
import {initializeTurret,finishTurretFrame,aimTurret,startTurretAttack,stopTurretAttack,beginTankTransform,advanceTankTransform,validateTurretCheckpoint} from "./turrets.mjs";

const maximumRadius=Math.max(...Object.values(catalog).map(spec=>spec.radius));
const visionCircles=new Map(),visionBuffers=new WeakMap(),movementBuffers=new WeakMap(),indexedObjects=new WeakSet();

function visionCircle(range){let offsets=visionCircles.get(range);if(offsets)return offsets;offsets=[];for(let dy=-range;dy<=range;dy++)for(let dx=-range;dx<=range;dx++)if(dx*dx+dy*dy<=range*range)offsets.push(dx,dy);visionCircles.set(range,offsets);return offsets;}

function digest(value){
 const text=JSON.stringify(value);
 let hash=2166136261;
 for(let index=0;index<text.length;index++)hash=Math.imul(hash^text.charCodeAt(index),16777619)>>>0;
 return hash.toString(16).padStart(8,"0");
}
function insideRange(a,b,range){return squareDistance(a,b)<=range*range;}
function boxDistance(unit,object){
 const box=footprint(object),x=clampInteger(unit.x,box.left,box.right),y=clampInteger(unit.y,box.top,box.bottom);
 return (unit.x-x)**2+(unit.y-y)**2;
}
function attackRange(game,unit,enemy){
 const weapon=attackWeapon(unit,enemy);
 if(!weapon)return 0;
 const upgrades=game.players[unit.actor].upgrades;
 const bonus=unit.kind==="marine"&&upgrades["u-238-shells"]?1:unit.kind==="dragoon"&&upgrades["singularity-charge"]?2:unit.kind==="goliath"&&isFlying(enemy)&&upgrades["charon-boosters"]?3:unit.kind==="hydralisk"&&upgrades["grooved-spines"]?1:0;
 return (catalog[unit.kind].fighterKind?catalog[unit.kind].seek*tileSize:weapon.range)+(bonus+(unit.transporter&&catalog[game.get(unit.transporter)?.kind]?.garrison?1:0))*tileSize;
}
function weaponReach(game,unit,enemy){
 const spec=catalog[unit.kind],weapon=attackWeapon(unit,enemy);
 if(!weapon)return false;
 const distance=catalog[enemy.kind].w?boxDistance(unit,enemy):squareDistance(unit,enemy);
 const padding=spec.radius+(catalog[enemy.kind].w?0:catalog[enemy.kind].radius);
 return distance<=(attackRange(game,unit,enemy)+padding)**2&&(!weapon.minimumRange||distance>=(weapon.minimumRange+padding)**2);
}
function movementSpeed(game,unit){
 if(unit.lifted)return fixedScale;
 const upgrades=game.players[unit.actor].upgrades,spec=catalog[unit.kind],projects={vulture:["ion-thrusters",2560],overlord:["overlord-speed",853],zergling:["metabolic-boost",1664],hydralisk:["muscular-augments",1024],zealot:["leg-enhancements",1280],observer:["gravitic-boosters",1280],shuttle:["gravitic-drive",1707],scout:["gravitic-thrusters",1707],ultralisk:["anabolic-synthesis",1920]},project=projects[unit.kind],boosted=project&&upgrades[project[0]]?project[1]:0;
 if(unit.ensnareTicks>0)return unit.stimTicks>0||boosted?spec.speed:Math.floor(spec.speed/2);
 if(unit.stimTicks>0)return Math.max(853,Math.floor(spec.speed*3/2));
 return boosted||spec.speed;
}
function clone(value){return structuredClone(value);}
function copyRunning(value){
 if(value===null||typeof value!=="object")return value;if(Array.isArray(value)){const copy=value.slice();for(let index=0;index<copy.length;index++)if(copy[index]!==null&&typeof copy[index]==="object")copy[index]=copyRunning(copy[index]);return copy;}const prototype=Object.getPrototypeOf(value);if(prototype!==Object.prototype&&prototype!==null)return clone(value);const copy={...value};for(const key of Object.keys(copy))if(copy[key]!==null&&typeof copy[key]==="object")copy[key]=copyRunning(copy[key]);return copy;
}
function matchState(game){return {version:game.version,mapHash:game.map.sourceHash,frame:game.frame,seed:game.seed,initialSeed:game.initialSeed,nextId:game.nextId,nextProjectileId:game.nextProjectileId,scans:game.scans,fields:game.fields,nextSpellId:game.nextSpellId,winner:game.winner,winners:game.winners,players:game.players,objects:game.objects,projectiles:game.projectiles,sequences:game.sequences,tape:game.tape,events:game.events,explored:game.explored,visibleTiles:game.visibility.map(tiles=>[...tiles]),ecology:game.ecology,knownCreep:game.knownCreep,generation:game.generation};}
function restoreMatch(map,state,owned=false){
 const count=state.players?.length;
 if(state.version!==ruleVersion||state.mapHash!==map.sourceHash||!Number.isSafeInteger(count)||count<2||count>Math.min(8,map.starts.length)||state.players.some((player,actor)=>player.actor!==actor||!races[player.race]||!Number.isSafeInteger(player.team)||player.team<0||player.team>7)||[state.sequences,state.explored,state.visibleTiles,state.knownCreep].some(values=>!Array.isArray(values)||values.length!==count)||!Array.isArray(state.winners))throw Error("检查点版本、地图或席位不一致");
 if(!owned){validateAnimationCheckpoint(state);validateTurretCheckpoint(state,map);}
 const match={__proto__:BroodWarMatch.prototype,...owned?state:clone(state),map,visibility:state.visibleTiles.map(tiles=>new Set(tiles)),blockedGeneration:-1};if(match.objects.every((object,index)=>object.id===index+1))indexedObjects.add(match.objects);if(!owned){freezeLedger(match.tape);freezeLedger(match.events);}return match;
}

export class BroodWarMatch{
 constructor(map,options={}){
  if(!Number.isSafeInteger(map.width)||!Number.isSafeInteger(map.height)||map.width<32||map.height<32||map.width>256||map.height>256||!Array.isArray(map.starts)||map.starts.length<2||map.starts.length>8||map.walk.length!==map.width*map.height)throw Error("地图与已选对照不符");
  const count=options.races?.length??options.automated?.length??2;
  if(!Number.isSafeInteger(count)||count<2||count>map.starts.length||options.races&&(!Array.isArray(options.races)||options.races.some(race=>!races[race]))||options.automated&&(!Array.isArray(options.automated)||options.automated.length!==count||options.automated.some(value=>typeof value!=="boolean"))||options.teams&&(!Array.isArray(options.teams)||options.teams.length!==count||options.teams.some(team=>!Number.isSafeInteger(team)||team<0||team>7)||new Set(options.teams).size<2))throw Error("无效人数、种族或同盟");
  prepareTerrainRouting(map);
  this.map=map;this.version=ruleVersion;this.frame=0;this.seed=options.seed??1161;this.initialSeed=this.seed;this.nextId=1;this.winner=null;this.winners=[];
  if(!Number.isSafeInteger(this.seed)||this.seed<0||this.seed>4294967295)throw Error("无效随机种子");
  this.players=Array.from({length:count},(value,actor)=>({actor,race:options.races?.[actor]??"terran",team:options.teams?.[actor]??actor,minerals:50,gas:0,upgrades:{},automated:Boolean(options.automated?.[actor]),defeated:false}));
  this.objects=[];indexedObjects.add(this.objects);this.projectiles=[];this.nextProjectileId=1;this.scans=[];this.fields=[];this.nextSpellId=1;this.sequences=Array(count).fill(0);this.tape=[];this.events=[];this.explored=Array.from({length:count},()=>[]);this.visibility=Array.from({length:count},()=>new Set());
  this.generation=0;this.blockedGeneration=-1;initializeEcology(this);
  for(const resource of map.resources)this.add("mineral",-1,resource.x,resource.y,{amount:resource.amount});
  for(const resource of map.geysers??[])this.add("geyser",-1,resource.x,resource.y,{amount:resource.amount});
  for(const {actor}of this.players){
   const start=map.starts[actor];
   const race=races[this.players[actor].race],base=this.add(race.base,actor,start.x,start.y,{larvaAt:342});
   for(let index=0;index<4;index++){
    const point=this.findFree(start.x+(index*20-30)*fixedScale,start.y+64*fixedScale);
    this.add(race.worker,actor,point.x,point.y);
   }
   if(this.players[actor].race==="zerg"){
    this.add("overlord",actor,start.x,start.y-64*fixedScale);
    for(let index=0;index<3;index++){const point=this.findFree(start.x+(index-1)*tileSize,start.y+2*tileSize);this.add("larva",actor,point.x,point.y,{hatchery:base.id});}
   }
  }
  this.updateVisibility();
 }
 add(kind,actor,x,y,extra={}){
  const spec=catalog[kind],object={id:this.nextId++,kind,actor,x,y,hp:spec.hp*fixedScale,shields:spec.shields*fixedScale,energy:spec.hasEnergy?(spec.initialEnergy===undefined?Math.floor(energyMaximum(this,{kind,actor})/4):spec.initialEnergy*fixedScale):0,cloaked:false,burrowed:false,stance:null,acidSpores:[],statusCycle:0,stimTicks:0,lockdownTicks:0,stasisTicks:0,maelstromTicks:0,ensnareTicks:0,plagueTicks:0,stormTicks:0,parasiteMask:0,passiveCloak:false,hallucination:false,summon:null,matrixHp:0,matrixTicks:0,irradiateTicks:0,blind:false,casting:null,spellCooldown:0,remaining:0,queue:[],order:null,orders:[],path:[],cooldown:0,cargo:0,cargoKind:"minerals",heading:0,lifted:false,flight:null,landingSite:null,rally:null,mines:kind==="vulture"?3:0,...kind==="spider-mine"?{minePhase:"arming",mineAt:this.frame+60}:{},...extra};
  this.objects.push(object);if(object.id!==this.objects.length)indexedObjects.delete(this.objects);this.generation++;
  initializeAnimation(this,object);initializeTurret(this,object);
  if(spec.building&&spec.race==="zerg"&&!object.remaining)synchronizeEcology(this);
  return object;
 }
 get(id){if(!Number.isSafeInteger(id)||id<=0)return undefined;const object=indexedObjects.has(this.objects)?this.objects[id-1]:undefined;return object?.id===id?object.hp>0?object:undefined:this.objects.find(o=>o.id===id&&o.hp>0);}
 owned(actor,kind){return this.objects.filter(o=>o.actor===actor&&o.hp>0&&(!kind||o.kind===kind));}
 nearestMineral(unit){const known=new Set(this.explored[unit.actor]);return this.objects.filter(o=>o.kind==="mineral"&&o.amount>0&&known.has(tileIndex(this.map,o.x,o.y))).sort((a,b)=>squareDistance(unit,a)-squareDistance(unit,b)||a.id-b.id)[0];}
 supply(actor,race=this.players[actor].race){
  let usedHalf=0,capacityHalf=0,reservedHalf=0;
  for(const object of this.owned(actor)){
   const spec=catalog[object.kind];if(spec.race!==race||object.hallucination)continue;
   usedHalf+=object.unitMorph?.supplyHalf??spec.supplyHalf??0;
   if(!object.remaining||object.morphFrom)capacityHalf+=spec.capacityHalf??0;
   reservedHalf+=object.queue.reduce((sum,entry)=>sum+catalog[entry.kind].supplyHalf*(catalog[entry.kind].count??1),0);
   if(object.kind==="egg")reservedHalf+=catalog[object.morphKind].supplyHalf*(catalog[object.morphKind].count??1);
   reservedHalf+=object.unitMorph?.reservedHalf??0;
  }
  capacityHalf=Math.min(400,capacityHalf);
  return {used:Math.ceil(usedHalf/2),reserved:Math.ceil(reservedHalf/2),capacity:Math.floor(capacityHalf/2),usedHalf,reservedHalf,capacityHalf};
 }
 blockedTiles(){
  if(this.blockedGeneration!==this.generation){
   this.blockedCache=new Uint8Array(this.map.width*this.map.height);
   for(const object of this.objects){
   if(object.hp<=0||isHidden(object)||!catalog[object.kind].w||object.kind==="mineral"&&!object.amount||isFlying(object)&&!object.landingSite)continue;
    const box=footprint(object.landingSite?{kind:object.kind,...object.landingSite}:object);
    for(let y=Math.floor(box.top/tileSize);y<Math.ceil(box.bottom/tileSize);y++)for(let x=Math.floor(box.left/tileSize);x<Math.ceil(box.right/tileSize);x++){
     if(x>=0&&y>=0&&x<this.map.width&&y<this.map.height)this.blockedCache[y*this.map.width+x]=1;
    }
   }
   this.blockedGeneration=this.generation;
  }
  return this.blockedCache;
 }
 findFree(x,y){
  const blocked=this.blockedTiles();
  for(let radius=0;radius<=8;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   if(radius&&Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;
   const point={x:Math.floor(x/tileSize)*tileSize+tileSize/2+dx*tileSize,y:Math.floor(y/tileSize)*tileSize+tileSize/2+dy*tileSize};
   if(terrainFree(this.map,point.x,point.y)&&!blocked[tileIndex(this.map,point.x,point.y)]&&!this.objects.some(o=>o.hp>0&&!isHidden(o)&&!o.burrowed&&(catalog[o.kind].solid||o.kind==="larva")&&!isFlying(o)&&insideRange(o,point,6144)))return point;
  }
  throw Error("没有合法的地面出生点");
 }
 canLand(unit,point,knownOnly=false){return canLand(this,unit,point,knownOnly);}
 snapBuild(kind,x,y){
  const spec=catalog[kind];
  return {x:Math.floor(x/tileSize)*tileSize+(spec.w%2)*tileSize/2,y:Math.floor(y/tileSize)*tileSize+(spec.h%2)*tileSize/2};
 }
 canBuild(actor,kind,x,y,placementOnly=false){
  return this.buildFailure(actor,kind,x,y,placementOnly)===null;
 }
 buildOccupied(box){return this.objects.some(o=>o.hp>0&&!isHidden(o)&&!isFlying(o)&&(catalog[o.kind].solid||o.kind==="larva"||o.kind==="egg")&&o.x>=box.left&&o.x<box.right&&o.y>=box.top&&o.y<box.bottom);}
 buildFailure(actor,kind,x,y,placementOnly=false){
  if(!isBuilding(kind)||catalog[kind].unbuildable||!this.players[actor]||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return "building";
  if(catalog[kind].race!==this.players[actor].race&&!(kind==="nydus-canal"&&this.owned(actor,kind).length)&&!this.owned(actor).some(unit=>isWorker(unit.kind)&&!unit.hallucination&&catalog[unit.kind].race===catalog[kind].race))return "race";
  if(!placementOnly&&!this.hasRequirements(actor,kind)||catalog[kind].morphFrom)return "requirements";
  const spec=catalog[kind],box=footprint({kind,x,y}),blocked=this.blockedTiles(),seen=this.visibility[actor];
  if(box.left<0||box.top<0||box.right>this.map.width*tileSize||box.bottom>this.map.height*tileSize)return "bounds";
  if(box.left%tileSize||box.top%tileSize)return "alignment";
  for(let row=box.top/tileSize;row<box.bottom/tileSize;row++)for(let col=box.left/tileSize;col<box.right/tileSize;col++)if(!seen.has(row*this.map.width+col))return "vision";
  if(this.buildOccupied(box))return "occupied";
  const gasNode=spec.gasBuilding?this.objects.find(o=>o.kind==="geyser"&&o.x===x&&o.y===y&&!this.get(o.occupiedBy)):null;
  if(spec.gasBuilding&&!gasNode)return "geyser";
  if(spec.requiresPower&&!this.powered(actor,{x,y}))return "power";
  const gasBox=gasNode?footprint(gasNode):null;
  for(let row=box.top/tileSize;row<box.bottom/tileSize;row++)for(let col=box.left/tileSize;col<box.right/tileSize;col++){
   const at=row*this.map.width+col;
   const onGas=gasBox&&col*tileSize>=gasBox.left&&col*tileSize<gasBox.right&&row*tileSize>=gasBox.top&&row*tileSize<gasBox.bottom;
   if(!seen.has(at))return "vision";
   if(!this.map.build[at]&&!onGas)return "terrain";
   if(blocked[at]&&!onGas)return "occupied";
   if(!spec.gasBuilding&&spec.requiresCreep&&!this.ecology.creep[at])return "creep";
   if(!spec.gasBuilding&&spec.race!=="zerg"&&this.ecology.creep[at])return "creep-blocked";
  }
  if(!placementOnly&&this.players[actor].minerals<spec.minerals)return "minerals";
  if(!placementOnly&&this.players[actor].gas<spec.gas)return "gas";
  return null;
 }
 powered(actor,point){
  return poweredAt(this,actor,point);
 }
 creepAt(actor,point){
  return creepAt(this,point);
 }
 hasStructure(actor,kind){return this.owned(actor).some(unit=>isBuilding(unit.kind)&&matchesKind(unit.remaining&&unit.morphFrom?unit.morphFrom:unit.kind,kind)&&(!unit.remaining||unit.morphFrom));}
 hasRequirements(actor,kind){return Boolean(catalog[kind])&&(catalog[kind].requires??[]).every(key=>this.hasStructure(actor,key))&&(catalog[kind].requiresResearch??[]).every(key=>upgradeLevel(this,actor,key));}
 canResearch(actor,kind,building,ignorePrice=false){
  const spec=researchCatalog[kind],level=this.players[actor].upgrades[kind]??0;
  if(!spec||level>=spec.maxLevel||!building||building.actor!==actor||isFlying(building)||building.remaining||building.research||building.queue.length||!matchesKind(building.kind,spec.producer)||catalog[building.kind].requiresPower&&!this.powered(actor,building)||catalog[building.kind].addonFor&&!this.get(building.parent))return false;
  const requires=[...(spec.requires??[]),...(level>0?[spec["tier"+(level+1)]].filter(Boolean):[])];
  if(requires.some(key=>!this.hasStructure(actor,key)))return false;
  if(this.owned(actor).some(o=>o.research?.kind===kind))return false;
  const price=researchCost(kind,level);
  return ignorePrice||this.players[actor].minerals>=price.minerals&&this.players[actor].gas>=price.gas;
 }
 transportReady(transport){
  return Boolean(transport&&transport.hp>0&&!transport.hallucination&&!disabled(transport)&&!transport.remaining&&(catalog[transport.kind].transport||catalog[transport.kind].garrison)&&(transport.kind!=="overlord"||upgradeLevel(this,transport.actor,"ventral-sacs")));
 }
 passengers(transport){return this.objects.filter(o=>o.hp>0&&o.transporter===transport.id);}
 canBoard(unit,transport){
  return Boolean(this.transportReady(transport)&&unit&&unit.hp>0&&unit.actor===transport.actor&&unit.id!==transport.id&&!isHidden(unit)&&!catalog[unit.kind].fighter&&!unit.remaining&&!unit.burrowed&&!unit.stance&&!unit.summon&&!disabled(unit)&&!unit.tankTransform&&catalog[unit.kind].speed&&!isFlying(unit)&&!isBuilding(unit.kind)&&catalog[unit.kind].spaceRequired&&(!catalog[transport.kind].garrison||["marine","firebat","ghost","medic"].includes(unit.kind)));
 }
 transportSpace(transport){
  const cargo=this.passengers(transport),pending=this.objects.filter(o=>o.hp>0&&!isHidden(o)&&o.order?.type==="board"&&o.order.target===transport.id);
  return {capacity:catalog[transport.kind].spaceProvided,used:cargo.reduce((sum,o)=>sum+catalog[o.kind].spaceRequired,0),pending:pending.reduce((sum,o)=>sum+catalog[o.kind].spaceRequired,0)};
 }
 landing(transport,passenger){
  for(let radius=0;radius<=2;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   if(radius&&Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;
   const point={x:Math.floor(transport.x/tileSize)*tileSize+tileSize/2+dx*tileSize,y:Math.floor(transport.y/tileSize)*tileSize+tileSize/2+dy*tileSize};
   if(!terrainFree(this.map,point.x,point.y)||this.blockedTiles()[tileIndex(this.map,point.x,point.y)])continue;
   const clearance=passenger?catalog[passenger.kind].radius:4096;
   if(this.objects.some(o=>o.hp>0&&!isHidden(o)&&!o.burrowed&&catalog[o.kind].solid&&!isFlying(o)&&squareDistance(o,point)<(clearance+catalog[o.kind].radius)**2))continue;
   return point;
  }
  return null;
 }
 board(unit){
  const transport=this.get(unit.order.target);
  if(!this.transportReady(transport)||transport.actor!==unit.actor){this.setOrder(unit,{type:"stop"});return;}
  const space=this.transportSpace(transport);
  if(space.used+catalog[unit.kind].spaceRequired>space.capacity){this.setOrder(unit,{type:"stop"});return;}
  const near=catalog[transport.kind].garrison?boxDistance(unit,transport)<=4096**2:insideRange(unit,transport,catalog[unit.kind].radius+catalog[transport.kind].radius+2048);
  if(!near){this.move(unit,transport);return;}
  this.setOrder(unit,{type:"stop"});unit.transporter=transport.id;unit.x=transport.x;unit.y=transport.y;
  appendEvent(this,{type:"loaded",frame:this.frame,actor:unit.actor,id:unit.id,transport:transport.id});
 }
 unload(transport){
  const order=transport.order;
  if(!catalog[transport.kind].garrison&&!insideRange(transport,order,1400)){this.move(transport,order);return;}
  const passengers=this.passengers(transport).filter(o=>order.passenger===undefined||o.id===order.passenger);
  if(!passengers.length){this.setOrder(transport,{type:"stop"});return;}
  if(this.frame<(transport.nextUnload??0))return;
  const unit=passengers[0],point=this.landing(transport,unit);if(!point)return;
  unit.transporter=null;unit.x=point.x;unit.y=point.y;this.setOrder(unit,{type:"stop"});transport.nextUnload=this.frame+8;
  appendEvent(this,{type:"unloaded",frame:this.frame,actor:unit.actor,id:unit.id,transport:transport.id});
  if(passengers.length===1)this.setOrder(transport,{type:"stop"});
 }
 garrison(transport){
  const enemies=this.visible(transport.actor).filter(o=>hostile(this,transport.actor,o.actor));
  for(const unit of this.passengers(transport)){
   const target=enemies.filter(enemy=>enemy.hp>0&&weaponReach(this,unit,enemy)).sort((a,b)=>squareDistance(unit,a)-squareDistance(unit,b)||a.id-b.id)[0];
   if(target)this.attack(unit,target);
  }
 }
 destroy(object){
  if(object.destroyed)return;
  if(object.kind==="scv")releaseConstruction(this,object);
  if(isWorker(object.kind))releaseGathering(this,object);
  object.hp=0;object.destroyed=true;this.generation++;destroyFighters(this,object);destroyOperationLinks(this,object);forgetNavigationTarget(this,object);
  if(catalog[object.kind].building)synchronizeEcology(this);
  appendEvent(this,{type:"destroyed",frame:this.frame,id:object.id,actor:object.actor,kind:object.kind});
  for(const passenger of this.passengers(object)){
   if(catalog[object.kind].garrison){
    const point=this.landing(object,passenger);
    if(point){passenger.transporter=null;passenger.x=point.x;passenger.y=point.y;this.setOrder(passenger,{type:"stop"});}
    else this.destroy(passenger);
   }else this.destroy(passenger);
  }
 }
 findBuildSite(actor,kind,accept=()=>true,anchor=null){
  if(!catalog[kind])return null;
  const race=races[this.players[actor].race],base=anchor??this.owned(actor).find(o=>catalog[o.kind].depot&&!isFlying(o))??this.owned(actor,race.worker)[0];
  if(!base)return null;
  const access=economyAccess(this,actor);
  if(catalog[kind].gasBuilding){
   const gas=this.objects.filter(o=>o.kind==="geyser").sort((a,b)=>squareDistance(base,a)-squareDistance(base,b)||a.id-b.id).find(o=>this.canBuild(actor,kind,o.x,o.y)&&accept(o)&&preservesEconomyAccess(this,actor,kind,o,access));
   return gas&&preservesEconomyAccess(this,actor,kind,gas,access)?{x:gas.x,y:gas.y}:null;
  }
  const addons=new Map();for(const key of Object.keys(catalog)){const producer=catalog[key].addonFor;if(!producer)continue;let kinds=addons.get(producer);if(!kinds){kinds=[];addons.set(producer,kinds);}kinds.push(key);}
  const reserved=this.owned(actor).filter(parent=>!isFlying(parent)&&!this.get(parent.addon)).flatMap(parent=>(addons.get(parent.kind)??[]).map(key=>footprint({kind:key,x:parent.x+(catalog[parent.kind].w+catalog[key].w)*tileSize/2,y:parent.y+(catalog[parent.kind].h-catalog[key].h)*tileSize/2})));
  for(let radius=3;radius<13;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   if(Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;
   const site=this.snapBuild(kind,base.x+dx*tileSize,base.y+dy*tileSize);
   if(!this.canBuild(actor,kind,site.x,site.y))continue;
   const box=footprint({kind,...site});if(reserved.some(addon=>box.left<addon.right&&box.right>addon.left&&box.top<addon.bottom&&box.bottom>addon.top))continue;
   const addonKind=addons.get(kind)?.[0];
   if(addonKind){
    const addon=catalog[addonKind],x=site.x+(catalog[kind].w+addon.w)*tileSize/2,y=site.y+(catalog[kind].h-addon.h)*tileSize/2;
    if(!this.canBuild(actor,addonKind,x,y,true))continue;
   }
   if(!accept(site)||!preservesEconomyAccess(this,actor,kind,site,access))continue;
   return site;
  }
  return null;
 }
 visible(actor){
  return this.objects.filter(o=>o.hp>0&&!isHidden(o)&&unitVisible(this,actor,o)&&(o.kind!=="mineral"||o.amount>0)&&(o.kind!=="geyser"||!this.get(o.occupiedBy)));
 }
 updateVisibility(){
  updateAuras(this);this.visibility=this.players.map(()=>new Set());
  const count=this.map.width*this.map.height;let buffer=visionBuffers.get(this);if(!buffer||buffer.visible.length!==count){const known=new Uint8Array(count);buffer={visible:new Uint8Array(count),known,words:new Uint32Array(known.buffer,0,Math.floor(count/4)),disks:new Map()};visionBuffers.set(this,buffer);}buffer.visible.fill(0);buffer.known.fill(0);for(const disks of buffer.disks.values())disks.fill(0);
  for(const {actor}of this.players){
   const mask=visionMask(this,actor),bit=1<<actor;let unusual=false;for(const at of this.explored[actor]){if(Number.isSafeInteger(at)&&at>=0&&at<count)buffer.known[at]|=bit;else unusual=true;}
   for(const object of [...this.objects.filter(unit=>unit.hp>0&&(unit.actor>=0&&Boolean(mask&(1<<unit.actor))||unit.parasiteMask&mask)),...this.scans.filter(scan=>Boolean(mask&(1<<scan.actor)))]){
    if(isHidden(object))continue;
    const range=object.kind?sightRange(this,object):object.sight,cx=Math.floor(object.x/tileSize),cy=Math.floor(object.y/tileSize);if(cx>=0&&cy>=0&&cx<this.map.width&&cy<this.map.height){let disks=buffer.disks.get(range);if(!disks){disks=new Uint8Array(count);buffer.disks.set(range,disks);}const centre=cy*this.map.width+cx;if(disks[centre]&bit)continue;disks[centre]|=bit;}const offsets=visionCircle(range);
    for(let index=0;index<offsets.length;index+=2){
     const x=cx+offsets[index],y=cy+offsets[index+1];if(x<0||y<0||x>=this.map.width||y>=this.map.height)continue;const at=y*this.map.width+x;if(buffer.visible[at]&bit)continue;buffer.visible[at]|=bit;this.visibility[actor].add(at);if(Number.isSafeInteger(at)&&at>=0&&at<count)buffer.known[at]|=bit;else unusual=true;
    }
   }
   if(unusual)this.explored[actor]=[...new Set([...this.explored[actor],...this.visibility[actor]])].sort((a,b)=>a-b);else{const known=[],mask=bit*16843009;for(let word=0;word<buffer.words.length;word++){if(!(buffer.words[word]&mask))continue;const first=word*4;for(let offset=0;offset<4;offset++)if(buffer.known[first+offset]&bit)known.push(first+offset);}for(let at=buffer.words.length*4;at<count;at++)if(buffer.known[at]&bit)known.push(at);this.explored[actor]=known;}
  }
  rememberCreep(this);
 }
 command(input){
  const {actor,sequence,type,kind}=input;
  if(this.winner!==null||!Number.isInteger(actor)||actor<0||actor>=this.players.length||this.players[actor].defeated&&type!=="automation"||!Number.isSafeInteger(sequence)||sequence!==this.sequences[actor]+1)return false;
  if(type==="automation"){
   if(typeof input.enabled!=="boolean")return false;
   this.players[actor].automated=input.enabled;
  }else if(type==="surrender"){this.defeat(actor);}
  else{
   if(!Array.isArray(input.units)||input.units.length===0||input.units.length>12||new Set(input.units).size!==input.units.length)return false;
   const units=input.units.map(id=>this.get(id));
   if(units.some(unit=>!unit||unit.actor!==actor||isHidden(unit)||catalog[unit.kind].fighter||catalog[unit.kind].special||disabled(unit)||unit.summon||unit.hallucination&&!["move","attack-move","attack","stop","hold","recharge","patrol","follow"].includes(type)||unit.remaining>0&&!["cancel","rally"].includes(type)||unit.tankTransform||(unit.stance?.until??0)>this.frame||unit.burrowed&&!["burrow","stop","hold","attack","attack-move"].includes(type)||unit.burrowed&&!catalog[unit.kind].requiresBurrow&&["attack","attack-move"].includes(type)))return false;
   if(["move","attack-move","build"].includes(type)){
    if(!Number.isSafeInteger(input.x)||!Number.isSafeInteger(input.y)||input.x<0||input.y<0||input.x>=this.map.width*tileSize||input.y>=this.map.height*tileSize)return false;
    if(type==="build"&&!terrainFree(this.map,input.x,input.y))return false;
   }
   if(type==="repair"||type==="resume"){
    if(!issueMaintenance(this,units,input))return false;
   }else if(["lift","land","rally","patrol","follow"].includes(type)){
    if(!issueNavigation(this,units,input))return false;
   }else if(type==="recharge"){
    if(!issueRecharge(this,units,input))return false;
   }else if(type==="merge"){
    if(!issueMerge(this,units,kind))return false;
   }else if(type==="cast"){
    if(["spider-mines","infestation"].includes(input.kind)){if(!operationSpell(this,units,input))return false;}else if(!issueSpell(this,units,input))return false;
   }else if(type==="cloak"){
    if(!toggleCloak(this,units,input.enabled))return false;
   }else if(type==="burrow"){
    if(!toggleBurrow(this,units,input.enabled))return false;
   }else if(type==="nydus-exit"||type==="nydus-enter"){
    if(!issueNydus(this,units,input))return false;
   }else if(type==="nuclear-strike"){
    if(!issueNuclear(this,units,input))return false;
   }else if(type==="load"){
    const target=this.get(input.target),pickup=units.length===1&&this.transportReady(units[0]),transport=pickup?units[0]:target,passengers=pickup?[target]:units;
    if(!this.transportReady(transport)||transport.actor!==actor||passengers.some(unit=>!this.canBoard(unit,transport)))return false;
    const space=this.transportSpace(transport),needed=passengers.filter(unit=>!(unit.order?.type==="board"&&unit.order.target===transport.id)).reduce((sum,unit)=>sum+catalog[unit.kind].spaceRequired,0);
    if(space.used+space.pending+needed>space.capacity)return false;
    for(const passenger of passengers)this.setOrder(passenger,{type:"board",target:transport.id});
    if(pickup&&!catalog[transport.kind].garrison)this.setOrder(transport,{type:"pickup",target:target.id});
   }else if(type==="unload"){
    const transport=units[0],x=input.x??transport.x,y=input.y??transport.y;
    if(input.passenger!==undefined&&(!Number.isSafeInteger(input.passenger)||input.passenger<1))return false;
    if(units.length!==1||!this.transportReady(transport)||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||y<0||x>=this.map.width*tileSize||y>=this.map.height*tileSize||catalog[transport.kind].garrison&&!insideRange(transport,{x,y},2*tileSize))return false;
    const passengers=this.passengers(transport).filter(o=>input.passenger===undefined||o.id===input.passenger);
    if(!passengers.length)return false;
    this.setOrder(transport,{type:"unload",x,y,passenger:input.passenger});
   }else if(type==="return-cargo"){
    if(units.some(unit=>!isWorker(unit.kind))||!units.some(unit=>unit.cargo>0))return false;
    for(const unit of units)if(unit.cargo>0)this.setOrder(unit,{type:"gather",target:0});
   }else if(type==="research"){
    if(units.length!==1||!this.canResearch(actor,kind,units[0]))return false;
    const level=this.players[actor].upgrades[kind]??0,price=researchCost(kind,level);
    this.players[actor].minerals-=price.minerals;this.players[actor].gas-=price.gas;
    units[0].research={kind,level:level+1,remaining:price.time,minerals:price.minerals,gas:price.gas,time:price.time};
   }else if(type==="siege"){
    if(!upgradeLevel(this,actor,"siege-mode")||units.some(unit=>!["siege-tank","siege-tank-deployed"].includes(unit.kind)))return false;
    for(const unit of units){this.setOrder(unit,{type:"stop"});beginTankTransform(this,unit);}
   }else if(type==="train"){
    const spec=catalog[kind],supply=this.supply(actor,spec?.race),building=units[0];
    const addon=this.get(building.addon);
    if(spec?.fighter&&!canManufacture(this,building,kind)||kind==="nuclear-missile"&&(this.get(building.nuke)||building.queue.length))return false;
    if(isBuilding(building.kind)&&isFlying(building))return false;
    if(!spec?.producer||units.some(unit=>unit.kind!==spec.producer)||!this.hasRequirements(actor,kind)||building.research||building.queue.length>=5||catalog[building.kind].addonFor&&!this.get(building.parent)||this.players[actor].minerals<spec.minerals||this.players[actor].gas<spec.gas||spec.supplyHalf>0&&supply.usedHalf+supply.reservedHalf+spec.supplyHalf*(spec.count??1)>supply.capacityHalf||catalog[building.kind].requiresPower&&!this.powered(actor,building)||addon?.remaining||spec.requiresAddon&&(!addon||addon.kind!==spec.requiresAddon||addon.parent!==building.id))return false;
    if(building.kind==="larva"){
     let reserved=supply.reservedHalf;
     for(const larva of units){
      const needed=spec.supplyHalf*(spec.count??1);
      if(this.players[actor].minerals<spec.minerals||this.players[actor].gas<spec.gas||needed>0&&supply.usedHalf+reserved+needed>supply.capacityHalf)break;
      this.players[actor].minerals-=spec.minerals;this.players[actor].gas-=spec.gas;reserved+=needed;
      Object.assign(larva,{kind:"egg",morphKind:kind,remaining:spec.time,hp:catalog.egg.hp*fixedScale,shields:0});
     }
    }else{
     if(units.length!==1)return false;
     this.players[actor].minerals-=spec.minerals;this.players[actor].gas-=spec.gas;
     building.queue.push({kind,remaining:spec.time});
    }
   }else if(type==="addon"){
    const spec=catalog[kind],parent=units[0];
    if(units.length!==1||!spec?.addonFor||parent.kind!==spec.addonFor||isFlying(parent)||parent.queue.length||parent.research||this.get(parent.addon))return false;
    const x=parent.x+(catalog[parent.kind].w+spec.w)*tileSize/2,y=parent.y+(catalog[parent.kind].h-spec.h)*tileSize/2;
    if(!this.canBuild(actor,kind,x,y))return false;
    this.players[actor].minerals-=spec.minerals;this.players[actor].gas-=spec.gas;
    const addon=this.add(kind,actor,x,y,{parent:parent.id,remaining:spec.time,started:true,hp:Math.floor(spec.hp*fixedScale/10)});parent.addon=addon.id;
   }else if(type==="morph"){
    const spec=catalog[kind],building=units[0];
    if(spec?.unitMorphFrom){if(!startUnitMorph(this,units,kind))return false;}
    else{
     if(units.length!==1||!spec?.morphFrom||building.kind!==spec.morphFrom||building.queue.length||building.research||!this.hasRequirements(actor,kind)||this.players[actor].minerals<spec.minerals||this.players[actor].gas<spec.gas)return false;
     this.players[actor].minerals-=spec.minerals;this.players[actor].gas-=spec.gas;
     Object.assign(building,{morphFrom:building.kind,morphHp:building.hp,kind,remaining:spec.time,started:true});this.generation++;
    }
   }else if(type==="build"){
    if(units.length!==1||!isWorker(units[0].kind)||catalog[units[0].kind].race!==catalog[kind]?.race||catalog[kind]?.addonFor||!this.canBuild(actor,kind,input.x,input.y))return false;
    this.players[actor].minerals-=catalog[kind].minerals;
    this.players[actor].gas-=catalog[kind].gas;
    const gasNode=catalog[kind].gasBuilding?this.objects.find(o=>o.kind==="geyser"&&o.x===input.x&&o.y===input.y):null;
    const building=this.add(kind,actor,input.x,input.y,{remaining:catalog[kind].time,hp:Math.floor(catalog[kind].hp*fixedScale/10),shields:Math.floor((catalog[kind].shields??0)*fixedScale/10),worker:units[0].id,started:false,gasNode:gasNode?.id});
    if(gasNode)gasNode.occupiedBy=building.id;
    this.setOrder(units[0],{type:"construct",target:building.id});
   }else if(type==="cancel"){
    if(units.length!==1)return false;
    const building=units[0];
    if(building.unitMorph){cancelUnitMorph(this,building);}
    else if(building.research){
     this.players[actor].minerals+=building.research.minerals;this.players[actor].gas+=building.research.gas;building.research=null;
    }else if(building.kind==="egg"){
     this.players[actor].minerals+=catalog[building.morphKind].minerals;
     this.players[actor].gas+=catalog[building.morphKind].gas;
     this.destroy(building);
    }else if(building.remaining&&building.morphFrom){
     this.players[actor].minerals+=Math.floor(catalog[building.kind].minerals*3/4);
     this.players[actor].gas+=Math.floor(catalog[building.kind].gas*3/4);
     Object.assign(building,{kind:building.morphFrom,hp:Math.min(building.hp,catalog[building.morphFrom].hp*fixedScale),remaining:0,morphFrom:null,morphHp:null});this.generation++;
    }else if(building.remaining&&isBuilding(building.kind)){
     this.destroy(building);
     this.players[actor].minerals+=building.freeNydusExit?0:Math.floor(catalog[building.kind].minerals*3/4);
     this.players[actor].gas+=building.freeNydusExit?0:Math.floor(catalog[building.kind].gas*3/4);
     const worker=this.objects.find(o=>o.id===building.worker);
     if(worker&&building.started&&catalog[building.kind].race==="zerg"){
      const point=this.findFree(building.x,building.y);
      Object.assign(worker,{hp:building.droneHp,x:point.x,y:point.y});
      restartAnimation(this,worker);
     }
     if(worker?.order?.target===building.id)this.setOrder(worker,{type:"stop"});
    }else{
     if(!building.queue.length)return false;
     const item=building.queue.pop();
     this.players[actor].minerals+=catalog[item.kind].minerals;
     this.players[actor].gas+=catalog[item.kind].gas;
    }
   }else if(["move","attack-move","attack","gather","stop","hold"].includes(type)){
    if(units.some(unit=>["move","attack-move","gather"].includes(type)?!canMove(unit):!canMove(unit)&&!catalog[unit.kind].damage))return false;
    if(type==="gather"){
     const target=this.get(input.target);
     if(!units.some(unit=>isWorker(unit.kind))||!target||target.kind!=="mineral"&&!(catalog[target.kind].gasBuilding&&target.actor===actor&&!target.remaining)||!(target.kind==="mineral"?new Set(this.explored[actor]).has(tileIndex(this.map,target.x,target.y)):this.visible(actor).some(o=>o.id===input.target)))return false;
     if((input.x!==undefined||input.y!==undefined)&&(!Number.isSafeInteger(input.x)||!Number.isSafeInteger(input.y)||input.x<0||input.y<0||input.x>=this.map.width*tileSize||input.y>=this.map.height*tileSize))return false;
    }
    if(type==="attack"&&(!this.get(input.target)||this.get(input.target).stasisTicks||catalog[this.get(input.target).kind].invincible||units.some(unit=>unit.id===input.target)||!units.some(unit=>attackWeapon(unit,this.get(input.target)))||this.get(input.target).actor<0&&!this.get(input.target).neutralStructure&&!this.get(input.target).neutralUnit||!this.visible(actor).some(o=>o.id===input.target)))return false;
    const resource=type==="gather"?this.get(input.target):null,others=resource?units.filter(unit=>!isWorker(unit.kind)):[],goal=resource?{x:input.x??resource.x,y:input.y??resource.y}:null,destinations=["move","attack-move"].includes(type)?formationDestinations(this,units,{x:input.x,y:input.y}):others.length?formationDestinations(this,others,goal):null;
    for(const unit of units){
     const target=type==="attack"?this.get(input.target):null;
     if(type==="stop")stopFighters(this,unit);
     if(resource&&!isWorker(unit.kind))this.setOrder(unit,{type:"move",...goal,...destinations.get(unit.id)},Boolean(input.queue));
     else if(target&&!attackWeapon(unit,target))this.setOrder(unit,{type:"move",x:target.x,y:target.y,precise:true},Boolean(input.queue));
     else this.setOrder(unit,{type,x:input.x,y:input.y,target:input.target,...destinations?.get(unit.id)},Boolean(input.queue));
    }
   }else return false;
  }
  this.sequences[actor]=sequence;
  for(const id of input.units??[]){const object=this.get(id);if(object){initializeAnimation(this,object);initializeTurret(this,object);}}
  appendCommand(this,{...input,frame:this.frame});
  appendEvent(this,{type:"command",frame:this.frame,actor,command:type});
  this.finish();
  return true;
 }
 setOrder(unit,order,queued=false){
  invalidateTargetSearch(this);
  if(unit.flight&&["lift","land"].includes(unit.flight.phase)){if(!queued)unit.orders=[];if(unit.orders.length<8)unit.orders.push(order);return;}
  if(queued&&unit.order&&["stop","hold","patrol"].includes(unit.order.type))queued=false;
  if(queued&&unit.order){if(unit.orders.length<8)unit.orders.push(order);return;}
  if(unit.kind==="scv")releaseConstruction(this,unit);
  if(isWorker(unit.kind))releaseGathering(this,unit);
  stopAnimationWork(this,unit,"order-exit");
  stopAnimationAttack(this,unit,"order-exit");
  stopTurretAttack(this,unit,"order-exit");
  if(unit.nukeMissile&&order.type!=="nuke-track")cancelNuclear(this,unit);
  unit.retaliationTarget=null;unit.order=order;unit.path=[];unit.pathAt=-100;unit.gatherUntil=0;unit.casting=null;unit.workingAt=-1;unit.workStart=null;
  if(!queued)unit.orders=[];
 }
 advance(frames,automate=true){
  if(!Number.isSafeInteger(frames)||frames<0||frames>100000)throw Error("无效规则帧数");
  for(let index=0;index<frames&&this.winner===null;index++){
   if(automate)for(const player of this.players)if(player.automated&&!player.defeated&&this.frame%24===player.actor*3){
    for(const order of computerOrders(this,player.actor))this.command({...order,actor:player.actor,sequence:this.sequences[player.actor]+1});
   }
   this.frame++;
   beginTargetSearch(this);
   try{
   maintainGathering(this);
   this.fields=this.fields.filter(field=>field.until>this.frame);
   const scans=this.scans.length;this.scans=this.scans.filter(scan=>scan.until>this.frame);if(this.scans.length!==scans)this.updateVisibility();
   for(const object of this.objects){
    try{
    if(object.hp<=0)continue;
    if(object.neutralUnit){advanceStatuses(this,object);advanceAbilities(this,object);advanceVitals(this,object);continue;}
    if(object.cooldown>0)object.cooldown--;
    advanceStatuses(this,object);if(object.hp<=0)continue;
    const changingStance=advanceAbilities(this,object);
    advanceVitals(this,object);if(object.hp<=0)continue;
    if(advanceTankTransform(this,object))continue;
    if(disabled(object))continue;
    if(advanceOperationUnit(this,object))continue;
    if(advanceFlight(this,object))continue;
    if(changingStance)continue;
    if(advanceMerge(this,object))continue;
    maintainFighters(this,object);
    if(!object.remaining&&object.queue.length)this.produce(object);
    if(advanceFighter(this,object))continue;
    if(object.transporter){
     const transport=this.get(object.transporter);
     if(transport){object.x=transport.x;object.y=transport.y;}else this.destroy(object);
     continue;
    }
    if(object.unitMorph){advanceUnitMorph(this,object);continue;}
    if(object.kind==="egg"){this.hatchEgg(object);continue;}
    if(catalog[object.kind].depot&&catalog[object.kind].race==="zerg"&&(!object.remaining||object.morphFrom))this.spawnLarva(object);
    if(object.remaining>0){this.construct(object);continue;}
    if(object.research)this.research(object);
    if(object.order?.type==="unload"){this.unload(object);continue;}
    if(catalog[object.kind].garrison)this.garrison(object);
    if(canMove(object)||catalog[object.kind].damage||object.order?.type==="cast")this.act(object);
    }finally{finishAnimationFrame(this,object);finishTurretFrame(this,object);updateTargetSearch(this,object);}
   }
   for(const object of this.objects)if(object.hp>0&&object.transporter){const transport=this.get(object.transporter);if(transport){object.x=transport.x;object.y=transport.y;}}
   for(const object of this.objects)if(object.hp>0&&object.docked){const parent=this.get(object.fighterParent);if(parent){object.x=parent.x;object.y=parent.y;}}
   updateAuras(this);advanceProjectiles(this);
   advanceEcology(this);
   rememberCreep(this);
   if(this.frame%4===0)this.updateVisibility();
   this.finish();
   }finally{endTargetSearch(this);}
  }
 }
 research(building){
  if(isBuilding(building.kind)&&isFlying(building)||catalog[building.kind].requiresPower&&!this.powered(building.actor,building)||catalog[building.kind].addonFor&&!this.get(building.parent))return;
  const project=building.research;
  project.remaining--;
  if(project.remaining>0)return;
  this.players[building.actor].upgrades[project.kind]=project.level;building.research=null;
  appendEvent(this,{type:"researched",frame:this.frame,actor:building.actor,id:building.id,kind:project.kind,level:project.level});
 }
 construct(building){
  const worker=this.get(building.worker);
  const race=catalog[building.kind].race;
  if(building.morphFrom||catalog[building.kind].addonFor||building.freeNydusExit){
   if(catalog[building.kind].addonFor&&!this.get(building.parent))return;
   growConstruction(building);building.remaining--;
   if(!building.remaining){building.morphFrom=null;building.morphHp=null;appendEvent(this,{type:"constructed",frame:this.frame,actor:building.actor,id:building.id,kind:building.kind});}
   return;
  }
  if(race==="terran"&&!activeBuilder(this,building))return;
  if(!building.started){
   if(!worker||worker.order?.type!=="construct"||worker.order.target!==building.id||boxDistance(worker,building)>4096**2)return;
   building.started=true;
   if(race==="protoss")finishWorkerOrder(this,worker);
   if(race==="zerg"){building.droneHp=worker.hp;worker.hp=0;this.generation++;}
  }
  if(race==="terran"&&(!activeBuilder(this,building)||boxDistance(worker,building)>4096**2))return;
  if(race==="terran")working(this,worker,building,"construct");
  growConstruction(building);building.remaining--;
  if(!building.remaining){
   appendEvent(this,{type:"constructed",frame:this.frame,actor:building.actor,id:building.id,kind:building.kind});
   if(worker?.hp>0&&worker.order?.type==="construct"&&worker.order.target===building.id)finishWorkerOrder(this,worker);
  }
 }
 spawnLarva(hatchery){
  const larvae=this.owned(hatchery.actor,"larva").filter(o=>o.hatchery===hatchery.id);
  if(larvae.length>=3){hatchery.larvaAt=this.frame+342;return;}
  if(this.frame<(hatchery.larvaAt??0))return;
  const point=this.findFree(hatchery.x+(larvae.length-1)*tileSize,hatchery.y+2*tileSize);
  this.add("larva",hatchery.actor,point.x,point.y,{hatchery:hatchery.id});
  hatchery.larvaAt=this.frame+342;
 }
 hatchEgg(egg){
  if(egg.remaining>0)egg.remaining--;
  if(egg.remaining)return;
  const kind=egg.morphKind,spec=catalog[kind];
  egg.hp=0;this.generation++;
  for(let index=0;index<(spec.count??1);index++){
   const point=spec.flying?{x:egg.x,y:egg.y}:this.findFree(egg.x,egg.y);
   const unit=this.add(kind,egg.actor,point.x,point.y);applyRally(this,unit,this.get(egg.hatchery));
   appendEvent(this,{type:"trained",frame:this.frame,actor:egg.actor,kind,id:unit.id});
  }
 }
 produce(building){
  if(isBuilding(building.kind)&&isFlying(building)||catalog[building.kind].requiresPower&&!this.powered(building.actor,building)||catalog[building.kind].addonFor&&!this.get(building.parent))return;
  const current=building.queue[0];
  if(current.remaining>0)current.remaining--;
  if(current.remaining)return;
  const spec=catalog[current.kind],supply=this.supply(building.actor,spec.race);
  if(spec.supplyHalf>0&&supply.usedHalf+spec.supplyHalf>supply.capacityHalf)return;
  const point=spec.flying||spec.fighter?{x:building.x,y:building.y}:this.findFree(building.x,building.y+((catalog[building.kind].h+1)*tileSize)/2);
  const unit=this.add(current.kind,building.actor,point.x,point.y,spec.fighter?{fighterParent:building.id,docked:true,fighterPhase:"docked"}:current.kind==="nuclear-missile"?{docked:true,nukeSilo:building.id,nukePhase:"ready"}:{});
  if(current.kind==="nuclear-missile")building.nuke=unit.id;
  building.queue.shift();applyRally(this,unit,building);
  appendEvent(this,{type:"trained",frame:this.frame,actor:building.actor,kind:current.kind,id:unit.id});
 }
 act(unit){
  if(unit.orders.length&&["stop","hold"].includes(unit.order?.type)){unit.order=unit.orders.shift();unit.path=[];unit.pathAt=-100;}
  const spec=catalog[unit.kind],order=unit.order;
  if(spec.requiresPower&&!this.powered(unit.actor,unit)||unit.burrowed&&!spec.requiresBurrow)return;
  preparePatrol(unit);
  if(advanceMaintenance(this,unit)||advanceFollow(this,unit)||advanceOperationOrder(this,unit)||advanceRecharge(this,unit)||advanceSpell(this,unit)||advanceMedic(this,unit)||advanceArsenal(this,unit))return;
  if(spec.damage&&(!spec.requiresBurrow||unit.burrowed)&&(!order||["stop","hold","attack-move","attack","patrol"].includes(order.type))){
   let enemy=order?.type==="attack"?this.get(order.target):null;
   if(enemy&&!unitVisible(this,unit.actor,enemy))enemy=null;
   if(!enemy&&order?.type!=="attack"){
    const attacker=this.get(unit.retaliationTarget),reach=attacker?attackRange(this,unit,attacker)+spec.radius+catalog[attacker.kind].radius:0;
    if(attacker&&hostile(this,unit.actor,attacker.actor)&&!attacker.stasisTicks&&!catalog[attacker.kind].invincible&&attackWeapon(unit,attacker)&&unitVisible(this,unit.actor,attacker)&&insideRange(unit,attacker,order?.type==="hold"||!canMove(unit)?reach:spec.sight*tileSize))enemy=attacker;
    else unit.retaliationTarget=null;
   }
   if(!enemy){
    const hostileMask=this.players.reduce((mask,player)=>hostile(this,unit.actor,player.actor)?mask|1<<player.actor:mask,0),searchRadius=Math.max((Math.max(spec.sight,spec.seek??0)+4)*tileSize,Math.max(spec.groundWeapon?.range??0,spec.airWeapon?.range??0)+4*tileSize)+spec.radius+maximumRadius,left=unit.x-searchRadius,right=unit.x+searchRadius,top=unit.y-searchRadius,bottom=unit.y+searchRadius;
    const candidates=[];
    for(const object of nearbyTargets(this,left,right,top,bottom,hostileMask)){
     if(object.hp<=0||object.actor<0||!(hostileMask&(1<<object.actor))||object.x<left||object.x>right||object.y<top||object.y>bottom||object.stasisTicks||catalog[object.kind].invincible||!(isFlying(object)?spec.airWeapon:spec.groundWeapon))continue;
     if(!insideRange(unit,object,order?.type==="hold"||!canMove(unit)?attackRange(this,unit,object)+spec.radius+catalog[object.kind].radius:spec.sight*tileSize)||!unitVisible(this,unit.actor,object)||object.kind==="mineral"&&object.amount<=0||object.kind==="geyser"&&this.get(object.occupiedBy))continue;
     candidates.push(object);
    }
    const reachable=candidates.filter(o=>weaponReach(this,unit,o));
    enemy=(reachable.length?reachable:candidates).sort((a,b)=>Number(Boolean(catalog[b.kind].damage))-Number(Boolean(catalog[a.kind].damage))||Number(isBuilding(b.kind))-Number(isBuilding(a.kind))||squareDistance(unit,a)-squareDistance(unit,b)||a.id-b.id)[0];
   }
   if(enemy){
    aimTurret(this,unit,enemy);
    if(weaponReach(this,unit,enemy))this.attack(unit,enemy);
    else if(order?.type!=="hold"&&canMove(unit))this.move(unit,enemy);
    return;
   }
  }
  if(!order)return;
  if(advancePatrol(this,unit))return;
  if(order.type==="board"){this.board(unit);}
  else if(order.type==="pickup"){
   const passenger=this.get(order.target);
   if(!passenger||passenger.transporter||passenger.order?.type!=="board"||passenger.order.target!==unit.id){this.setOrder(unit,{type:"stop"});return;}
   this.move(unit,passenger);
  }else if(order.type==="construct"){advanceConstructionOrder(this,unit);}
  else if(order.type==="gather"){this.harvest(unit);}
  else if(["move","attack-move"].includes(order.type)){
   const reached=this.move(unit,order);
   if(reached){
    if(order.formation)unit.settledMove={formationKey:order.formationKey,anchorX:order.anchorX,anchorY:order.anchorY,x:unit.x,y:unit.y};
    unit.order=unit.orders.shift()??{type:"stop"};unit.path=[];
   }
  }else if(order.type==="attack"&&!this.get(order.target))this.setOrder(unit,{type:"stop"});
 }
 attack(unit,enemy){
  if(catalog[unit.kind].fighterKind||unit.cooldown||disabled(unit)||!isFlying(unit)&&underField(this,unit,"disruption-web"))return;
  const weapon=attackWeapon(unit,enemy);
  if(!weapon)return;
  const cooldown=weapon.cooldown+Math.max(Math.floor(weapon.cooldown/8),3)*unit.acidSpores.length,modifier=Number(unit.stimTicks>0)+Number(unit.kind==="zergling"&&Boolean(upgradeLevel(this,unit.actor,"adrenal-glands")))-Number(unit.ensnareTicks>0);
  unit.cooldown=Math.max(5,Math.min(250,modifier>0?Math.floor(cooldown/2):modifier<0?cooldown+Math.floor(cooldown/4):cooldown));
  launchAttack(this,unit,enemy,weapon);
  if(unit.hp>0){if(unit.turret)startTurretAttack(this,unit,isFlying(enemy));else startAnimationAttack(this,unit,isFlying(enemy));}
 }
 harvest(unit){
  advanceHarvest(this,unit);
 }
 move(unit,destination){
  if(unit.burrowed||disabled(unit))return false;
  stopAnimationWork(this,unit,"work-left");
  stopAnimationAttack(this,unit,"chase-or-move");
  stopTurretAttack(this,unit,"chase-or-move");
  animationMovement(this,unit,"waiting");
  if(isFlying(unit))destination=airPoint(this,unit,destination);
  const arrivalRadius=destination.precise?0:1400;
  if(insideRange(unit,destination,arrivalRadius)){
   if(isFlying(unit)){unit.x=destination.x;unit.y=destination.y;}
   animationMovement(this,unit,"arrived");
   return true;
  }
  if(destination.formation){
   const distance=squareDistance(unit,destination),pixels=Math.floor(Math.sqrt(distance)/fixedScale);
   if(unit.arrivalX!==destination.x||unit.arrivalY!==destination.y){unit.arrivalX=destination.x;unit.arrivalY=destination.y;unit.arrivalBest=pixels;unit.arrivalStalled=0;unit.crowdedArrivalFrames=0;}
   if(pixels<unit.arrivalBest){unit.arrivalBest=pixels;unit.arrivalStalled=0;}else unit.arrivalStalled++;
   const radius=catalog[unit.kind].radius+maximumRadius+tileSize,crowded=distance<=(3*tileSize)**2&&movementTargets(this,unit.x-radius,unit.x+radius,unit.y-radius,unit.y+radius).some(other=>other.id!==unit.id&&other.actor===unit.actor&&other.hp>0&&!isHidden(other)&&!other.burrowed&&catalog[other.kind].solid&&!isFlying(other)&&(!other.order||["stop","hold","construct"].includes(other.order.type))&&squareDistance(unit,other)<(catalog[unit.kind].radius+catalog[other.kind].radius+tileSize)**2);
   unit.crowdedArrivalFrames=crowded?unit.crowdedArrivalFrames+1:0;
   if(crowded&&(unit.arrivalStalled>=48||unit.crowdedArrivalFrames>=96)){animationMovement(this,unit,"arrived");return true;}
  }
  const goal=tileIndex(this.map,destination.x,destination.y);
  if(!unit.path.length&&unit.goal===goal&&this.frame-unit.pathAt<12){animationMovement(this,unit,"blocked");return false;}
  if(!unit.path.length||unit.goal!==goal||unit.pathGeneration!==this.generation&&this.frame-unit.pathAt>=24){
   if(unit.pathAt===this.frame)return false;
   unit.path=isFlying(unit)?[{x:destination.x,y:destination.y}]:pathTo(this,unit,destination);unit.pathAt=this.frame;unit.pathGeneration=this.generation;unit.goal=goal;
   unit.waypointX=null;unit.waypointY=null;unit.stalledSteps=0;
  }
  const next=unit.path[0];
  if(!next){animationMovement(this,unit,"blocked");return false;}
  if(unit.waypointX!==next.x||unit.waypointY!==next.y){unit.waypointX=next.x;unit.waypointY=next.y;unit.waypointDistance=squareDistance(unit,next);unit.stalledSteps=0;}
  const dx=next.x-unit.x,dy=next.y-unit.y,length=Math.max(1,Math.floor(Math.sqrt(dx*dx+dy*dy))),speed=movementSpeed(this,unit);
  let x=length<=speed?next.x:unit.x+Math.trunc(dx*speed/length),y=length<=speed?next.y:unit.y+Math.trunc(dy*speed/length);
  const clearance=catalog[unit.kind].radius+maximumRadius+speed,neighbors=isFlying(unit)||isWorker(unit.kind)&&unit.order?.type==="gather"?[]:movementTargets(this,unit.x-clearance,unit.x+clearance,unit.y-clearance,unit.y+clearance);
  let collisionData=movementBuffers.get(this),collisionKnown=0,collisionCount=0;if(!collisionData){collisionData=[];movementBuffers.set(this,collisionData);}const repairTarget=destination.repairTarget?this.get(destination.repairTarget):null;
  const clear=(px,py)=>{
   if(isFlying(unit))return px>=0&&py>=0&&px<this.map.width*tileSize&&py<this.map.height*tileSize;
   if(repairTarget)return repairPositionClear(this,unit,repairTarget,{x:px,y:py});
   if(!terrainFree(this.map,px,py)||this.blockedTiles()[tileIndex(this.map,px,py)])return false;
   for(let index=0;index<collisionCount||collisionKnown<neighbors.length;index++){
    if(index>=collisionCount){
     while(collisionKnown<neighbors.length){const other=neighbors[collisionKnown++],spec=catalog[other.kind],radius=catalog[unit.kind].radius+(spec?.radius??0),reach=radius+speed,dx=other.x-unit.x,dy=other.y-unit.y,active=other.id!==unit.id&&dx>-reach&&dx<reach&&dy>-reach&&dy<reach&&!(unit.order?.type==="merge"&&unit.order.target===other.id)&&other.hp>0&&!isHidden(other)&&!other.burrowed&&spec.solid&&!isFlying(other)&&!(isWorker(unit.kind)&&unit.order?.type==="gather")&&!(isWorker(other.kind)&&other.order?.type==="gather");if(!active)continue;const at=collisionCount++*4;collisionData[at]=other.x;collisionData[at+1]=other.y;collisionData[at+2]=radius*radius;collisionData[at+3]=-1;break;}
     if(index>=collisionCount)break;
    }
    const at=index*4,distance=(px-collisionData[at])**2+(py-collisionData[at+1])**2;if(distance>=collisionData[at+2])continue;let before=collisionData[at+3];if(before<0){before=(unit.x-collisionData[at])**2+(unit.y-collisionData[at+1])**2;collisionData[at+3]=before;}if(distance<before)return false;
   }
   return true;
  };
  if(!clear(x,y)){
   if(unit.path.length>1&&!next.partial&&tileIndex(this.map,unit.x,unit.y)===tileIndex(this.map,next.x,next.y)){unit.path.shift();animationMovement(this,unit,"blocked");return false;}
   unit.blockedSteps=(unit.blockedSteps??0)+1;
   if(unit.blockedSteps>=24){unit.path=[];unit.blockedSteps=0;animationMovement(this,unit,"blocked");return false;}
   let side=false;for(let choice=0;choice<2;choice++){const horizontal=Math.abs(dx)>=Math.abs(dy)?choice===0:choice===1,candidateX=horizontal?unit.x+Math.sign(dx)*Math.min(Math.abs(dx),speed):unit.x,candidateY=horizontal?unit.y:unit.y+Math.sign(dy)*Math.min(Math.abs(dy),speed);if(candidateX===unit.x&&candidateY===unit.y)continue;if(clear(candidateX,candidateY)){x=candidateX;y=candidateY;side=true;break;}}
   for(let choice=0;choice<7&&!side;choice++){let vx,vy;if(choice===0){vx=dy;vy=-dx;}else if(choice===1){vx=-dy;vy=dx;}else if(choice===2){vx=dx+dy;vy=dy-dx;}else if(choice===3){vx=dx-dy;vy=dy+dx;}else if(choice===4){vx=-dx+dy;vy=-dx-dy;}else if(choice===5){vx=-dx-dy;vy=dx-dy;}else{vx=-dx;vy=-dy;}const distance=Math.max(1,Math.floor(Math.sqrt(vx*vx+vy*vy))),candidateX=unit.x+Math.trunc(vx*speed/distance),candidateY=unit.y+Math.trunc(vy*speed/distance);if(clear(candidateX,candidateY)){x=candidateX;y=candidateY;side=true;break;}}
   if(!side){if(this.frame%24===unit.id%24)unit.path=[];animationMovement(this,unit,"blocked");return false;}
  }else unit.blockedSteps=0;
  unit.x=x;unit.y=y;
  unit.heading=(Math.round(Math.atan2(dx,-dy)*16/Math.PI)+32)%32;
  setAnimationHeading(unit,unit.heading);animationMovement(this,unit,"moving");
  if(unit.x===next.x&&unit.y===next.y){unit.path.shift();if(next.partial&&!["construct","gather","board","pickup","unload"].includes(unit.order?.type)){animationMovement(this,unit,"arrived");return true;}}
  else{
   const distance=squareDistance(unit,next);
   if(distance<unit.waypointDistance){unit.waypointDistance=distance;unit.stalledSteps=0;}
   else unit.stalledSteps++;
   if(unit.stalledSteps>=24){unit.path=[];unit.stalledSteps=0;}
  }
  const reached=insideRange(unit,destination,arrivalRadius);
  if(reached&&isFlying(unit)){unit.x=destination.x;unit.y=destination.y;}
  if(reached)animationMovement(this,unit,"arrived");
  return reached;
 }
 defeat(actor){
  if(this.players[actor].defeated)return;
  this.players[actor].defeated=true;
  for(const unit of this.owned(actor)){
   this.setOrder(unit,{type:"stop"});if(isWorker(unit.kind))releaseGathering(this,unit);if(unit.kind==="scv")releaseConstruction(this,unit);
   Object.assign(unit,{actor:-1,neutralUnit:true,neutralStructure:isBuilding(unit.kind),queue:[],orders:[],order:{type:"stop"},path:[],research:null,casting:null,flight:null,landingSite:null,worker:null,passiveCloak:false});
  }
  this.generation++;this.updateVisibility();appendEvent(this,{type:"defeated",frame:this.frame,actor});
 }
 finish(){
  if(this.winner!==null)return;
  for(const player of this.players)if(!player.defeated&&!this.owned(player.actor).some(o=>isBuilding(o.kind)))this.defeat(player.actor);
  const active=this.players.filter(player=>!player.defeated);
  if(!active.length){this.winner=-1;this.winners=[];}
  else if(active.every(player=>allied(this,active[0].actor,player.actor))){this.winners=active.map(player=>player.actor);this.winner=this.winners[0];}
 }
 checkpoint(){
  return clone(matchState(this));
 }
 fork(){
  const {explored,visibleTiles,knownCreep,ecology,tape,events,...fields}=matchState(this),{creep,...schedule}=ecology,state=copyRunning({...fields,ecology:schedule});
  state.tape=copyLedger(tape);state.events=copyLedger(events);state.explored=explored.map(tiles=>tiles.slice());state.visibleTiles=visibleTiles;state.knownCreep=knownCreep.map(tiles=>tiles.slice());state.ecology=Object.fromEntries(Object.keys(ecology).map(key=>[key,key==="creep"?creep.slice():state.ecology[key]]));return restoreMatch(this.map,state,true);
 }
 static restore(map,state){return restoreMatch(map,state);}
 worldChecksum(){return digest({mapHash:this.map.sourceHash,initialSeed:this.initialSeed,frame:this.frame,seed:this.seed,objects:this.objects,projectiles:this.projectiles,scans:this.scans,fields:this.fields,nextSpellId:this.nextSpellId,ecology:this.ecology,minerals:this.players.map(p=>[p.race,p.team,p.minerals,p.gas,p.defeated,p.upgrades]),winner:this.winner,winners:this.winners,nextId:this.nextId,nextProjectileId:this.nextProjectileId});}
 checksum(){return digest({world:this.worldChecksum(),sequences:this.sequences,automated:this.players.map(p=>p.automated),explored:this.explored,visibleTiles:this.visibility.map(tiles=>[...tiles]),knownCreep:this.knownCreep});}
}
