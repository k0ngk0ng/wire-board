const attackTypes={ATTACK_TYPE_NORMAL:"spells",ATTACK_TYPE_MELEE:"normal",ATTACK_TYPE_PIERCE:"pierce",ATTACK_TYPE_SIEGE:"siege",ATTACK_TYPE_MAGIC:"magic",ATTACK_TYPE_CHAOS:"chaos",ATTACK_TYPE_HERO:"hero"};
const numericAttackTypes=["spells","normal","pierce","siege","magic","chaos","hero"];
const damageTypes=Object.freeze({DAMAGE_TYPE_UNKNOWN:0,DAMAGE_TYPE_NORMAL:4,DAMAGE_TYPE_ENHANCED:5,DAMAGE_TYPE_FIRE:8,DAMAGE_TYPE_COLD:9,DAMAGE_TYPE_LIGHTNING:10,DAMAGE_TYPE_POISON:11,DAMAGE_TYPE_DISEASE:12,DAMAGE_TYPE_DIVINE:13,DAMAGE_TYPE_MAGIC:14,DAMAGE_TYPE_SONIC:15,DAMAGE_TYPE_ACID:16,DAMAGE_TYPE_FORCE:17,DAMAGE_TYPE_DEATH:18,DAMAGE_TYPE_MIND:19,DAMAGE_TYPE_PLANT:20,DAMAGE_TYPE_DEFENSIVE:21,DAMAGE_TYPE_DEMOLITION:22,DAMAGE_TYPE_SLOW_POISON:23,DAMAGE_TYPE_SPIRIT_LINK:24,DAMAGE_TYPE_SHADOW_STRIKE:25,DAMAGE_TYPE_UNIVERSAL:26});
const damageNames=Object.fromEntries(Object.entries(damageTypes).map(([name,id])=>[id,name]));
const damageInteger=value=>Number.isSafeInteger(value)&&value>=0;

export function normalizedAttackType(value){return attackTypes[value]??(Number.isSafeInteger(value)?numericAttackTypes[value]??value:value);}

export function nativeDamageContext(sourceDefinition,type,options={}){
 if(!options||typeof options!=="object"||Array.isArray(options)||typeof type!=="string")throw Error("Invalid native damage context");
 for(const flag of ["attack","ranged"])if(Object.hasOwn(options,flag)&&typeof options[flag]!=="boolean")throw Error("Native damage context flag must be boolean");
 if(options.origin!==undefined&&!["weapon","script"].includes(options.origin))throw Error("Invalid native damage origin");
 const nativeAttackType=options.attackType??sourceDefinition?.attackType??null;if(nativeAttackType!==null&&typeof nativeAttackType!=="string"&&!Number.isSafeInteger(nativeAttackType))throw Error("Invalid native attack damage context");
 let damageTypeId=null,damageTypeMask=null;
 if(options.damageType!==undefined&&options.damageType!==null){if(typeof options.damageType!=="string"||!Object.hasOwn(damageTypes,options.damageType))throw Error("Invalid native damage type");damageTypeId=damageTypes[options.damageType];}
 if(options.damageTypeId!==undefined&&options.damageTypeId!==null){if(!Number.isSafeInteger(options.damageTypeId)||!Object.hasOwn(damageNames,options.damageTypeId)||damageTypeId!==null&&damageTypeId!==options.damageTypeId)throw Error("Conflicting native damage context id");damageTypeId=options.damageTypeId;}
 if(options.damageTypeMask!==undefined&&options.damageTypeMask!==null){if(!damageInteger(options.damageTypeMask)||options.damageTypeMask>0xffffffff)throw Error("Invalid native damage context mask");damageTypeMask=options.damageTypeMask;if(damageTypeId!==null&&damageTypeMask!==2**damageTypeId)throw Error("Conflicting native damage context mask");}
 if(damageTypeMask===null&&damageTypeId!==null)damageTypeMask=2**damageTypeId;
 if(damageTypeId===null&&damageTypeMask!==null){const id=Math.log2(damageTypeMask);if(Number.isSafeInteger(id)&&Object.hasOwn(damageNames,id))damageTypeId=id;}
 return Object.freeze({origin:options.origin??"script",attack:options.attack??null,ranged:options.ranged??null,attackType:normalizedAttackType(nativeAttackType),nativeAttackType,damageType:damageNames[damageTypeId]??null,damageTypeId,damageTypeMask,options:Object.freeze({...options})});
}

export function stoneSkinDamage(amount,reduction,minimum=0){
 if(!damageInteger(amount)||!damageInteger(reduction)||!damageInteger(minimum))throw Error("Native block damage must use nonnegative safe integer hundredths");
 const block=reduction===0?amount:reduction;return amount<=block?minimum:amount-block;
}

export function weaponDamageOptions(definition,attackType,rangedWeaponTypes){return {origin:"weapon",attackType:attackType??definition?.attackType,damageType:"DAMAGE_TYPE_NORMAL",attack:true,ranged:(rangedWeaponTypes??["missile","msplash","mbounce","mline","aline","artillery","instant"]).includes(definition?.weaponType)};}
