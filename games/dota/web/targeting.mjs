import * as THREE from "three";
import {ownedOperation}from "./owned-targeting.mjs";
import {visibleTarget}from "./visible-target.mjs";
import {itemTarget}from "../shared/item-effects.mjs";

class TargetDisc {
  constructor(opacity){
    this.opacity=opacity;
    this.projection=new THREE.Vector4(0,0,0,0);
    this.color=new THREE.Color(0x75f56a);
  }

  get visible(){return this.projection.w!==0;}
  set visible(value){this.projection.w=value?this.opacity:0;}

  show(x,y,radius,color=0x75f56a){
    this.projection.set(x,y,2*radius,this.opacity);
    this.color.setHex(color);
  }
}

function bindTargetDiscs(world,area,range){
  const uniforms={
    dotaTargetMap:{value:world.models.texture(world.sceneData.targetAreaTexture)},
    dotaArea:{value:area.projection},dotaAreaColor:{value:area.color},
    dotaRange:{value:range.projection},dotaRangeColor:{value:range.color},
  };
  const fragment=`varying vec2 dotaTargetPoint;
uniform sampler2D dotaTargetMap;
uniform vec4 dotaArea,dotaRange;
uniform vec3 dotaAreaColor,dotaRangeColor;
vec3 projectDisc(vec3 base,vec4 disc,vec3 tint){
  if(disc.w==0.0||disc.z==0.0)return base;
  vec2 uv=(dotaTargetPoint-disc.xy)/disc.z+0.5;
  vec4 art=texture2D(dotaTargetMap,clamp(uv,0.0,1.0));
  if(any(greaterThan(abs(uv-0.5),vec2(0.5))))return base;
  return mix(base,art.rgb*tint,art.a*disc.w);
}
`;
  for(const mesh of world.terrain.group.children){
    const material=mesh.material;
    if(!material||material===world.terrain.waterMaterial)continue;
    const original=material.onBeforeCompile,key=material.customProgramCacheKey();
    material.onBeforeCompile=function(shader,renderer){
      original.call(this,shader,renderer);
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader="varying vec2 dotaTargetPoint;\n"+shader.vertexShader.replace(/void main\s*\(\s*\)\s*\{/,"void main(){dotaTargetPoint=(modelMatrix*vec4(position,1.0)).xy;");
      shader.fragmentShader=fragment+shader.fragmentShader.replace("#include <colorspace_fragment>",`
gl_FragColor.rgb=projectDisc(gl_FragColor.rgb,dotaRange,dotaRangeColor);
gl_FragColor.rgb=projectDisc(gl_FragColor.rgb,dotaArea,dotaAreaColor);
#include <colorspace_fragment>`);
    };
    material.customProgramCacheKey=()=>key+"-dota-target-disc";
    material.needsUpdate=true;
  }
}

export class OriginalTargeting {
  constructor(root,world,state) {
    this.root=root;this.world=world;this.state=state;this.mode="normal";this.frame=-1;this.sources=new Map();
    const atlas=world.assets.image("ui\\cursor\\nightelfcursor.blp");
    for(const [name,def]of Object.entries(world.sceneData.cursors)){
      this.sources.set(name,def.frames.map(([x,y,w,h])=>{
        const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;canvas.getContext("2d").drawImage(atlas,x,y,w,h,0,0,w,h);
        return {canvas,url:canvas.toDataURL(),hotspot:def.hotspot};
      }));
    }
    this.cursor=root.querySelector(".dota-cursor");
    this.area=new TargetDisc(.65);
    this.range=new TargetDisc(.15);
    bindTargetDiscs(world,this.area,this.range);
  }

  update(pointer) {
    const {intent,hero,match,units}=this.state();
    const client=this.world.clientPoint(pointer.x,pointer.y),bounds=this.root.getBoundingClientRect();
    const field=this.world.containsFramePoint(pointer)&&pointer.y<this.world.canvas.clientHeight*848/1200&&document.elementFromPoint(client.x,client.y)===this.world.canvas;
    const hit=intent&&field?visibleTarget(match,hero,this.world.pick(pointer.x,pointer.y)):null;
    let mode="normal";
    this.area.visible=this.range.visible=false;
    if(intent && hero){
      mode=intent.type==="inventory"?"normal":"target";
      if(field){
      if(intent.type==="owned"){
        const point=this.world.groundAt(pointer.x,pointer.y),operation=ownedOperation(match,hero,intent,hit,point);
        const level=match.data.abilities[intent.abilityId]?.levels?.[intent.rank-1]??match.data.itemCatalog[intent.itemId]?.active;
        const invalid=!operation&&Boolean(hit?.unit||intent.target==="point");
        if(invalid)mode="invalid";
        else if(operation?.type==="unitAbilityTarget")mode="enemy";
        if(point)this.area.show(point.x,point.y,level?.aoe||level?.radius||32,invalid?0xff3d25:0x62ed54);
        if(level?.castRange)this.range.show(hero.x/256,hero.y/256,level.castRange);
      }else if(intent.type==="item"){
        const active=match.data.itemCatalog[intent.itemId].active;
        const centered=active.type==="bottleStore"&&(hit?.groundItem||hit?.unit?.role==="fountain");
        const point=centered?hit:this.world.groundAt(pointer.x,pointer.y);
        const unitTarget=active.target!=="point"&&(hit?.unit||active.allowGroundItem&&hit?.groundItem);
        const valid=itemTarget(match,hero,active,{type:unitTarget?"useTarget":"usePoint",arg:intent.arg,target:unitTarget?hit.groundItem?.id??hit.battleId:0,x:Math.round(point?.x??0),y:Math.round(point?.y??0)}).valid;
        mode=valid?"target":"invalid";
        if(point)this.area.show(point.x,point.y,active.radius??32,valid?0x62ed54:0xff3d25);
      }else if(intent.type==="cast"||intent.type==="mixedCast"){
        const rank=match.rank(hero,intent.arg);
        const target=hit?.unit??(intent.type==="cast"?hit?.groundItem:undefined);
        const valid=match.canCast(hero,intent.arg,target);
        if(hit)mode=valid?"enemy":"invalid";
        const point=this.world.groundAt(pointer.x,pointer.y);
        if(point)this.area.show(point.x,point.y,rank.aoe||32,hit&&!valid?0xff3d25:0x62ed54);
        this.range.show(hero.x/256,hero.y/256,rank.castRange);
      }else if(intent.type==="groundCast"){
        const point=this.world.groundAt(pointer.x,pointer.y),rank=match.rank(hero,intent.arg);
        if(point)this.area.show(point.x,point.y,rank.targetRadius??rank.aoe);
      }else if(intent.type==="attack"&&hit?.unit&&(units??[hero]).some(unit=>match.canAttack(unit,hit.unit,true)))mode="enemy";
      }
    }
    const frames=this.sources.get(mode),index=Math.floor(performance.now()/67)%frames.length;
    const scaleMillionths=Math.round(bounds.width/(this.world.frameWidth??this.world.canvas.clientWidth)*1000000);
    if(mode!==this.mode||index!==this.frame||scaleMillionths!==this.scaleMillionths){
      const f=frames[index],scale=scaleMillionths/1000000;f.scaled??=new Map();let url=f.scaled.get(scaleMillionths);if(!url){const scaled=document.createElement("canvas");scaled.width=Math.max(1,Math.round(f.canvas.width*scale));scaled.height=Math.max(1,Math.round(f.canvas.height*scale));scaled.getContext("2d").drawImage(f.canvas,0,0,scaled.width,scaled.height);url=scaled.toDataURL();f.scaled.set(scaleMillionths,url);}this.root.style.setProperty("--dota-cursor",'url("'+url+'") '+f.hotspot.map(value=>Math.round(value*scale)).join(" ")+", crosshair");
      this.cursor.getContext("2d").clearRect(0,0,32,32);this.cursor.getContext("2d").drawImage(f.canvas,0,0);
      this.hotspot=f.hotspot;this.mode=mode;this.frame=index;this.scaleMillionths=scaleMillionths;this.root.dataset.targetMode=mode;
    }
    return intent?hit:undefined;
  }
}
