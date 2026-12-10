const immunity=["A0S6","A179","ACmi","A0SU","B014","A0H3"];
const indicators=["B0BI","BNss","B0EV"];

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
