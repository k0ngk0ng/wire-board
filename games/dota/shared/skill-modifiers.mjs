export function slowModifiers(unit,frame){
 const groups=new Map();
 const put=(group,move,attack)=>{
  const previous=groups.get(group)??{move:0,attack:0};
  groups.set(group,{move:Math.max(previous.move,move),attack:Math.max(previous.attack,attack)});
 };
 if(unit.slowUntil>frame)put("legacy-movement",(unit.slowPercent??0)*100,0);
 if(unit.attackSlowUntil>frame)put("legacy-attack",0,10000);
 for(const entry of unit.skillState?.slows??[]){
  if(entry.until<=frame)continue;
  put(entry.stackGroup??entry.buff??entry.ability,entry.moveBasisPoints??0,entry.attackBasisPoints??0);
 }
 const movement=[];let attack=0;
 for(const entry of groups.values()){if(entry.move)movement.push(entry.move);attack+=entry.attack;}
 return {movement,attack};
}

export function slowedSpeed(speed,modifiers){
 for(const amount of modifiers.movement)speed=Math.floor(speed*Math.max(0,10000-amount)/10000);
 return Math.min(522,Math.max(100,speed));
}

export function speedModifiers(unit,frame){
 const groups=new Map();
 for(const bonus of unit.skillState?.speedBonuses??[]){
  if(bonus.until<=frame)continue;
  const group=bonus.stackGroup??bonus.buff??bonus.ability,previous=groups.get(group)??{move:0,attack:0};
  groups.set(group,{move:Math.max(previous.move,bonus.moveBasisPoints??0),attack:Math.max(previous.attack,bonus.attackBasisPoints??0)});
 }
 let move=0,attack=0;for(const bonus of groups.values()){move+=bonus.move;attack+=bonus.attack;}
 return {move,attack};
}

export function skillArmor(unit,frame){
 return skillBonus(unit,frame,"armorBonuses","armorHundredths");
}

export function skillAttackBonus(unit,frame){
 return skillBonus(unit,frame,"attackBonuses","damageHundredths");
}

export function skillAttackPercentBonus(unit,frame){
 return skillBonus(unit,frame,"attackPercentBonuses","damageBasisPoints");
}

function commandDamage(min,max,basisPoints){
 return Math.max(1,Math.floor(((min+max)*basisPoints+10000)/20000));
}

export function skillAttackRange(unit,frame,min,max){
 let flat=unit.strengthUntil>frame?commandDamage(min,max,unit.strengthBonus*100):0;
 const bonuses=unit.skillState?.attackPercentBonuses;
 if(!bonuses?.length)return {min:min+flat,max:max+flat};
 const groups=new Map();
 for(const bonus of bonuses){
  if(bonus.until<=frame)continue;
  const key=bonus.stackGroup??bonus.buff??bonus.ability,prior=groups.get(key);
  if(!prior||Math.abs(bonus.damageBasisPoints)>Math.abs(prior.damageBasisPoints))groups.set(key,bonus);
 }
 let scale=10000;
 for(const bonus of groups.values()){
  if(bonus.commandAura)flat+=commandDamage(min,max,bonus.damageBasisPoints);
  else scale+=bonus.damageBasisPoints;
 }
 scale=Math.max(0,scale);
 return {min:Math.floor(min*scale/10000)+flat,max:Math.floor(max*scale/10000)+flat};
}

function skillBonus(unit,frame,collection,field){
 const groups=new Map();
 for(const bonus of unit.skillState?.[collection]??[]){
  if(bonus.until<=frame)continue;
  const group=bonus.stackGroup??bonus.ability;
  const previous=groups.get(group),value=bonus[field];
  if(previous===undefined||Math.abs(value)>Math.abs(previous))groups.set(group,value);
 }
 let total=0;for(const amount of groups.values())total+=amount;
 return total;
}
