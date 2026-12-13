function assassinationArena(){
 arrange();
 const m=stream.state,h=m.hero(0),target=m.hero(1);
 Object.assign(h,worldPoint(-960,832),{points:1,level:6,nextAttack:100000});
 Object.assign(target,worldPoint(-240,832),{nextAttack:100000});
 m.unitBodies.invalidate();
 m.vision.update(m,true);
 center(-600,832);
 return {id:target.id,mana:h.mana,hp:target.hp,point:clickable(field.dynamic.get(target.id))};
}
async function assassinationView(actor,steps=0,restore=false){
 const origin=stream.state.checksum();
 if(restore||actor!==stream.actor){
  stream.installCheckpoint({actor,token:"",mode:"duel",tickMs:50,identity:stream.identity,state:stream.state.checkpoint()});
  center(-600,832);
 }
 const m=stream.state,hero=m.hero(0),target=m.hero(1);
 if(steps==="conceal"){
  hero.invisible=true;
  steps=3;
 }
 for(let i=0;i<steps;i++)advance();
 sync();
 await pickFrames();
 const definition=stream.data.abilities.A04P;
 const marker=models(definition.aimEffect),bullet=models(definition.projectile);
 const overhead=field.dynamic.get(target.id).instance,model=overhead.source.model;
 const node=model.attachments.find(a=>/^overhead\b/i.test(a.name));
 const position=new THREE.Vector3().fromArray(model.pivotPoints[node.objectId]).applyMatrix4(overhead.bones[node.objectId].matrixWorld);
 const rows=marker.filter(row=>row.kind!=="burst"),delta=rows.length?Math.round(rows[0].mesh.position.distanceTo(position)*256):null;
 const status=document.querySelector('[data-buff="B06H"]');
 const result={actor,frame:m.frame,origin,hash:m.checksum(),mana:hero.mana,hp:target.hp,until:hero.cooldowns[3],stun:target.stunUntil,
  shooterVisible:m.visibleTo(target.team,hero),bursts:bullet.filter(row=>row.kind==="burst").map(row=>row.mesh.source.model.sequences[row.mesh.sequenceIndex].name.trim()),
  marker:rows.length?pixels(rows):null,markerCount:rows.length,delta,sequence:rows[0]?.mesh.source.model.sequences[rows[0].mesh.sequenceIndex]?.name,
  damage:m.events.filter(e=>e.kind==="impact"&&e.source===hero.id&&e.target===target.id).length,
  projectile:bullet.length?pixels(bullet):null,windup:hero.windup?.at,spellEnd:m.events.find(e=>e.kind==="spellEndCast")?.frame,
  status:status&&status.getBoundingClientRect().width?{title:status.dataset.name,body:status.dataset.description}:null,
  hover:window.dota.inspect().targeting,point:clickable(field.dynamic.get(target.id))};
 return result;
}
function passiveArena(){
 arrange();
 const m=stream.state,h=m.hero(0),t=m.hero(1);
 h.points=2;
 h.nextAttack=0;
 t.nextAttack=100000;
 Object.assign(h,worldPoint(-960,832));
 Object.assign(t,worldPoint(-320,832));
 m.unitBodies.invalidate();
 m.vision.update(m,true);
 center(-640,832);
 return {target:clickable(field.dynamic.get(t.id)),range:m.stats(h).range};
}
function preparePassiveHit(){
 const m=stream.state,h=m.hero(0);
 m.seed=Math.imul(-1013904223,6314181)&8388607;
 return {skills:h.skills,range:m.stats(h).range,target:clickable(field.dynamic.get(m.hero(1).id))};
}
async function readPassiveHit(count){
 const m=stream.state,h=m.hero(0),target=m.hero(1);
 if(count==="land"){
  for(let i=0;i<40&&!target.skillState?.slows?.some(entry=>entry.buff==="B0HD");i++)advance();
 }else for(let i=0;i<count;i++)advance();
 await pickFrames();
 const icon=document.querySelector('[data-buff="B0HD"]');
 return {frame:m.frame,range:m.stats(h).range,speed:m.stats(target).speed,hp:target.hp,
  watch:h.skillState.headshot?.watches?.length,stunned:target.stunUntil>m.frame,
  point:clickable(field.dynamic.get(target.id)),icon:icon&&icon.getBoundingClientRect().width?icon.dataset.name:null};
}
Object.assign(window.registeredEffects,{assassinationArena,assassinationView,passiveArena,preparePassiveHit,readPassiveHit});
