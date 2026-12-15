import {applyBlind}from "../shared/blind.mjs";

async function criticalArena(mode,points){
 arrange();
 const m=stream.state,h=m.hero(0),enemy=m.hero(1);
 h.points=points;
 enemy.nextAttack=99999;
 Object.assign(enemy,worldPoint(mode==="ranged"||mode==="glaives"||mode==="dagger"?-498:-834,832));
 if(mode==="ranged"){
  h.inventory[0]=m.itemRules.newEntry("I0A3",0);
  m.syncInventory(h);
 }
 if(mode==="miss")applyBlind(m,h,4000,"B02P",{source:enemy.id,ability:"A049"});
 m.unitBodies.invalidate();m.vision.update(m,true);
 center(-810,832);await pickFrames();
 return {hero:clickable(field.dynamic.get(h.id)),target:clickable(field.dynamic.get(enemy.id)),hp:enemy.hp};
}

function criticalSeed(mode){
 const inverse=n=>Math.imul(n-1013904223,4276115653)>>>0;
 stream.state.seed=mode==="dagger"?inverse(0):inverse(inverse(0));
 return stream.state.hero(0).skills;
}

async function criticalObserve(mode,actor=0){
 if(mode==="restore"||stream.actor!==actor){
  stream.installCheckpoint({actor,token:"",mode:"duel",identity:stream.identity,tickMs:50,state:stream.state.checkpoint()});
  center(-810,832);
 }
 const m=stream.state,h=m.hero(0),enemy=m.hero(1);
 const find=kind=>m.events.findLast(e=>e.kind===kind);
 if(mode==="kill")m.damage(h,enemy,enemy.hp*2,"pure");
 if(mode==="arrive"){
  for(let i=0;i<45&&!find("silencerIntelligenceGain");i++)m.advance();
 }
 if(typeof mode==="number")m.advance(mode);
 if(mode==="attack"||mode==="ranged"||mode==="miss"){
  for(let i=0;i<35&&!find("strike");i++)m.advance();
 }
 if(mode==="impact"){
  const shot=m.effects.find(e=>e.kind==="attack"&&e.source===h.id);
  if(shot)m.advance(shot.at-m.frame);
 }
 if(["grave","glaives","dagger"].includes(mode)){
  const kind={grave:"skillText",glaives:"silencerGlaives",dagger:"daggerCritical"}[mode];
  for(let i=0;i<60&&!find(kind);i++)m.advance();
 }
 if(mode==="repeat")for(let i=0;i<6;i++)sync();
 if(mode==="hidden"||mode==="shown"){
  enemy.hidden=mode==="hidden";
  const definition=m.data.abilities.A0YM.floatingText;
  m.emit("daggerCritical",{source:h.id,target:enemy.id,textTarget:enemy.id,amount:99100,text:"991!",floatingText:definition});
 }
 if(mode==="blindSource"){
  h.hidden=true;
  m.emit("criticalStrike",{source:h.id,target:enemy.id,textTarget:h.id,amount:78900,text:"789!",floatingText:m.data.attackRules.criticalText});
 }
 sync();await pickFrames();
 const project=(unit,z)=>world.project({x:unit.x/fixed,y:unit.y/fixed},z).map(Math.round);
 const tags=[...document.querySelectorAll(".dota-miss-text")].map(node=>{
  const r=node.getBoundingClientRect(),style=getComputedStyle(node);
  return {text:node.textContent,x:Math.round(parseFloat(node.style.left)),y:Math.round(parseFloat(node.style.top)),color:style.color,
   family:style.fontFamily,weight:style.fontWeight,shadow:style.textShadow,back:style.backgroundColor,
   loaded:[...document.fonts].some(v=>v.family==="DotA Master"&&v.status==="loaded"),
   alpha:Math.round(parseFloat(style.opacity)*1000),size:Math.round(1000*parseFloat(style.fontSize)/world.canvas.clientHeight),
   visible:!node.hidden&&r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight};
 });
 return {frame:m.frame,hash:m.checksum(),height:world.canvas.clientHeight,hp:enemy.hp,tags,roll:find("critical")?.amount??null,
  crit:find("criticalStrike")?.amount??null,miss:find("miss")?.reason,source:project(h,100),dagger:find("daggerCritical")?.text,
  target:project(enemy,64),manaText:find("floatingText")?.text,loss:find("silencerIntelligenceLoss")?.amount,gain:find("silencerIntelligenceGain")?.amount,
  skillText:find("skillText")?.text,team:m.teamOf(Math.max(0,actor)),actor};
}
Object.assign(window.registeredEffects,{criticalArena,criticalSeed,criticalObserve});
