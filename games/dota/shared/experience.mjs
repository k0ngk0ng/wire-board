import {fixed}from "./navigation.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";
import {heroWealth}from "./hero-wealth.mjs";

const real=Math.fround;
const illusion=unit=>unit.illusion||unit.isIllusion;
const owner=unit=>unit.ownerActor??unit.actor;
const hostile=(killer,victim)=>killer&&(killer.team===0||killer.team===1)&&killer.team!==victim.team;
const code=(match,unit)=>unit.kind==="hero"?match.blueprint(unit).id:unit.kind==="structure"?match.blueprint(unit).type:unit.key;
const isHero=(rules,unit)=>unit.kind==="hero"||unit.kind==="summoned"&&(unit.hero===true||rules.heroTypes.includes(unit.key));
const distanceSquared=(a,b)=>real(real((a.x-b.x)**2)+real((a.y-b.y)**2));

function inRadius(a,b,radius,square){
 const squared=distanceSquared(a,b);
 if(square)return Math.round(squared)<=(radius*fixed)**2;
 const distance=Math.round(real(Math.sqrt(squared))*65536);
 return distance<=radius*fixed*65536;
}

function hasFlag(match,unit,ability,defaults){
 if(unit.removedNativeAbilities?.includes(ability))return hasUnitAbility(match,unit,ability);
 return defaults.includes(code(match,unit))||hasUnitAbility(match,unit,ability);
}

function eligible(match,unit){
 return unit.hp>0&&!unit.deathNotified&&!unit.removed&&!illusion(unit)&&
  isHero(match.data.experience,unit)&&(unit.kind==="hero"||match.teamOf(owner(unit))===unit.team);
}

export function bonusCandidate(match,unit){
 if(!eligible(match,unit))return false;
 const rules=match.data.experience,id=code(match,unit);
 if(hasFlag(match,unit,rules.bonusBlockedAbility,rules.bonusBlockedTypes))return false;
 const def=match.blueprint(unit);
 if(rules.structureTypes.includes(id)||def.unitTypes?.includes("structure")||unit.structure)return false;
 const ancient=unit.ancient||rules.ancientTypes.includes(id)||def.unitTypes?.includes("ancient")||def.targetTypes?.includes("ancient");
 return !ancient||rules.ancientExceptions.includes(id);
}

export function scriptExperience(match,unit,amount,showEyeCandy=true){
 if(!Number.isSafeInteger(amount)||amount<0)throw Error("Expected nonnegative integer experience");
 if(!amount||illusion(unit)||unit.removed||unit.xpSuspended||unit.skillState?.arcWardenDouble?.xpSuspended)return;
 const rules=match.data.rules,limit=rules.heroExperienceThresholds[rules.maxHeroLevel-2];
 if(unit.kind!=="hero"){
  const ghost=match.hero(owner(unit))?.skillState?.reactionItems?.ghost;
  if(ghost?.id===unit.id){
   ghost.xp=Math.min(limit,ghost.xp+amount);
   return;
  }
 }
 const alive=unit.hp>0;
 unit.xp=Math.min(limit,(unit.xp??0)+amount);
 while(unit.level<rules.maxHeroLevel&&unit.xp>=rules.heroExperienceThresholds[unit.level-1]){
  unit.level++;
  if(unit.kind==="hero"){
   unit.points++;
   match.updateVitals(unit,alive);
  }
  if(isHero(match.data.experience,unit)){
   const last=unit.level===rules.maxHeroLevel||unit.xp<rules.heroExperienceThresholds[unit.level-1];
   match.emit("level",{source:unit.id,level:unit.level,eyeCandy:showEyeCandy&&last});
  }
 }
}

export function experienceValue(match,unit){
 const rules=match.data.experience,id=code(match,unit);
 let xp=rules.overrides[id];
 if(xp===undefined){
  if(isHero(rules,unit))xp=rules.heroByLevel[unit.level??1];
  else if(unit.unitLevel!==undefined)xp=rules.unitByLevel[Math.min(25,Math.max(0,unit.unitLevel))];
  else xp=rules.unitByType[id]??match.blueprint(unit).experience??0;
 }
 const timed=unit.skillState?.nativeTimedLife;
 const summoned=unit.summoned||rules.summonedTypes.includes(id)||rules.timedLifeTypes.includes(id)||timed||unit.definition?.unitTypes?.includes("summoned");
 return summoned?Math.floor(xp*rules.summonedBasisPoints/10000):xp;
}

export function shareDeathExperience(match,killer,victim){
 if(!hostile(killer,victim)||illusion(victim))return;
 const rules=match.data.experience;
 if(hasFlag(match,victim,rules.locustAbility,rules.locustTypes))return;
 const base=experienceValue(match,victim);
 if(!base)return;
 const players=[];
 for(const unit of match.units.values()){
  if(unit.team===victim.team||!eligible(match,unit)||rules.excludedTypes.includes(code(match,unit)))continue;
  if(inRadius(unit,victim,rules.radius,false))players.push(unit);
 }
 if(!players.length)return;
 const amount=Math.floor(base/players.length);
 for(const unit of players)scriptExperience(match,unit,amount);
}

export function distantExperience(match,credited,victim){
 if(!hostile(credited,victim)||illusion(victim))return;
 const rules=match.data.experience;
 const hero=credited.kind==="hero"?credited:match.hero(credited.ownerActor);
 if(!hero||hero.team!==credited.team)return;
 if(!inRadius(hero,victim,rules.distantRadius,false)||hero.hp<=0&&code(match,hero)===rules.distantDeadType){
  scriptExperience(match,hero,rules.heroByLevel[victim.level]);
 }
}

function perHero(amount,value,rate){
 return Math.trunc(real(amount+real(value*real(rate/10000))));
}

function groupAward(match,victim,count){
 const bonus=match.data.experience.bonus;
 const wealth=heroWealth(match),cash=[0,0],xp=[0,0];
 for(const [actor,side]of match.playerTeams.entries()){
  cash[side]+=wealth[actor];
  xp[side]+=match.hero(actor)?.xp??0;
 }
 const side=victim.team,opponent=1-side;
 const otherXp=xp[opponent]+bonus.opponentOffset;
 const otherGold=cash[opponent]+bonus.opponentOffset;
 const fraction=xp[side]>otherXp?real(real(xp[side]-otherXp)/real(xp[side]+otherXp)):0;
 const deficit=cash[side]<=otherGold?0:real(real(real(cash[side])/real(otherGold))-1);
 const factor=cash[side]*10000>=otherGold*(10000+bonus.goldCapBasisPoints)?real(bonus.goldCapBasisPoints/10000):deficit;
 const xpValue=real(fraction*real(victim.xp));
 const goldValue=real(factor*real(wealth[victim.actor]));
 const experience=perHero(bonus.xpPerLevel[count]*victim.level,xpValue,bonus.xpBasisPoints[count]);
 const gold=perHero(bonus.goldBase[count]+bonus.goldPerLevel[count]*victim.level,goldValue,bonus.goldBasisPoints[count]);
 return {experience,gold};
}

export function nearbyAward(match,killer,victim){
 if(!hostile(killer,victim)||illusion(victim))return null;
 const rules=match.data.experience;
 if(rules.bonusExcludedTypes.includes(code(match,victim)))return null;
 const recipients=[];
 for(const unit of match.units.values()){
  if(unit.team!==killer.team||!bonusCandidate(match,unit)||rules.bonusExcludedTypes.includes(code(match,unit)))continue;
  if(inRadius(unit,victim,rules.bonus.radius,true))recipients.push(unit);
 }
 if(!recipients.length||recipients.length>=rules.bonus.xpPerLevel.length)return null;
 return {recipients,...groupAward(match,victim,recipients.length)};
}
