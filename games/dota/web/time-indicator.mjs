import * as THREE from "three";
import {solarTimeAt} from "../shared/solar-clock.mjs";

function glowCoverage(shader) {
  const chunk="#include <premultiplied_alpha_fragment>";
  shader.fragmentShader=shader.fragmentShader.replace(chunk,chunk+"\ngl_FragColor.a=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));");
}

export class TimeIndicator {
  constructor(context,skin,shared) {
    this.context=context;
    this.renderer=shared.renderer;
    const path="ui\\console\\"+skin+"\\"+skin+"ui-timeindicator.mdx";
    this.instance=shared.models.create(path);
    if (!this.instance) throw Error("缺少原版昼夜时钟模型 "+path);
    const {model}=this.instance.source;
    if (!model.sequences.some(s=>/^stand$/i.test(s.name)) || !model.sequences.some(s=>/^stand alternate$/i.test(s.name))) throw Error("原版昼夜时钟缺少待机动画");
    for (const binding of this.instance.bindings) {
      const material=binding.mesh.material;
      if (!material.map) throw Error("缺少原版昼夜时钟贴图");
      if (material.blending===THREE.AdditiveBlending) {
        material.premultipliedAlpha=true;
        material.onBeforeCompile=glowCoverage;
      }
    }
    const scale=context.canvas.height/0.6;
    const left=Math.round(model.extent.min[0]*scale);
    const right=Math.round(model.extent.max[0]*scale);
    const bottom=context.canvas.height-Math.round(model.extent.min[1]*scale);
    this.left=left;
    this.background=document.createElement("canvas");
    this.background.width=right-left;
    this.background.height=bottom;
    this.background.getContext("2d").drawImage(context.canvas,-left,0);
    this.camera=new THREE.OrthographicCamera(left/scale,right/scale,0.6,0.6-bottom/scale,0.001,10);
    this.camera.position.set(0,0,1);
    this.camera.updateMatrixWorld();
    this.scene=new THREE.Scene();
    this.scene.add(this.instance);
  }

  update(match) {
    const time=solarTimeAt(match);
    const alternate=Boolean(match.solarClock && match.frame<match.solarClock.until);
    const instance=this.instance;
    if (this.time===time && instance.alternate===alternate && (alternate || this.frame===match.frame)) return;
    this.time=time;
    this.frame=match.frame;
    instance.alternate=alternate;
    instance.sequence(/^stand$/i);
    const [start,end]=instance.source.model.sequences[instance.sequenceIndex].interval;
    instance.elapsed=time*(end-start)/9600;
    instance.nativeGlobalElapsedMs=match.frame*50;
    instance.updateAnimation(0,this.camera);
    const {width,height}=this.background;
    const surface=this.renderer.domElement;
    if (surface.width!==width || surface.height!==height) this.renderer.setSize(width,height,false);
    this.renderer.clear();
    this.renderer.render(this.scene,this.camera);
    const left=this.left+(this.context.canvas.width-1600)/2;
    this.context.clearRect(left,0,width,height);
    this.context.drawImage(this.background,left,0);
    this.context.drawImage(surface,left,0);
  }

  destroy() {
    this.scene.remove(this.instance);
    this.instance.skeleton.dispose();
    for (const binding of this.instance.bindings) {
      binding.animatedMap?.dispose();
      binding.mesh.material.dispose();
    }
    this.background.width=this.background.height=0;
  }
}
