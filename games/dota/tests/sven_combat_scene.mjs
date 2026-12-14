import {applyBlind as combatBlind}from "../shared/blind.mjs";

let combatSecondary,combatBegin;
const combatModels={
 cast:"abilities\\spells\\nightelf\\battleroar\\roarcaster.mdx",
 aura:"abilities\\spells\\orc\\voodoo\\voodooauratarget.mdx",
 cuirass:"war3mapimported\\swiftnessaura.mdx",
 vampiric:"abilities\\spells\\undead\\vampiricaura\\vampiricauratarget.mdx",
 orb:"abilities\\spells\\items\\orbcorruption\\orbcorruption.mdx",
 corrosion:"abilities\\spells\\items\\orbcorruption\\orbcorruptionspecialart.mdx",
 slash:"abilities\\spells\\other\\cleave\\cleavedamagetarget.mdx",
 bolt:"abilities\\weapons\\bolt\\boltimpact.mdx",
 hammer:"abilities\\spells\\human\\stormbolt\\stormboltmissile.mdx",
};

async function combatSetup(name,equipment=null){
 await strengthArena("plain");
 const m=stream.state,h=m.hero(0),enemy=m.hero(1),ally=m.hero(2);
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 if(equipment){
  h.inventory[5]=m.itemRules.newEntry(equipment,0);
  m.syncInventory(h);
  m.updateVitals(h);
  if(equipment==="I0BG")h.hp-=20000;
 }
 const cleave=name==="slash"||name==="miss";
 panelPosition(h,-640,960);
 panelPosition(enemy,cleave?-520:-290,960);
 panelPosition(ally,-860,960);
 if(cleave){
  combatSecondary=m.spawnSummoned(enemy,{...m.data.creeps.scourge.melee,hp:1000},[-350,1115]);
  panelPosition(combatSecondary,-350,1115);
  h.nextAttack=0;
  if(name==="miss")combatBlind(m,h,3000,"B02P",{source:enemy.id,ability:"A049",missBasisPoints:10000,stackGroup:"B02P"});
 }else combatSecondary=null;
 if(name==="blocked")enemy.skillState.nativeIntegers={4422:1};
 panelRefresh();center(-605,960);
 await panelPaint();
 return {point:clickable(field.dynamic.get(enemy.id)),friend:clickable(field.dynamic.get(ally.id)),hp:enemy.hp,mana:h.mana,secondary:combatSecondary?.id,skills:h.skills,item:h.inventory[5]?.id};
}

function combatVisual(row){
 const mesh=row.mesh,sequence=mesh.source.model.sequences[mesh.sequenceIndex],target=field.dynamic.get(row.attachedTo);
 const ref=target?.instance?.source.model.attachments.find(node=>node.name.toLowerCase().startsWith((row.attachment??"").toLowerCase()));
 const anchor=ref?strengthFixed(new THREE.Vector3().fromArray(target.instance.source.model.pivotPoints[ref.objectId]).applyMatrix4(target.instance.bones[ref.objectId].matrixWorld)):null;
 return {target:row.attachedTo,point:row.attachment,kind:row.kind,model:mesh.source.path,sequence:sequence.name,interval:Array.from(sequence.interval),
  elapsed:Math.round(mesh.elapsed),position:strengthFixed(mesh.position),anchor,emitters:mesh.source.model.particleEmitters2.length};
}
function combatState(){
 const m=stream.state,units=[m.hero(0),m.hero(1),m.hero(2)];
 const armor=document.querySelector('[data-unit-field="armor"]');
 const active=Object.fromEntries(Object.entries(combatModels).map(([name,path])=>[name,models(path).map(combatVisual)]));
 return {frame:m.frame,units:units.map(u=>({id:u.id,hp:u.hp,mana:u.mana,armor:m.stats(u).armor100,speed:m.stats(u).speed,until:u.warcryUntil,stun:u.stunUntil,cd:u.cooldowns})),
  active,panel:strengthPanel(),armor:armor?.innerText,bonus:armor?.querySelector("span")?.innerText.trim(),
  sounds:world.modelSounds.inspect().filter(e=>e.event==="ABTR"||e.event==="AOLB"),
  miss:m.events.some(e=>e.kind==="miss"),secondary:combatSecondary?.hp};
}
async function combatSample(names){
 const result={};
 for(let i=0;i<20;i++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  for(const name of names){
   const rows=models(combatModels[name]);
   if(!rows.length||result[name]?.pixels>=4&&result[name].maximum>12)continue;
   const sample=pixels(rows);
   if(!result[name]||sample.maximum>result[name].maximum||sample.maximum===result[name].maximum&&sample.pixels>result[name].pixels)result[name]=sample;
  }
  if(names.every(name=>result[name]?.pixels>=4&&result[name].maximum>12))break;
 }
 return result;
}
async function combatPerform(name){
 const m=stream.state,h=m.hero(0),before=combatState();
 if(name==="cast"){
  const previous=m.frame;
  for(let i=0;i<18&&!m.events.some(e=>e.kind==="cast"&&e.skill===2);i++)advance();
  combatBegin=m.frame;
  const first=combatState(),sample=await combatSample(["cast","aura"]);
  return {before,previous,first,sample,shown:combatState()};
 }
 if(name==="slash"||name==="miss"){
  for(let i=0;i<24&&!m.events.some(e=>e.kind==="strike"&&e.source===h.id);i++)advance();
  const modelsByItem={I097:["orb","corrosion"],I0BJ:["cuirass"],I0BG:["vampiric"]};
  const first=combatState(),sample=name==="slash"?await combatSample(modelsByItem[h.inventory[5]?.id]??["slash"]):{};
  return {before,first,sample,shown:combatState()};
 }
 for(let i=0;i<16&&!m.effects.some(e=>e.ability==="A190");i++)advance();
 const launch=combatState();
 for(let i=0;i<24&&m.effects.some(e=>e.ability==="A190");i++)advance();
 await panelPaint();
 return {before,launch,first:combatState()};
}
async function combatPhases(){
 const at=async offset=>{
  while(stream.state.frame<combatBegin+offset)stream.step();
  sync();await panelPaint();return combatState();
 };
 const early=await at(9),stand=await at(10),proof=await replay(2),restored=combatState();
 const last=await at(159),end=await at(160);
 await new Promise(resolve=>setTimeout(resolve,720));
 return {early,stand,proof,restored,last,end,finished:combatState()};
}
Object.assign(window.registeredEffects,{combatSetup,combatPerform,combatPhases,combatState});
