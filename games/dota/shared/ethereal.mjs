import {hasUnitAbility}from "./spell-protection.mjs";

export function etherealAttackBlocked(match,target){
 const lease=target?.skillState?.ethereal;
 return Boolean(lease&&target.hp>0&&Number.isSafeInteger(lease.until)&&lease.until>match.frame&&lease.buff&&hasUnitAbility(match,target,lease.buff));
}

export function etherealDamage(match,target,raw,type){
 if(!etherealAttackBlocked(match,target))return raw;
 if(type==="physical")return 0;
 if(type!=="magic")return raw;
 const factor=target.skillState.ethereal.damageBasisPoints;
 if(!Number.isSafeInteger(factor)||factor<0||!Number.isSafeInteger(raw*factor))throw Error("Invalid ethereal damage basis points");
 return Math.round(raw*factor/10000);
}

export function fixedHitDamage(match,source,target,amount){
 const points=target?.skillState?.fixedHitPoints;
 if(!points||target.hp<=0||target.expires&&target.expires<=match.frame||amount<=0)return amount;
 const value=source?.kind==="hero"?points.hero:points.unit;
 if(!Number.isSafeInteger(value)||value<=0)throw Error("Invalid fixed hit amount in hundredths");
 return value;
}
