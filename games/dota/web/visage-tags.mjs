export class VisageTags{
 constructor(root,world){
  this.root=root;this.world=world;this.element=null;this.current=null;
 }
 clear(){
  this.element?.remove();
  this.element=null;this.current=null;
 }
 inspect(){return this.current?{...this.current}:null;}
 update(match,localActor){
  const owner=Number.isSafeInteger(localActor)&&localActor>=0?match?.hero(localActor):null;
  const hero=this.world.hero;
  if(!owner||owner.key!=="visage"||owner.actor!==localActor||hero?.battleId!==owner.id||owner.hp<=0||owner.hidden||match.phase!=="playing"){
   if(this.element)this.clear();
   return;
  }
  const definition=match.data.abilities.A1NA,tag=definition.tag,cap=definition.levels[owner.skills[1]-1]?.cap??0;
  const charges=Math.min(cap,owner.skillState?.visage?.soul?.charges??0);
  if(!charges){this.clear();return;}
  const width=this.world.frameWidth??this.world.canvas.clientWidth,height=this.world.frameHeight??this.world.canvas.clientHeight;
  const [x,y]=this.world.project(hero,tag.height);
  if(x<0||x>=width||y<0||y*100>height*72){this.clear();return;}
  const doc=this.root.ownerDocument;
  if(!this.element){
   const node=doc.createElement("span");
   node.className="dota-miss-text dota-visage-tags";
   node.setAttribute("aria-hidden","true");
   Object.assign(node.style,{pointerEvents:"none",whiteSpace:"pre",color:"white",textShadow:"0 1px 2px black"});
   this.root.append(node);
   this.element=node;
  }
  if(!this.current||this.current.charges!==charges||this.current.cap!==cap||this.current.round!==match.round){
   const filled=doc.createElement("span"),empty=doc.createElement("span");
   filled.style.color="rgb("+tag.activeRgb.join(",")+")";
   filled.textContent=Array(charges).fill(tag.symbol).join(tag.separator);
   empty.textContent=charges<cap?tag.separator+Array(cap-charges).fill(tag.symbol).join(tag.separator):"";
   this.element.replaceChildren(filled,empty);
  }
  this.element.style.left=x+"px";
  this.element.style.top=y+"px";
  this.element.style.fontSize=height*tag.fontSizeMillionths/1000000+"px";
  this.current={actor:localActor,round:match.round,charges,cap,x,y};
 }
}
