const immunity=["A0S6","A179","ACmi","A0SU","B014","A0H3"];
const indicators=["B0BI","BNss","B0EV"];

export function isWardUnit(match,unit){const definition=match.blueprint(unit);return Boolean(unit.ward||definition.unitTypes?.includes("ward")||definition.targetTypes?.includes("ward"));}

export function isOrganicUnit(match,unit){const definition=match.blueprint(unit);return !isWardUnit(match,unit)&&!unit.mechanical&&!definition.mechanical&&!definition.unitTypes?.includes("mechanical")&&!definition.targetTypes?.includes("mechanical");}

export function nativeTargetClassAllowed(match,target,ability,rank){
 const types=(ability.targetTypes??String(ability.nativeFields?.["targs"+rank]??ability.nativeFields?.targs1??"").split(",")).map(value=>value.toLowerCase()).filter(Boolean);if(!types.length)return true;
 return (!isWardUnit(match,target)||types.includes("ward"))&&(!types.includes("organic")||isOrganicUnit(match,target));
}

export function hasUnitAbility(match,unit,id){
 return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.nativeAbilities?.includes?.(id)||unit.buffs?.includes?.(id)||unit.nativeBuffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id)||!unit.removedNativeAbilities?.includes(id)&&match.blueprint(unit).nativeAbilityIds?.includes(id));
}

export function isMagicImmune(match,unit){
 const rules=match.data.spellProtection?.magicImmunity,key=rules?.nativeIntegerKey??4252;
 return Boolean(unit.magicImmune||(rules?.abilities??immunity).some(id=>hasUnitAbility(match,unit,id))||unit.skillState?.nativeIntegers?.[key]===1||unit.nativeIntegers?.[key]===1);
}

export function spellBlockIndicator(match,unit){
 return (match.data.spellProtection?.spellBlock.indicators??indicators).find(id=>hasUnitAbility(match,unit,id));
}

export function captureSpellBlock(match,source,target,slot){
 if(!target||source.team===target.team)return false;
 const buff=spellBlockIndicator(match,target);
 if(!buff)return false;
 match.emit("spellBlock",{source:source.id,target:target.id,skill:slot,buff});
 return true;
}
