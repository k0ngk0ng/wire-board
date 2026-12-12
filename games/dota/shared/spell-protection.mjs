const immunity=["A0S6","A179","ACmi","A0SU","B014","A0H3"];
const indicators=["B0BI","BNss","B0EV"];

export function isLocustUnit(match,unit){return Boolean(unit&&hasUnitAbility(match,unit,"Aloc"));}

export function isWardUnit(match,unit){const definition=match.blueprint(unit);return Boolean(unit.ward||definition.unitTypes?.includes("ward")||definition.targetTypes?.includes("ward"));}

export function isOrganicUnit(match,unit){const definition=match.blueprint(unit);return !isWardUnit(match,unit)&&!unit.mechanical&&!definition.mechanical&&!definition.unitTypes?.includes("mechanical")&&!definition.targetTypes?.includes("mechanical");}

export function isMechanicalUnit(match,unit){const definition=match.blueprint(unit);return Boolean(unit.mechanical||definition.mechanical||definition.unitTypes?.includes("mechanical")||definition.targetTypes?.includes("mechanical"));}

export function nativeTargetClassAllowed(match,target,ability,rank){
 const types=(ability.targetTypes??String(ability.nativeFields?.["targs"+rank]??ability.nativeFields?.targs1??"").split(",")).map(value=>value.toLowerCase()).filter(Boolean);if(!types.length)return true;
 const organic=types.includes("organic"),mechanical=types.includes("mechanical");return (!isWardUnit(match,target)||types.includes("ward"))&&(organic===mechanical||(organic?isOrganicUnit(match,target):isMechanicalUnit(match,target)));
}

export function hasUnitAbility(match,unit,id){
 return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.nativeAbilities?.includes?.(id)||unit.buffs?.includes?.(id)||unit.nativeBuffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id)||!unit.removedNativeAbilities?.includes(id)&&match.blueprint(unit).nativeAbilityIds?.includes(id));
}

export function isMagicImmune(match,unit){
 const rules=match.data.spellProtection?.magicImmunity,key=rules?.nativeIntegerKey??4252;
 return Boolean(unit.magicImmune||(rules?.abilities??immunity).some(id=>hasUnitAbility(match,unit,id))||unit.skillState?.nativeIntegers?.[key]===1||unit.nativeIntegers?.[key]===1);
}

export function spellDamageTakenBasisPoints(match,unit){
 let intrinsic=10000,item=10000;
 for(const entry of match.blueprint(unit).spellResistances??[])if(hasUnitAbility(match,unit,entry.ability)){
  const factor=entry.damageTakenBasisPoints;if(!Number.isSafeInteger(factor)||factor<0||factor>10000)throw Error("Spell resistance factor must use integer basis points from0through10000");intrinsic=Math.min(intrinsic,factor);
 }
 if(unit.skillState?.spellResistances?.length)for(const entry of unit.skillState.spellResistances){
  if(!Number.isSafeInteger(entry.until)||entry.until<0||typeof entry.ability!=="string"||!entry.ability)throw Error("Invalid temporary spell resistance lifetime or ability");
  if(entry.until<=match.frame||!hasUnitAbility(match,unit,entry.ability))continue;
  const factor=entry.damageTakenBasisPoints;
  if(!Number.isSafeInteger(factor)||factor<0||factor>10000)throw Error("Temporary spell resistance must use integer basis points in 0..10000");
  intrinsic=Math.min(intrinsic,factor);
 }
 for(const entry of unit.inventory??[])if(entry)for(const passive of match.data.itemCatalog[entry.id]?.passives??[])if(passive.type==="magicResistance"){
  const factor=passive.damageTakenBasisPoints;if(!Number.isSafeInteger(factor)||factor<0||factor>10000)throw Error("Item resistance factor must use integer basis points from0through10000");item=Math.min(item,factor);
 }
 let result=Math.floor(intrinsic*item/10000);
 if(!unit.skillState?.spellDamageModifiers?.length)return result;
 const groups=new Map();
 for(const entry of unit.skillState.spellDamageModifiers){
  if(!Number.isSafeInteger(entry.until)||!entry.ability)throw Error("Invalid spell amplification lifetime or ability");
  if(entry.until<=match.frame)continue;
  const factor=entry.damageTakenBasisPoints;
  if(!Number.isSafeInteger(factor)||factor<10000||!Number.isSafeInteger(factor*10000))throw Error("Spell amplification must use integer basis points");
  groups.set(entry.ability,Math.max(groups.get(entry.ability)??10000,factor));
 }
 for(const key of [...groups.keys()].sort()){
  const scaled=result*groups.get(key);
  if(!Number.isSafeInteger(scaled))throw Error("Spell amplification overflow");
  result=Math.floor(scaled/10000);
 }
 return result;
}

export function spellBlockIndicator(match,unit){
 return (match.data.spellProtection?.spellBlock.indicators??indicators).find(id=>hasUnitAbility(match,unit,id));
}

export function captureSpellBlock(match,source,target,slot){
 if(!target||source.team===target.team)return false;
 const buff=spellBlockIndicator(match,target);
 if(!buff)return false;
 match.emit("spellBlock",{source:source.id,target:target.id,skill:slot,buff});
 match.itemEvent?.("onSpellBlock",source,target,slot,buff);
 return true;
}
