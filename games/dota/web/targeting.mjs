import * as THREE from "three";
import {ownedOperation}from "./owned-targeting.mjs";
import {itemTarget}from "../shared/item-effects.mjs";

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
    const material=()=>new THREE.MeshBasicMaterial({map:world.models.texture(world.sceneData.targetAreaTexture),transparent:true,depthWrite:false,opacity:.65,color:0x75f56a,side:THREE.DoubleSide});
    this.area=new THREE.Mesh(new THREE.PlaneGeometry(1,1),material());this.range=new THREE.Mesh(new THREE.PlaneGeometry(1,1),material());
    this.area.renderOrder=this.range.renderOrder=5;this.area.visible=this.range.visible=false;
    world.scene.add(this.area,this.range);
  }

  update(pointer) {
    const {intent,hero,match,units}=this.state();
    const client=this.world.clientPoint(pointer.x,pointer.y),bounds=this.root.getBoundingClientRect();
    const field=this.world.containsFramePoint(pointer)&&pointer.y<this.world.canvas.clientHeight*848/1200&&document.elementFromPoint(client.x,client.y)===this.world.canvas;
    const hit=intent&&field?this.world.pick(pointer.x,pointer.y):null;
    let mode="normal";
    this.area.visible=this.range.visible=false;
    if(intent && hero){
      mode="target";
      if(field){
      if(intent.type==="owned"){
        const point=this.world.groundAt(pointer.x,pointer.y),operation=ownedOperation(match,hero,intent,hit,point);
        const level=match.data.abilities[intent.abilityId]?.levels?.[intent.rank-1]??match.data.itemCatalog[intent.itemId]?.active;
        const invalid=!operation&&Boolean(hit?.unit||intent.target==="point");
        if(invalid)mode="invalid";
        else if(operation?.type==="unitAbilityTarget")mode="enemy";
        if(point){
          this.area.visible=true;this.area.position.set(point.x,point.y,this.world.height(point.x,point.y)+4);
          this.area.scale.setScalar(2*(level?.aoe||level?.radius||32));this.area.material.color.setHex(invalid?0xff3d25:0x62ed54);
        }
        if(level?.castRange){
          this.range.visible=true;this.range.position.set(hero.x/256,hero.y/256,this.world.height(hero.x/256,hero.y/256)+3);
          this.range.scale.setScalar(2*level.castRange);this.range.material.opacity=.15;
        }
      }else if(intent.type==="item"){
        const active=match.data.itemCatalog[intent.itemId].active;
        const point=this.world.groundAt(pointer.x,pointer.y);
        const unitTarget=active.target!=="point"&&(hit?.unit||active.allowGroundItem&&hit?.groundItem);
        const valid=itemTarget(match,hero,active,{type:unitTarget?"useTarget":"usePoint",arg:intent.arg,target:unitTarget?hit.groundItem?.id??hit.battleId:0,x:Math.round(point?.x??0),y:Math.round(point?.y??0)}).valid;
        mode=valid?"target":"invalid";
        if(point){this.area.visible=true;this.area.position.set(point.x,point.y,this.world.height(point.x,point.y)+4);this.area.scale.setScalar(2*(active.radius??32));this.area.material.color.setHex(valid?0x62ed54:0xff3d25);}
      }else if(intent.type==="cast"||intent.type==="mixedCast"){
        const rank=match.rank(hero,intent.arg);
        const target=hit?.unit??(intent.type==="cast"?hit?.groundItem:undefined);
        const valid=match.canCast(hero,intent.arg,target);
        if(hit)mode=valid?"enemy":"invalid";
        const point=this.world.groundAt(pointer.x,pointer.y);
        if(point){
          this.area.visible=true;this.area.position.set(point.x,point.y,this.world.height(point.x,point.y)+4);this.area.scale.setScalar(2*rank.aoe||64);
          this.area.material.color.setHex(hit&&!valid?0xff3d25:0x62ed54);
        }
        this.range.visible=true;this.range.position.set(hero.x/256,hero.y/256,this.world.height(hero.x/256,hero.y/256)+3);this.range.scale.setScalar(2*rank.castRange);this.range.material.opacity=.15;
      }else if(intent.type==="groundCast"){
        const point=this.world.groundAt(pointer.x,pointer.y),rank=match.rank(hero,intent.arg);
        if(point){this.area.visible=true;this.area.position.set(point.x,point.y,this.world.height(point.x,point.y)+4);this.area.scale.setScalar(2*rank.aoe);}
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
  }
}
