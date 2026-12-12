export function heroIllusionDefinition(match,target,{outgoingBasisPoints=10000}={}){
 const unit=match.blueprint(target),stats=match.stats(target);
 const damage=value=>Math.floor(value*outgoingBasisPoints/10000);
 return {...unit,unitTypes:[...new Set([...(unit.unitTypes??[]),"hero"])],hp:Math.ceil(target.maxHp/100),mana:Math.ceil((target.maxMana??0)/100),
  moveSpeed:stats.speed,range:stats.range,attackMin:damage(stats.min),attackMax:damage(stats.max),attackTimeMs:stats.interval*50,attackPointMs:stats.windup*50,
  attackProjectileSpeed:stats.projectile,armorHundredths:stats.armor100,hpRegenHundredths:stats.hpRegen,manaRegenHundredths:stats.manaRegen,
  bountyMin:0,bountyMax:0,experience:0};
}

export function heroIllusionDamage(amount,type,incomingBasisPoints){
 const adjusted=type==="magic"?Math.floor(amount*75/100):amount;
 return Math.floor(adjusted*incomingBasisPoints/10000);
}
