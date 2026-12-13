import * as THREE from "three";
import {EffectEmitters} from "./effect-emitters.mjs";

const logicalPixels=value=>value*2000/1000000;

function layer(tag,name,size){
  const node=document.createElement(tag);
  node.dataset.heroPoints=name;
  node.setAttribute("aria-hidden","true");
  Object.assign(node.style,{position:"absolute",right:"0",bottom:"0",width:size+"px",height:size+"px",pointerEvents:"none"});
  return node;
}

function glowCoverage(shader){
  const marker="#include <premultiplied_alpha_fragment>";
  shader.fragmentShader=shader.fragmentShader.replace(marker,marker+"\ngl_FragColor.a=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));");
}

export class HeroPoints {
  constructor(button,shared,quick){
    this.button=button;
    this.renderer=shared.renderer;
    this.instance=shared.models.create(quick.model);
    if(!this.instance)throw Error("缺少原版英雄技能点模型 "+quick.model);
    this.instance.sequence(/^cast$/i);
    this.sequence=this.instance.source.model.sequences[this.instance.sequenceIndex];
    if(this.sequence?.name!==quick.sequence||this.sequence.nonLooping||this.sequence.interval[1]-this.sequence.interval[0]!==quick.durationMs)throw Error("英雄技能点模型缺少原版循环动画");
    for(const {mesh} of this.instance.bindings){
      if(!mesh.material.map)throw Error("缺少原版英雄技能点边框");
      mesh.material.premultipliedAlpha=true;
      mesh.material.onBeforeCompile=glowCoverage;
    }
    const extent=quick.buttonSizeMillionths/1000000;
    const camera=new THREE.OrthographicCamera(0,extent,extent,0,0.001,10);
    camera.position.set(0,0,1);
    camera.updateMatrixWorld();
    this.world={scene:new THREE.Scene(),camera,models:shared.models,frame:0};
    this.world.scene.add(this.instance);
    this.emitters=new EffectEmitters(this.world);
    this.errors=this.emitters.errors;
    const size=logicalPixels(quick.buttonSizeMillionths),box=logicalPixels(quick.overlaySizeMillionths);
    Object.assign(button.style,{left:logicalPixels(quick.buttonXMillionths)+"px",top:-logicalPixels(quick.buttonYMillionths)+"px",width:size+"px",height:size+"px"});
    this.effect=layer("canvas","effect",size);
    this.effect.width=this.effect.height=Math.round(size);
    this.effect.style.mixBlendMode="plus-lighter";
    this.context=this.effect.getContext("2d",{willReadFrequently:true});
    const image=shared.models.assets.image(quick.numberOverlay);
    this.overlay=layer("canvas","overlay",box);
    this.overlay.width=image.width;
    this.overlay.height=image.height;
    this.overlay.getContext("2d").drawImage(image,0,0);
    this.number=layer("span","count",box);
    Object.assign(this.number.style,{
      bottom:logicalPixels(quick.numberOffsetYMillionths)+"px",lineHeight:box+"px",textAlign:"center",
      fontSize:logicalPixels(quick.numberHeightMillionths)+"px",fontFamily:'"DotA Master","Warcraft",serif',
      color:"#fff",fontWeight:"normal",textShadow:"none",whiteSpace:"nowrap"
    });
    this.layers=[this.effect,this.overlay,this.number];
    this.count=0;
    this.destroyed=false;
  }

  appendCommandCount(button,count){
    const overlay=this.overlay.cloneNode(),number=this.number.cloneNode();
    overlay.getContext("2d").drawImage(this.overlay,0,0);
    overlay.style.zIndex="4";
    number.className="dota-command-count";
    number.style.background="transparent";
    number.style.zIndex="5";
    number.textContent=String(count);
    button.setAttribute("aria-description","可分配技能点 "+count);
    button.append(overlay,number);
  }

  sync(hero){
    if(this.destroyed)return;
    const count=hero?.hp>0&&hero.points>0?hero.points:0;
    if(!count){
      if(this.count){
        for(const node of this.layers)node.remove();
        this.emitters.reset();
        this.count=0;
      }
      return;
    }
    if(!this.count||this.heroId!==hero.id){
      this.heroId=hero.id;
      this.previous=null;
      this.instance.elapsed=0;
      this.instance.updateAnimation(0,this.world.camera);
      this.emitters.reset();
      this.emitters.bind(this.instance);
      this.context.clearRect(0,0,this.effect.width,this.effect.height);
    }
    if(this.count!==count)this.number.textContent=String(count);
    this.count=count;
    if(this.effect.parentNode!==this.button)this.button.append(...this.layers);
  }

  render(time){
    if(this.destroyed||!this.count)return;
    const now=Math.round(time),elapsed=this.previous===null?0:Math.max(0,now-this.previous);
    this.previous=now;
    this.world.frame++;
    this.instance.updateAnimation(elapsed,this.world.camera);
    for(const {mesh} of this.instance.bindings)mesh.material.color.convertSRGBToLinear();
    this.emitters.update(elapsed);
    const {width,height}=this.effect,surface=this.renderer.domElement;
    if(surface.width!==width||surface.height!==height)this.renderer.setSize(width,height,false);
    this.renderer.clear();
    this.renderer.render(this.world.scene,this.world.camera);
    this.context.clearRect(0,0,width,height);
    this.context.drawImage(surface,0,0);
  }

  inspect(){
    let pixels=0,checksum=2166136261;
    if(this.count){
      const rgba=this.context.getImageData(0,0,this.effect.width,this.effect.height).data;
      for(let i=0;i<rgba.length;i++){
        if(i%4===3&&rgba[i])pixels++;
        checksum=Math.imul(checksum^rgba[i],16777619);
      }
    }
    return {visible:this.count>0,count:this.count,model:this.instance.source.path,sequence:this.sequence.name,
      animationMs:Math.round(this.instance.elapsed),instance:this.instance.id,pixels,checksum:checksum>>>0,
      emitted:this.emitters.emitted,errors:[...this.errors]};
  }

  destroy(){
    if(this.destroyed)return;
    this.sync(null);
    this.destroyed=true;
    for(const batch of this.emitters.batches.values()){
      batch.geometry.dispose();
      batch.material.dispose();
    }
    this.emitters.batches.clear();
    this.world.scene.clear();
    this.instance.skeleton.dispose();
    for(const {animatedMap,mesh} of this.instance.bindings){
      animatedMap?.dispose();
      mesh.material.dispose();
    }
    this.effect.width=this.overlay.width=0;
  }
}
