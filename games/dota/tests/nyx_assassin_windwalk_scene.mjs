import {Battlefield}from "../web/battlefield.mjs";

let field;
const sync=Battlefield.prototype.sync;
Battlefield.prototype.sync=function(match,actor){
 field=this;
 return sync.call(this,match,actor);
};

function sample(actor=0){
 const match=field.match,unit=match.hero(0);
 field.lastFrame=-1;
 field.sync(match,actor);
 const instance=field.dynamic.get(unit.id)?.instance;
 if(instance)instance.updateAnimation(0,field.world.camera);
 const alpha=instance?.bindings?.filter(binding=>binding.mesh.visible).map(binding=>Math.round(binding.mesh.material.opacity*255))??[];
 return {frame:match.frame,visible:match.visibleTo(match.teamOf(actor),unit),invisible:match.isInvisible(unit),exists:Boolean(instance),opacity:instance?.nativeOpacityByte??null,alpha};
}

function variants(){
 const match=field.match,hero=match.hero(0),enemy=match.hero(1),before=match.checksum();
 const opacity=hero.skillState.nativeOpacityByte,entries=hero.skillState.invisibility,sight=enemy.trueSightRadius;
 const results={};
 try{
  results.hiddenEnemy=sample(1);
  enemy.trueSightRadius=1200;
  results.detectedEnemy=sample(1);
  results.allied=sample();
  hero.skillState.nativeOpacityByte=75;results.explicit=sample();
  hero.skillState.nativeOpacityByte=0;results.transparent=sample();
  delete hero.skillState.nativeOpacityByte;
  hero.skillState.invisibility=[{ability:"Apiv",enabled:true,until:match.frame+1}];results.other=sample();
  hero.skillState.invisibility=entries.map(entry=>({...entry,enabled:false}));results.disabled=sample();
  hero.skillState.invisibility=entries.map(entry=>({...entry,until:match.frame}));results.expired=sample();
 }finally{
  if(sight===undefined)delete enemy.trueSightRadius;
  else enemy.trueSightRadius=sight;
  if(opacity===undefined)delete hero.skillState.nativeOpacityByte;
  else hero.skillState.nativeOpacityByte=opacity;
  hero.skillState.invisibility=entries;
  sample();
 }
 results.checksumPreserved=before===match.checksum();
 return results;
}

window.windWalk={sample,variants};
await import("./registered_hero_effects_scene.mjs");
