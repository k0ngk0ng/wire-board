async function feedbackArena(){
 arrange();
 const m=stream.state,h=m.hero(0);
 window.dotaPlatform={playerNames:["Axe <one>","Sniper"]};
 h.inventory[0]=m.itemRules.newEntry("I05F",0);
 m.syncInventory(h);
 h.hp=h.maxHp-50000;
 center(-860,830);await pickFrames();
 const box=document.querySelector('.dota-inventory [data-cooldown-slot="0"]').getBoundingClientRect();
 return {slot:[Math.round(box.x+box.width/2),Math.round(box.y+box.height/2)],hero:clickable(field.dynamic.get(h.id)),id:h.id,color:m.data.topPanel.board.playerColors[h.playerColor]};
}
async function feedbackView(action,actor=0){
 if(action==="restore"||actor!==stream.actor){
  field.visuals.reset();
  stream.installCheckpoint({actor,token:"",mode:"duel",tickMs:50,identity:stream.identity,state:stream.state.checkpoint()});
  center(-860,830);
 }
 const m=stream.state,h=m.hero(0),other=m.hero(1);
 if(action==="interrupt")m.damage(other,h,100,"pure");
 if(action==="kill")m.damage(h,other,other.hp*2,"pure");
 if(typeof action==="number")m.advance(action);
 sync();await pickFrames();
 const rows=models("effects\\sapphiricboost.mdx").filter(row=>row.kind==="attachment");
 const lines=[...document.querySelectorAll(".dota-first-blood")].map(node=>{
  const rect=node.getBoundingClientRect();
  return {text:node.textContent,width:rect.width,bottom:rect.bottom,full:rect.x>=0&&rect.right<=innerWidth&&rect.y>=0&&rect.bottom<=innerHeight,
   color:[...node.querySelectorAll("span")].map(el=>getComputedStyle(el).color)};
 });
 return {hp:h.hp,frame:m.frame,hash:m.checksum(),buff:h.itemRegeneration?.nativeBuff,lines,
  salve:rows.length?pixels(rows):null,sequence:rows[0]?.mesh.source.model.sequences[rows[0].mesh.sequenceIndex]?.name.trim()};
}
Object.assign(window.registeredEffects,{feedbackArena,feedbackView});
