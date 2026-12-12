import {commandTip,tipRuns}from "./command-tip-model.mjs";
import {drawBackdrop}from "./top-panel.mjs";
import {buffTitleColor}from "./unit-buffs.mjs";

const px=value=>value+"px";
const selector="[data-tooltip-title],[data-unit-icon=status]";
let nextTip=0;

function create(parent,tag,styles={}){
 const element=document.createElement(tag);
 Object.assign(element.style,styles);
 parent.append(element);
 return element;
}

function textRuns(element,value){
 for(const run of tipRuns(value)){
  const span=create(element,"span");
  span.textContent=run.text;
  if(run.color)span.style.color=run.color;
 }
}

export class CommandTip{
 constructor(root,assets){
  this.root=root;this.assets=assets;
  this.node=create(root,"div",{position:"absolute",zIndex:"5",pointerEvents:"none",boxSizing:"border-box",fontFamily:'"DotA Master","Warcraft",serif',lineHeight:"1.14",whiteSpace:"pre-wrap",overflowWrap:"anywhere",textShadow:"none"});
  this.node.className="dota-command-tip";
  this.node.id="dota-command-tip-"+(++nextTip);
  this.node.setAttribute("role","tooltip");
  this.node.hidden=true;
  this.frame=create(this.node,"canvas",{position:"absolute",inset:"0",width:"100%",height:"100%",zIndex:"-1"});
  this.frame.setAttribute("aria-hidden","true");
  this.content=create(this.node,"div");
  this.events=[];
  const listen=(target,type,handler)=>{
   target.addEventListener(type,handler,true);
   this.events.push(()=>target.removeEventListener(type,handler,true));
  };
  const mouse=event=>{
   if(event.pointerType==="touch"||event.pointerType==="pen"||document.pointerLockElement||event.buttons)return;
   this.point={x:event.clientX,y:event.clientY};
   this.select(event.target.closest?.(selector));
  };
  listen(root,"pointerover",mouse);
  listen(root,"pointermove",mouse);
  listen(root,"pointerleave",event=>{if(event.target===root&&!document.pointerLockElement)this.reset();});
  listen(root,"pointerdown",event=>{
   this.reset();
   if(event.pointerType==="touch"||event.pointerType==="pen"){
    const target=event.target.closest?.(selector);
    if(!target)return;
    this.touch=event.pointerId;
    this.select(target);
   }
  });
  const end=event=>{if(event.pointerId===this.touch)this.reset();};
  listen(window,"pointerup",end);
  listen(window,"pointercancel",end);
  listen(window,"blur",event=>{if(event.target===window)this.reset();});
  listen(root,"focusin",event=>{if(event.target.matches?.(":focus-visible"))this.select(event.target.closest(selector));});
  listen(root,"focusout",event=>{if(event.target===this.target)this.reset();});
  listen(window,"keydown",()=>this.reset());
  for(const name of ["resize","pagehide"])listen(window,name,()=>this.reset());
  for(const name of ["pointerlockchange","visibilitychange"])listen(document,name,()=>this.reset());
  this.observer=new ResizeObserver(()=>this.draw());
  this.observer.observe(this.node);
 }

 reset(){
  this.point=null;
  this.touch=null;
  this.select(null);
 }

 update(match,context,entries){
  this.match=match;
  this.context=context;
  this.entries=new Map(entries.map(entry=>[entry.action,entry]));
  if(context.intent?.type==="inventory"){this.reset();return;}
  this.refresh();
 }

 refresh(){
  const point=this.point;
  if(point)this.select(document.elementFromPoint(point.x,point.y)?.closest(selector),true);
  else if(this.target)this.select(this.target,true);
 }

 locked(x,y){
  if(!document.pointerLockElement)return;
  this.point={x,y};
  this.select(document.elementFromPoint(x,y)?.closest(selector));
 }

 select(target,refresh=false){
  if(!target||!this.root.contains(target)||!this.match?.data.tooltipFrame||this.context?.intent?.type==="inventory"||document.hidden)target=null;
  if(this.target===target&&!refresh)return;
  if(this.target!==target)this.target?.removeAttribute("aria-describedby");
  this.target=target;
  const entry=target?.dataset.command?this.entries.get(target.dataset.command):target?.dataset.item!==undefined?{action:"item-"+target.dataset.item}:null;
  const model=target?.dataset.unitIcon==="status"?{heading:target.dataset.name,body:target.dataset.description,color:buffTitleColor(target.dataset.buff)}:entry&&commandTip(this.match,this.context,entry);
  if(!model?.heading){
   target?.removeAttribute("aria-describedby");
   this.node.hidden=true;this.signature=null;
   return;
  }
  target.setAttribute("aria-describedby",this.node.id);
  const signature=JSON.stringify(model);
  if(signature===this.signature)return;
  this.signature=signature;
  this.render(model);
 }

 render(model){
  const {layout,colors,font,icons}=this.match.data.tooltipFrame;
  Object.assign(this.node.style,{right:px(layout.right),bottom:px(layout.bottom),minWidth:px(layout.minWidth),padding:px(layout.padding),width:"max-content",maxWidth:px(1600-layout.right)});
  this.content.replaceChildren();
  const heading=create(this.content,"div",{fontSize:px(font.name),color:model.color??colors.name,maxWidth:px(1550)});
  heading.dataset.tipHeading="";
  textRuns(heading,model.heading);
  if(model.mana>0||model.gold>0||model.lumber>0||model.supply>0){
   const line=create(this.content,"div",{display:"flex",alignItems:"center",height:px(layout.costHeight),paddingTop:px(layout.iconTop),boxSizing:"border-box",fontSize:px(font.cost),color:colors.cost,columnGap:px(layout.costGap)});
   for(const kind of ["mana","gold","lumber","supply"]){
    if(!(model[kind]>0))continue;
    const cost=create(line,"span",{display:"inline-flex",columnGap:px(layout.iconTextGap),alignItems:"center"});
    const texture=this.assets.image(icons[kind]);
    const icon=create(cost,"canvas",{width:px(layout.iconSize),height:px(layout.iconSize)});
    icon.width=texture.width;icon.height=texture.height;
    icon.dataset.path=icons[kind];icon.setAttribute("aria-hidden","true");
    icon.getContext("2d").drawImage(texture,0,0);
    const amount=create(cost,"span");
    amount.dataset.cost=kind;
    amount.textContent=String(model[kind]);
   }
  }
  const sections=[];
  for(const [value,color]of [[model.requirements,colors.desc],[model.body,colors.uber]]){
   if(!value)continue;
   const section=create(this.content,"div",{fontSize:px(font.desc),color,marginTop:px(layout.paragraphGap),width:px(layout.textWidth)});
   textRuns(section,value.trimEnd());
   sections.push(section);
  }
  this.node.hidden=false;
  let width=layout.textWidth;
  while(this.node.offsetHeight>1200-layout.bottom&&width<1560){
   width=Math.min(1560,width+100);
   for(const section of sections)section.style.width=px(width);
  }
  this.draw();
 }

 draw(){
  if(this.node.hidden)return;
  const data=this.match.data.tooltipFrame,{layout}=data;
  const width=this.node.offsetWidth,height=this.node.offsetHeight;
  if(!width||!height)return;
  if(this.frame.width!==width||this.frame.height!==height)
   drawBackdrop(this.assets,{border:data.border,inset:layout.inset,corner:layout.edgeSize},this.frame,width,height,data.background);
 }

 destroy(){
  this.reset();
  for(const remove of this.events)remove();
  this.observer.disconnect();
  this.node.remove();
 }
}
