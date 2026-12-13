const controls=["roots","silences","hexes","disarms","blinds","sleeps","invisibility","taunts"];
const modifiers=["slows","speedBonuses","armorBonuses","attackBonuses","attackPercentBonuses","spellResistances","spellDamageModifiers"];

export function buffTitleColor(id){
 if(id==="B009"||id==="B0HO"||id==="B0HE")return "#00ff00";
 if(id==="B0BV"||id==="B0HD"||id==="BPSE"||id==="BSTN")return "#ff0000";
 return null;
}

function current(entry,frame,includeFade=false){
 return Boolean(entry&&!entry.complete&&!entry.removed&&(includeFade||entry.enabled!==false)&&
  (entry.begin??entry.from??0)<=frame&&(entry.until===undefined||entry.until===null||frame<entry.until)&&
  (entry.beginUs??0)<=frame*50000&&(entry.untilUs===undefined||entry.untilUs===null||frame*50000<entry.untilUs));
}

function nativeMarkers(unit,state){
 const ids=new Set();
 for(const values of [state.buffs,state.nativeBuffs,unit.buffs,unit.nativeBuffs]){
  if(!values)continue;
  if(Array.isArray(values)){
   for(const id of values)ids.add(id);
  }else{
   for(const id of Object.keys(values))if(values[id])ids.add(id);
  }
 }
 return ids;
}

function statusWindows(match,unit,state,standalone){
 const frame=match.frame,windows=new Map();
 const check=(id,enabled)=>{
  if(id&&id[0]==="B")windows.set(id,enabled||windows.get(id)===true);
 };
 for(const key of controls){
  for(const entry of state[key]??[])check(entry.buff,current(entry,frame,key==="invisibility"));
 }
 for(const key of modifiers){
  for(const entry of state[key]??[]){
   if(key==="armorBonuses"&&entry.serial!==undefined&&!entry.buff&&entry.until>frame){
    const ability=match.data.abilities[entry.ability];
    if(ability?.nativeBuff&&entry.stackGroup===ability.armorAbility){
     const leases=match.units.get(entry.source)?.skillState?.lich?.shields;
     if(leases?.some(row=>row.target===unit.id&&row.serial===entry.serial&&row.nativeUntil>frame))standalone.add(ability.nativeBuff.id);
    }
   }
   const id=entry.buff??entry.stackGroup;
   if(!id||id[0]!=="B")continue;
   const enabled=current(entry,frame);
   check(id,enabled);
   if(enabled&&entry.until>frame)standalone.add(id);
  }
 }
 for(const [kind,entry]of Object.entries(state.runeItems?.buffs??{})){
  check(match.data.runeRules[kind]?.buff,current(entry,frame));
 }
 for(const entry of [state.nativeRoar,state.ethereal,state.itemSoulBurn]){
  if(entry?.buff)check(entry.buff,current(entry,frame));
 }
 const shield=state.linkenShield;
 if(shield)check(shield.buff,shield.providers.some(id=>{
  const link=match.units.get(id)?.skillState?.protectionItems?.link;
  return link?.target===unit.id&&!link.broken&&link.mode!=="cooldown"&&current(link,frame);
 }));
 const avatar=state.protectionItems?.avatar;
 if(avatar)check(match.data.itemCatalog[avatar.itemId]?.active?.buff,current(avatar,frame));
 for(const entry of Object.values(state.supportItems?.effects??{})){
  const def=match.data.itemCatalog[entry.id]?.active;
  check(def?.buff,current(entry,frame));
  for(const id of def?.buffs??[])check(id,current(entry,frame));
 }
 return windows;
}

function directStatuses(match,unit,profile){
 const frame=match.frame,timers=profile.timers,ids=new Set();
 if(unit.stunUntil>frame&&unit.stunBuffUntil>frame)ids.add(unit.stunBuff);
 if(unit.sleepUntil>frame)ids.add(unit.sleepBuff);
 if(unit.warcryUntil>frame)ids.add(timers.warcry);
 if(unit.strengthUntil>frame)ids.add(unit.skillState?.godsStrength?.selfBuff??timers.strength);
 if(unit.attackSlowUntil>frame&&unit.slowUntil>frame)ids.add(timers.headshot);
 if(unit.shrapnelAt!==undefined&&unit.slowUntil>frame&&unit.shrapnelAt+20>frame)ids.add(timers.shrapnel);
 const regen=unit.itemRegeneration;
 if(regen?.until>frame&&regen.breakOnDamage){
  ids.add(regen.nativeBuff??profile.regeneration[regen.hpPerSecond+"/"+regen.manaPerSecond]);
 }
 return ids;
}

export function visibleBuffs(match,unit,actor){
 const profile=match.data.unitBuffs;
 if(!profile||!unit||unit.hp<=0||unit.hidden||unit.removed||unit.deathNotified||match.units.get(unit.id)!==unit)return [];
 const team=match.teamOf(Math.max(0,actor));
 if(team!==0&&team!==1||!match.visibleTo(team,unit))return [];
 const state=unit.skillState??{},ids=directStatuses(match,unit,profile);
 const windows=statusWindows(match,unit,state,ids);
 const timers=profile.timers;
 for(const id of nativeMarkers(unit,state)){
  if(windows.get(id)===false||id===unit.stunBuff||id===unit.sleepBuff||match.data.statuses[id])continue;
  if(id===timers.warcry||id===timers.strength||id===timers.shrapnel||id===timers.headshot)continue;
  ids.add(id);
 }
 const result=[];
 for(const id of ids){
  if(!Object.hasOwn(profile.rows,id))continue;
  const [icon,name,description=""]=profile.rows[id];
  result.push({id,icon,name,description});
  if(result.length===8)break;
 }
 return result;
}
