export class RenderLists{
 constructor(enabled=true){this.enabled=enabled;this.worlds=new WeakMap();}
 resolve(game,actor,ordered=false){
  const prior=this.enabled?this.worlds.get(game):null,valid=prior&&prior.actor===actor&&prior.frame===game.frame&&prior.generation===game.generation&&prior.objectCount===game.objects.length&&prior.visibility===game.visibility[actor]&&prior.sequences.length===game.sequences.length&&prior.sequences.every((value,index)=>value===game.sequences[index]);
  let view=valid?prior.view:null;
  if(!view){
   view={visible:game.visible(actor),ordered:null,ids:null};
   if(this.enabled)this.worlds.set(game,{actor,frame:game.frame,generation:game.generation,objectCount:game.objects.length,visibility:game.visibility[actor],sequences:game.sequences.slice(),view});
  }
  if(ordered&&!view.ordered){view.ordered=view.visible.slice().sort((a,b)=>Number(Boolean(b.burrowed))-Number(Boolean(a.burrowed))||a.y-b.y||a.id-b.id);view.ids=new Set(view.visible.map(unit=>unit.id));}
  return view;
 }
}
