import {catalog,races,tileSize,fixedScale,squareDistance,isFlying,matchesKind} from "./catalog.mjs";
import {researchCatalog,researchCost} from "./research.mjs";
import {canManufacture} from "./arsenal.mjs";
import {hostile} from "./diplomacy.mjs";
import {computerPlans} from "./computer-plan.mjs";
import {buildComputer,trainComputer} from "./computer-economy.mjs";
import {pathTo,economyAccess,preservesEconomyAccess} from "./pathing.mjs";
import {relocateForAddon} from "./computer-flight.mjs";
import {hasBasicArmy} from "./computer-context.mjs";
import {preservesGroundAccess} from "./computer-navigation.mjs";

function desiredUnits(context,plan,kind){
 let wanted=plan.army[kind]??0;for(const [target,quota]of Object.entries(plan.army)){const spec=catalog[target];if(spec.unitMorphFrom===kind&&context.game.hasRequirements(context.actor,target))wanted+=Math.max(0,quota-context.count(target));if(spec.mergeFrom===kind)wanted+=2*Math.max(0,quota-context.count(target));}return wanted;
}
function warPlan(context,race){
 const plan=computerPlans[race];if(context.armyLosses<12||context.wallet.minerals<2000||context.own.filter(unit=>catalog[unit.kind].worker&&!unit.hallucination).length<24)return plan;const scale=Math.min(6,1+Math.floor(context.armyLosses/12)),production=race==="terran"?["barracks","factory"]:race==="protoss"?["gateway"]:["hatchery"],frontline=["marine","goliath","zealot","dragoon","zergling","hydralisk"];
 return {...plan,structures:plan.structures.map(([kind,count])=>[kind,production.includes(kind)?count*scale:count]),army:Object.fromEntries(Object.entries(plan.army).map(([kind,count])=>[kind,frontline.includes(kind)?count*scale:count]))};
}
function morphBuilding(context,kind){
 const {game,actor}=context,spec=catalog[kind],source=context.own.find(unit=>unit.kind===spec.morphFrom&&context.ready(unit)&&!unit.queue.length&&!unit.research);if(!source||!game.hasRequirements(actor,kind)||!context.emit({type:"morph",kind,units:[source.id]},spec))return false;context.adjust(kind,1);return true;
}
function addTechnology(context,plan,race){
 const {game,actor,own}=context,workers=own.filter(unit=>catalog[unit.kind].worker&&!unit.hallucination).length;
 const opening=races[race].production;if(!context.count(opening)){buildComputer(context,opening);return;}if(race==="zerg"&&!game.hasStructure(actor,opening))return;
 const economicWorkers=race==="zerg"?workers-own.filter(unit=>catalog[unit.kind].worker&&catalog[unit.kind].race==="zerg"&&unit.order?.type==="construct").length-context.plannedBuildings.filter(unit=>catalog[unit.kind].race==="zerg").length:workers;
 const choices=plan.structures.filter(([kind,wanted])=>context.count(kind)<wanted&&!catalog[kind].gasBuilding&&!(workers<8&&kind!==races[catalog[kind].race].production)&&(race!=="zerg"||catalog[kind].morphFrom||kind===opening||economicWorkers>12)&&context.afford(catalog[kind])&&game.hasRequirements(actor,kind)),offset=choices.length?Math.floor(game.frame/24)%choices.length:0;for(const [kind]of [...choices.slice(offset),...choices.slice(0,offset)])if(catalog[kind].morphFrom?morphBuilding(context,kind):buildComputer(context,kind))break;
 for(const kind of plan.addons){const spec=catalog[kind],wanted=["machine-shop","control-tower"].includes(kind)?own.filter(unit=>unit.kind===spec.addonFor).length:1;if(context.count(kind)>=wanted||!context.afford(spec)||!game.hasRequirements(actor,kind))continue;const parent=own.find(unit=>unit.kind===spec.addonFor&&context.ready(unit)&&!isFlying(unit)&&!unit.queue.length&&!unit.research&&!game.get(unit.addon));if(!parent)continue;const point={x:parent.x+(catalog[parent.kind].w+spec.w)*tileSize/2,y:parent.y+(catalog[parent.kind].h-spec.h)*tileSize/2},legal=game.canBuild(actor,kind,point.x,point.y),safe=legal&&preservesGroundAccess(context,kind,point)&&preservesEconomyAccess(game,actor,kind,point,economyAccess(game,actor));if(safe&&context.emit({type:"addon",kind,units:[parent.id]},spec)){context.reserveBuilding(kind,point,parent);break;}if(!safe&&relocateForAddon(context,parent,kind))break;}
}
function morphUnits(context,plan){
 for(const [kind,wanted]of Object.entries(plan.army)){const spec=catalog[kind];if(!spec.unitMorphFrom||!context.game.hasRequirements(context.actor,kind))continue;let missing=wanted-context.count(kind);for(const source of context.own.filter(unit=>unit.kind===spec.unitMorphFrom&&context.ready(unit)&&!unit.burrowed&&!unit.queue.length)){if(missing<=0)break;const extra=Math.max(0,spec.supplyHalf-catalog[source.kind].supplyHalf),supply=context.game.supply(context.actor,spec.race);if(supply.usedHalf+supply.reservedHalf+extra>supply.capacityHalf)continue;if(context.emit({type:"morph",kind,units:[source.id]},spec,kind,extra)){context.adjust(source.kind,-1);missing--;}}}
 for(const [kind,wanted]of Object.entries(plan.army)){const spec=catalog[kind];if(!spec.mergeFrom)continue;const sources=context.own.filter(unit=>unit.kind===spec.mergeFrom&&context.ready(unit)&&!unit.hallucination).sort((a,b)=>a.id-b.id),keep=plan.army[spec.mergeFrom]??0;while(sources.length-keep>=2&&context.count(kind)<wanted){const pairs=[];for(let first=0;first<sources.length;first++)for(let second=first+1;second<sources.length;second++)pairs.push([sources[first],sources[second]]);pairs.sort(([a,b],[c,d])=>squareDistance(a,b)-squareDistance(c,d)||a.energy+b.energy-c.energy-d.energy||a.id-c.id||b.id-d.id);const pair=pairs.find(([first,second])=>{const end=pathTo(context.game,first,second).at(-1);return end&&squareDistance(end,second)<=((kind==="dark-archon"?20:2)*fixedScale)**2;});if(!pair||!context.emit({type:"merge",kind,units:pair.map(unit=>unit.id)}))break;context.adjust(spec.mergeFrom,-2);context.adjust(kind,1);for(const unit of pair)sources.splice(sources.indexOf(unit),1);}}
}
function produceArmy(context,plan){
 const {game,actor}=context,airThreat=context.visible.some(unit=>hostile(game,actor,unit.actor)&&isFlying(unit)),detectorNeeded=context.visible.some(unit=>hostile(game,actor,unit.actor)&&(unit.cloaked||unit.burrowed||catalog[unit.kind].permanentCloak))&&!context.own.some(unit=>catalog[unit.kind].detector&&!unit.remaining),entries=Object.entries(plan.army);
 for(const producer of context.own){if(!context.ready(producer))continue;const candidates=entries.filter(([kind])=>catalog[kind].producer===producer.kind&&context.count(kind)<desiredUnits(context,plan,kind)&&game.hasRequirements(actor,kind)).sort(([a],[b])=>{const first=catalog[a],second=catalog[b],pa=detectorNeeded&&first.detector?-2:airThreat&&first.airWeapon?-1:0,pb=detectorNeeded&&second.detector?-2:airThreat&&second.airWeapon?-1:0;return pa-pb||context.count(a)*desiredUnits(context,plan,b)-context.count(b)*desiredUnits(context,plan,a)||entries.findIndex(([kind])=>kind===a)-entries.findIndex(([kind])=>kind===b);});for(const [kind]of candidates)if(trainComputer(context,producer,kind))break;}
 for(const unit of context.own){const kind=catalog[unit.kind].fighterKind;if(kind&&context.ready(unit)&&canManufacture(game,unit,kind))trainComputer(context,unit,kind);}
}
function recoverBasicArmy(context,race){
 const {game,actor}=context,kind=races[race].soldier,spec=catalog[kind];if(context.count(kind)>=6||!game.hasRequirements(actor,kind)||context.visible.some(unit=>hostile(game,actor,unit.actor)&&isFlying(unit)&&Boolean(catalog[unit.kind].damage||catalog[unit.kind].airWeapon?.damage)))return;
 for(const producer of context.own.filter(unit=>unit.kind===spec.producer)){if(context.count(kind)>=6)break;trainComputer(context,producer,kind,true);}
}
function researchTechnology(context,plan,coreOnly,reserve=false){
 const {game,actor}=context,priorities=plan.research;
 for(const producer of context.own){if(!catalog[producer.kind].building||!context.ready(producer)||producer.queue.length||producer.research)continue;const candidates=Object.entries(researchCatalog).filter(([kind,spec])=>spec.race===catalog[producer.kind].race&&matchesKind(producer.kind,spec.producer)&&(!coreOnly||priorities.includes(kind))&&!context.researching.has(kind)&&game.canResearch(actor,kind,producer,reserve)).sort(([a],[b])=>{const pa=priorities.indexOf(a),pb=priorities.indexOf(b);return (pa<0?100:pa)-(pb<0?100:pb)||(game.players[actor].upgrades[a]??0)-(game.players[actor].upgrades[b]??0)||(a<b?-1:a>b?1:0);});for(const [kind]of candidates){const price=researchCost(kind,game.players[actor].upgrades[kind]??0);if(context.emit({type:"research",kind,units:[producer.id]},price)){context.researching.add(kind);break;}if(reserve){if(!context.researchBudgetReserved){context.reserveBudget(price);context.researchBudgetReserved=true;}break;}}}
}
export function developTechnology(context){
 const offset=Math.floor(context.game.frame/24)%context.races.length,upgradesFirst=hasBasicArmy(context);
 for(let index=0;index<context.races.length;index++){const race=context.races[(index+offset)%context.races.length],plan=warPlan(context,race),earlyArmy=race==="zerg"&&!upgradesFirst&&context.game.hasStructure(context.actor,"spawning-pool");if(!upgradesFirst)recoverBasicArmy(context,race);morphUnits(context,plan);if(earlyArmy)produceArmy(context,plan);researchTechnology(context,plan,true,upgradesFirst);if(upgradesFirst)researchTechnology(context,plan,false,true);if(!earlyArmy)addTechnology(context,plan,race);if(!earlyArmy)produceArmy(context,plan);if(!upgradesFirst)researchTechnology(context,plan,false);}
 if(context.needPower&&!context.plannedBuildings.some(unit=>unit.kind==="pylon")&&!context.own.some(unit=>unit.kind==="pylon"&&unit.remaining))buildComputer(context,"pylon");
}
