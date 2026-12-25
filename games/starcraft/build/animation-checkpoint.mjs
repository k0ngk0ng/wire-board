import {BroodWarMatch} from "../shared/match.mjs";
import {ruleVersion} from "../shared/catalog.mjs";
import {initializeAnimation,finishAnimationFrame} from "../shared/animation.mjs";
import {initializeTurret,finishTurretFrame} from "../shared/turrets.mjs";

const legacyVersion="broodwar-1.16.1-computer-stage-24";

function normalizeDeadTankTimers(state){
 for(const unit of state.objects){const target=unit.kind==="siege-tank"?"siege-tank-deployed":unit.kind==="siege-tank-deployed"?"siege-tank":null;if(unit.hp===0&&target&&unit.transformKind===target&&Number.isSafeInteger(unit.transformUntil)&&unit.transformUntil>=0&&unit.transformUntil<=state.frame){delete unit.transformUntil;delete unit.transformKind;}}
}
export function initializeLegacyAnimationCheckpoint(map,state){
 if(state.version!==legacyVersion||state.mapHash!==map.sourceHash||!Array.isArray(state.objects)||state.objects.some(unit=>Object.hasOwn(unit,"animation")))throw Error("历史回归输入的版本、地图或图像格式不一致");
 const copy=structuredClone(state),objects=new Map(copy.objects.map(unit=>[unit.id,unit])),context={frame:copy.frame,initialSeed:copy.initialSeed,seed:copy.seed,map,get(id){const unit=objects.get(id);return unit?.hp>0?unit:undefined;}};
 normalizeDeadTankTimers(copy);
 if(copy.objects.some(unit=>unit.transformUntil||unit.transformKind))throw Error("历史夹具包含活动或未知旧坦克模式计时器");
 for(const unit of copy.objects){initializeAnimation(context,unit);initializeTurret(context,unit);if(unit.hp<=0){finishAnimationFrame(context,unit);finishTurretFrame(context,unit);}}
 copy.version=ruleVersion;return copy;
}

function initializeFixtureTurrets(map,state){
 if(state.mapHash!==map.sourceHash||!Array.isArray(state.objects))throw Error("历史夹具地图或对象格式无效");
 const copy=structuredClone(state),objects=new Map(copy.objects.map(unit=>[unit.id,unit])),context={frame:copy.frame,initialSeed:copy.initialSeed,seed:copy.seed,map,get(id){const unit=objects.get(id);return unit?.hp>0?unit:undefined;}};
 normalizeDeadTankTimers(copy);if(copy.objects.some(unit=>unit.turret!==undefined||unit.tankTransform!==undefined||unit.transformUntil||unit.transformKind))throw Error("历史夹具包含未知炮塔或活动旧模式计时器");
 for(const unit of copy.objects){initializeTurret(context,unit);if(unit.hp<=0)finishTurretFrame(context,unit);}copy.version=ruleVersion;return copy;
}
export function restoreAnimationFixture(map,state){const current=state.version===ruleVersion?state:["broodwar-1.16.1-animation-stage-25","broodwar-1.16.1-attack-presentation-stage-26"].includes(state.version)?initializeFixtureTurrets(map,state):initializeLegacyAnimationCheckpoint(map,state);return BroodWarMatch.restore(map,current);}

export function legacyGameplayCheckpoint(state,version=legacyVersion){const copy=structuredClone(state);copy.version=version;for(const unit of copy.objects){delete unit.animation;delete unit.turret;if([legacyVersion,"broodwar-1.16.1-animation-stage-25","broodwar-1.16.1-attack-presentation-stage-26"].includes(version)&&unit.retaliationTarget===null)delete unit.retaliationTarget;}return copy;}
