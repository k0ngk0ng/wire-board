import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,squareDistance,isHidden,isFlying} from "./catalog.mjs";
import source from "./research-data.json" with {type:"json"};
import data from "./spell-data.json" with {type:"json"};
import {upgradeLevel} from "./research.mjs";
import {unitVisible,rectangleDistance} from "./abilities.mjs";
import {allied} from "./diplomacy.mjs";
import {launchAttack,weaponDamage} from "./combat.mjs";
import {randomInteger} from "./random.mjs";
import {tileIndex} from "./pathing.mjs";
import {executeArcane} from "./arcane.mjs";

const definitions={
 "spider-mines":{id:3,label:"蜘蛛雷",users:["vulture"],target:"point"},
 infestation:{id:12,label:"感染",users:["queen"],target:"infest"},
 "stim-packs":{id:0,label:"兴奋剂",users:["marine","firebat"],target:"self"},
 lockdown:{id:1,label:"锁定",users:["ghost"],target:"mechanical",weapon:32},
 "emp-shockwave":{id:2,label:"EMP 冲击波",users:["science-vessel"],target:"point",weapon:33},
 "scanner-sweep":{id:4,label:"雷达扫描",users:["comsat-station"],target:"point",global:true},
 "defensive-matrix":{id:6,label:"防护罩",users:["science-vessel"],target:"unit"},
 irradiate:{id:7,label:"辐射",users:["science-vessel"],target:"unit",weapon:34},
 "yamato-gun":{id:8,label:"大和炮",users:["battlecruiser"],target:"weapon",weapon:30},
 restoration:{id:24,label:"恢复",users:["medic"],target:"unit",weapon:102,commandIcon:367},
 "optical-flare":{id:30,label:"致盲",users:["medic"],target:"unit",weapon:107},
 healing:{id:34,label:"治疗",users:["medic"],target:"heal"},
 parasite:{id:18,label:"寄生",users:["queen"],target:"weapon",weapon:56},
 "spawn-broodlings":{id:13,label:"产卵",users:["queen"],target:"broodlings",weapon:57},
 ensnare:{id:17,label:"诱捕",users:["queen"],target:"point",weapon:58},
 "dark-swarm":{id:14,label:"黄雾",users:["defiler"],target:"point",weapon:59},
 plague:{id:15,label:"瘟疫",users:["defiler"],target:"point",weapon:60},
 consume:{id:16,label:"吞噬",users:["defiler"],target:"consume",weapon:61},
 "psionic-storm":{id:19,label:"心灵风暴",users:["high-templar"],target:"point",weapon:84},
 hallucination:{id:20,label:"幻象",users:["high-templar"],target:"hallucination"},
 recall:{id:21,label:"召回",users:["arbiter"],target:"point",global:true,delay:22},
 "stasis-field":{id:22,label:"停滞场",users:["arbiter"],target:"point",weapon:83},
 "disruption-web":{id:25,label:"分裂网",users:["corsair"],target:"point",weapon:101},
 "mind-control":{id:27,label:"精神控制",users:["dark-archon"],target:"control"},
 feedback:{id:29,label:"反馈",users:["dark-archon"],target:"energy"},
 maelstrom:{id:31,label:"漩涡",users:["dark-archon"],target:"point",weapon:108}
};
export const spellCatalog=Object.fromEntries(Object.entries(definitions).map(([kind,definition])=>[kind,{...source.technologies[definition.id],...definition,weapon:definition.weapon===undefined?null:data.weapons[definition.weapon]}]));
export function disabled(unit){return unit.lockdownTicks>0||unit.stasisTicks>0||unit.maelstromTicks>0;}
export function spellKnown(game,unit,kind){const spec=spellCatalog[kind];return Boolean(spec&&!unit.hallucination&&spec.users.includes(unit.kind)&&(spec.inherent||upgradeLevel(game,unit.actor,kind)));}
function validPoint(game,point){return Number.isSafeInteger(point.x)&&Number.isSafeInteger(point.y)&&point.x>=0&&point.y>=0&&point.x<game.map.width*tileSize&&point.y<game.map.height*tileSize;}
function healable(game,unit,target){return Boolean(target&&target.id!==unit.id&&!target.hallucination&&allied(game,unit.actor,target.actor)&&!isHidden(target)&&!target.remaining&&!disabled(target)&&catalog[target.kind].organic&&!catalog[target.kind].building&&!isFlying(target)&&target.hp>0&&target.hp<catalog[target.kind].hp*fixedScale);}
function targetValid(game,unit,spec,input){
 if(spec.target==="self")return true;
 if(spec.target==="point")return validPoint(game,input);
 const target=game.get(input.target);if(spec.target==="heal")return target?healable(game,unit,target):input.target===undefined&&validPoint(game,input);
 if(!target||isHidden(target)||target.actor<0||!unitVisible(game,unit.actor,target)||target.stasisTicks>0)return false;
 if((spec.target!=="weapon"||spec.weapon?.targets&16)&&catalog[target.kind].building)return false;
 if(catalog[target.kind].invincible)return false;
 if(spec.target==="control")return target.actor!==unit.actor&&!["larva","egg","lurker-egg","cocoon","spider-mine","interceptor","scarab","nuclear-missile"].includes(target.kind);
 if(spec.target==="energy")return catalog[target.kind].hasEnergy&&!target.hallucination;
 if(spec.target==="hallucination")return target.kind!=="interceptor";
 if(spec.target==="consume")return target.id!==unit.id&&target.actor===unit.actor&&catalog[target.kind].race!=="terran"&&target.kind!=="larva";
 if(spec.target==="broodlings")return !isFlying(target)&&!catalog[target.kind].robotic;
 return spec.target!=="mechanical"||catalog[target.kind].mechanical;
}
export function issueSpell(game,units,input){
 const spec=spellCatalog[input.kind];
 if(!spec||units.some(unit=>!spellKnown(game,unit,input.kind)||disabled(unit)||catalog[unit.kind].addonFor&&(!game.get(unit.parent)||game.get(unit.parent).addon!==unit.id))||!targetValid(game,units[0],spec,input))return false;
 const eligible=units.filter(unit=>spec.target==="self"?unit.hp>10*fixedScale:spec.target==="heal"||unit.energy>=spec.energy*fixedScale);if(!eligible.length)return false;
 for(const unit of eligible){
  if(spec.target==="self"){unit.hp-=10*fixedScale;unit.stimTicks=37;appendEvent(game,{type:"cast",frame:game.frame,actor:unit.actor,source:unit.id,kind:input.kind});}
  else game.setOrder(unit,{type:spec.target==="heal"?"heal":"cast",kind:input.kind,target:input.target,x:input.x,y:input.y},Boolean(input.queue));
 }
 return true;
}
function endOrder(unit){unit.order=unit.orders.shift()??{type:"stop"};unit.path=[];unit.casting=null;}
function executeSpell(game,unit,spec,order,target){
 if(order.kind==="scanner-sweep"){
  game.scans.push({id:game.nextSpellId++,actor:unit.actor,x:order.x,y:order.y,start:game.frame,until:game.frame+data.scan.duration,sight:data.scan.sight});game.updateVisibility();
 }else if(order.kind==="defensive-matrix"){
  target.matrixHp=250*fixedScale;target.matrixTicks=168;target.matrixAt=game.frame;
 }else if(!executeArcane(game,unit,spec,order,target,spellCatalog))launchAttack(game,unit,target??{x:order.x,y:order.y},spec.weapon);
 appendEvent(game,{type:"cast",frame:game.frame,actor:unit.actor,source:unit.id,target:target?.id,kind:order.kind,x:target?.x??order.x,y:target?.y??order.y});
}
export function advanceSpell(game,unit){
 const order=unit.order;if(order?.type!=="cast")return false;
 const spec=spellCatalog[order.kind],target=game.get(order.target);
 if(!spellKnown(game,unit,order.kind)||!targetValid(game,unit,spec,order)||catalog[unit.kind].addonFor&&(!game.get(unit.parent)||game.get(unit.parent).addon!==unit.id)){endOrder(unit);return true;}
 const goal=target??order,range=spec.global?0:spec.weapon?.range??catalog[unit.kind].sight*tileSize,distance=target?rectangleDistance(unit,target):squareDistance(unit,goal);
 if(!unit.casting){
  if(!spec.global&&(distance>range*range||!game.visibility[unit.actor].has(tileIndex(game.map,goal.x,goal.y)))){game.move(unit,goal);return true;}
  if(unit.spellCooldown>0)return true;
  if(unit.energy<spec.energy*fixedScale){endOrder(unit);return true;}
  unit.energy-=spec.energy*fixedScale;unit.path=[];
  const pose=spec.weapon?data.casting[unit.kind]:null;unit.casting={kind:order.kind,start:game.frame,fireAt:game.frame+(spec.delay??pose?.delay??0),until:game.frame+Math.max(spec.delay??0,pose?.duration??0,pose?.delay??0),frames:pose?.frames??[],fired:false};
  if(spec.weapon)unit.spellCooldown=Math.max(5,spec.weapon.cooldown)+randomInteger(game,4)-1;
  appendEvent(game,{type:"cast-start",frame:game.frame,actor:unit.actor,source:unit.id,kind:order.kind,target:target?.id});
 }
 if(!unit.casting.fired&&game.frame>=unit.casting.fireAt){unit.casting.fired=true;executeSpell(game,unit,spec,order,target);}
 if(game.frame>=unit.casting.until)endOrder(unit);
 return true;
}
export function advanceMedic(game,unit){
 if(unit.kind!=="medic")return false;
 const order=unit.order,explicit=order?.type==="heal",search=!order||["stop","hold","attack-move","patrol","heal"].includes(order.type);if(!search)return false;
 let target=explicit?game.get(order.target):null;
 if(!healable(game,unit,target)||target.healedAt===game.frame)target=game.objects.filter(target=>healable(game,unit,target)&&target.healedAt!==game.frame&&squareDistance(unit,target)<=(160*fixedScale)**2).sort((a,b)=>squareDistance(unit,a)-squareDistance(unit,b)||a.id-b.id)[0];
 if(!target){if(explicit){if(order.target===undefined&&validPoint(game,order)){if(game.move(unit,order))endOrder(unit);}else endOrder(unit);}return explicit;}
 if(rectangleDistance(unit,target)>(30*fixedScale)**2){if(order?.type!=="hold")game.move(unit,target);return explicit||order?.type!=="attack-move";}
 const amount=Math.min(200,catalog[target.kind].hp*fixedScale-target.hp),cost=Math.floor(amount/2);
 if(unit.energy<cost)return explicit;
 unit.energy-=cost;target.hp+=amount;target.healedAt=game.frame;unit.path=[];unit.healingAt=game.frame;unit.healingTarget=target.id;
 appendEvent(game,{type:"healed",frame:game.frame,actor:unit.actor,source:unit.id,target:target.id,amount,cost});return true;
}
export function advanceStatuses(game,unit){
 if(unit.expires&&unit.expires<=game.frame){game.destroy(unit);return;}
 if(unit.hallucination&&(unit.matrixHp||unit.stimTicks||unit.ensnareTicks||unit.lockdownTicks||unit.irradiateTicks||unit.stasisTicks||unit.plagueTicks||unit.maelstromTicks||unit.parasiteMask||unit.blind)){game.destroy(unit);return;}
 unit.statusCycle=(unit.statusCycle+1)%8;
 if(unit.spellCooldown>0)unit.spellCooldown--;
 if(unit.statusCycle)return;
 if(unit.stimTicks>0)unit.stimTicks--;
 if(unit.lockdownTicks>0)unit.lockdownTicks--;
 if(unit.stasisTicks>0)unit.stasisTicks--;
 if(unit.maelstromTicks>0)unit.maelstromTicks--;
 if(unit.ensnareTicks>0)unit.ensnareTicks--;
 if(unit.stormTicks>0)unit.stormTicks--;
 if(unit.plagueTicks>0){unit.plagueTicks--;if(!unit.stasisTicks&&!catalog[unit.kind].invincible){const amount=Math.floor(data.weapons[60].damage*fixedScale/76);if(unit.hp>amount){unit.hp-=amount;appendEvent(game,{type:"plague",frame:game.frame,target:unit.id,amount});}}}
 if(unit.matrixTicks>0&&!--unit.matrixTicks)unit.matrixHp=0;
 if(unit.irradiateTicks<=0)return;
 unit.irradiateTicks--;
 const transport=game.get(unit.transporter),candidates=unit.burrowed?[unit]:transport?[transport]:game.objects.filter(target=>!isHidden(target)&&!target.burrowed&&rectangleDistance(unit,target)<=(32*fixedScale)**2);
 for(const target of candidates)if(target.hp>0&&target.actor>=0&&catalog[target.kind].organic&&!catalog[target.kind].building&&!["larva","egg","lurker-egg"].includes(target.kind))weaponDamage(game,{weapon:34,actor:unit.irradiateActor,source:unit.irradiatedBy},target,1,Math.floor(data.weapons[34].damage*fixedScale/data.weapons[34].cooldown));
 if(!unit.irradiateTicks)unit.irradiatedBy=null;
}
