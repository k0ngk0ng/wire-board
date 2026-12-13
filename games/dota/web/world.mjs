import * as THREE from "three";
import { BuildingShadows,UnitShadows } from "./shadows.mjs";
import { NativeModels } from "./model.mjs";
import { DotaTerrain } from "./terrain.mjs";
import { resourcePath } from "./assets.mjs";
import {isLocustUnit}from "../shared/spell-protection.mjs";
import {BuildingSplats}from "./building-splats.mjs";
import {cameraBounds,boundedCamera}from "./camera-bounds.mjs";
import {bodyDepth,pickDepth,placedBodyDepth,unitCandidate,resolveUnit}from "./unit-picking.mjs";

const circleRadiiSquared=new WeakMap();

function circleRadiusSquared(model){
  if(circleRadiiSquared.has(model))return circleRadiiSquared.get(model);
  let radius=0;
  for(const geoset of model.geosets){
    if(!model.materials[geoset.materialId].layers.some(layer=>layer.filterMode===0))continue;
    const points=geoset.vertices;
    for(let i=0;i<points.length;i+=3)radius=Math.max(radius,points[i]*points[i]+points[i+1]*points[i+1]);
  }
  circleRadiiSquared.set(model,radius);
  return radius;
}

export function originalFrameLayout(width,height,pixelRatio=1,fullscreen=false){
  if(fullscreen&&height>0&&width*3>height*4){
    const logicalWidth=2*Math.ceil(600*width/height),scale=height/1200;
    const widthFixed=Math.round(logicalWidth*scale*256);
    const density=Math.min(scale*Math.max(1,Math.min(2,pixelRatio)),Math.sqrt(1600/logicalWidth));
    const rasterHeight=Math.max(1,Math.floor(1200*density));
    const rasterWidth=Math.max(1,Math.min(Math.floor(1920000/rasterHeight),Math.round(logicalWidth*rasterHeight/1200)));
    return {logical:[logicalWidth,1200],viewport:[width,height],widthFixed,heightFixed:height*256,leftFixed:Math.floor((width*256-widthFixed)/2),topFixed:0,scale,backing:[rasterWidth,rasterHeight]};
  }
  const availableWidth=Math.max(0,Math.round(width*256)),availableHeight=Math.max(0,Math.round(height*256)),unit=Math.floor(Math.min(availableWidth/4,availableHeight/3)),widthFixed=unit*4,heightFixed=unit*3,rasterUnit=Math.max(1,Math.min(400,Math.round(unit/256*Math.max(1,Math.min(2,pixelRatio)))));
  return {logical:[1600,1200],viewport:[width,height],widthFixed,heightFixed,leftFixed:Math.floor((availableWidth-widthFixed)/2),topFixed:Math.floor((availableHeight-heightFixed)/2),scale:unit/(400*256),backing:[rasterUnit*4,rasterUnit*3]};
}

export function fitOriginalFrame(root){
  let viewport=root.parentElement;
  if(!viewport?.classList.contains("dota-viewport")){viewport=document.createElement("div");viewport.className="dota-viewport";root.before(viewport);viewport.append(root);}
  const fullscreen=globalThis.document?.fullscreenElement===viewport||window.matchMedia?.("(display-mode: fullscreen)").matches||Boolean(window.frameElement?.closest?.("[data-room-fullscreen]"));
  const layout=originalFrameLayout(viewport.clientWidth,viewport.clientHeight,window.devicePixelRatio??1,fullscreen);
  root.style.width=layout.logical[0]+"px";
  root.style.setProperty?.("--dota-extra",layout.logical[0]-1600+"px");
  root.style.transform="matrix("+layout.scale+",0,0,"+layout.scale+","+layout.leftFixed/256+","+layout.topFixed/256+")";
  root.dataset.originalFrame="true";
  return {viewport,layout};
}

export class DotaWorld {
  constructor(canvas, assets, sceneData) {
    this.canvas = canvas;
    this.frameWidth=1600;this.frameHeight=1200;this.frameRoot=canvas.closest(".dota-game");const fitted=fitOriginalFrame(this.frameRoot);this.viewport=fitted.viewport;this.layout=fitted.layout;
    this.assets = assets;
    this.sceneData = sceneData;
    this.objects = [];
    this.decorations = [];
    this.doodads=new Map();
    this.errors = [];
    this.cameraTarget = [-7000, 6500];
    this.distance = 1650;
    this.hero = null;
    this.portrait = null;
    this.portraitFrames = 0;
    this.frame = 0;
    this.cameraRevision = 0;
    this.frameTimes = [];
    this.cpuTimes = [];
    this.drawCounts = [];
    this.performance = { drawCalls: 0, visibleStatic: 0, staticBatches: 0 };
    this.models = new NativeModels(assets);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.renderer.setClearColor(0x000000);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const sun = new THREE.DirectionalLight(0xffefdc, 1.15);
    sun.position.set(-3000, -5000, 8000);
    this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(50, 2, 16, 16000);
    this.camera.up.set(0, 0, 1);
    this.portraitScene = new THREE.Scene();
    this.portraitScene.background = new THREE.Color(0x111b14);
    this.portraitScene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(100, -200, 250);
    this.portraitScene.add(key);
    this.portraitCamera = new THREE.PerspectiveCamera(40, 1, 1, 4000);
    this.portraitCamera.up.set(0, 0, 1);
    this.syncLayout=()=>{if(this.terrain)this.resize();else this.layout=fitOriginalFrame(this.frameRoot).layout;};
    this.frameObserver=new ResizeObserver(this.syncLayout);
    this.frameObserver.observe(this.viewport);
    document.addEventListener("fullscreenchange",this.syncLayout);
    this.fullscreenMedia=window.matchMedia("(display-mode: fullscreen)");
    this.fullscreenMedia.addEventListener("change",this.syncLayout);
    if(window.frameElement){
      this.roomObserver=new MutationObserver(this.syncLayout);
      for(let node=window.frameElement;node;node=node.parentElement)this.roomObserver.observe(node,{attributes:true,attributeFilter:["data-room-fullscreen"]});
    }
  }

  async load(mapBytes) {
    this.terrain = new DotaTerrain(
      this.assets,
      this.models,
      mapBytes,
      this.sceneData.ramps,
    );
    this.terrain.buildWater(this.sceneData.water);
    this.cameraBounds=cameraBounds(this.terrain);
    this.scene.add(this.terrain.group);
    for (const unit of this.sceneData.units) {
      const instance = this.models.createStatic(
        unit.model,
        unit.color ?? unit.team,
        {},
        unit.vertexColor,
        unit.animationProperties,
        Boolean(unit.nativeRootAbility||["ncop","utod","usep"].includes(unit.type)),
      );
      if (!instance) continue;
      instance.position.set(unit.x, unit.y, this.height(unit.x, unit.y));
      instance.rotation.z = ((unit.rootFacing??unit.facing) * Math.PI) / 180;
      instance.scale.setScalar(unit.scale);
      this.objects.push({ ...unit, sourceId:unit.id, instance });
    }
    const definitions = this.sceneData.doodadTypes;
    for (const [index,item] of this.terrain.doodads.doodads.entries()) {
      const definition = definitions[item.id];
      if (!definition?.file || item.life === 0) continue;
      const base = definition.file.replace(/\.(mdl|mdx)$/i, "");
      const suffix =
        Number(definition.numVar) > 1
          ? Math.min(item.variation, Number(definition.numVar) - 1)
          : "";
      let path = base + suffix + ".mdx";
      if (!this.assets.bytes.has(resourcePath(path))) path = base + ".mdx";
      const overrides =
        definition.texFile && Number(definition.texID) > 0
          ? { [Number(definition.texID)]: definition.texFile + ".blp" }
          : {};
      const instance = this.models.createStatic(path, 0, overrides);
      if (!instance) continue;
      instance.position.fromArray(item.location);
      instance.rotation.z = item.angle;
      instance.scale.fromArray(item.scale);
      this.decorations.push(instance);
      this.doodads.set(index,{instance,model:path,overrides,type:item.id});
    }
    this.taverns = this.objects.filter((item) =>
      Object.hasOwn(this.sceneData.taverns, item.type),
    );
    for (const object of this.taverns) {
      object.id =
        object.type === "n01B" ? "tavern-strength" : "tavern-" + object.type;
      object.isTavern = true;
    }
    this.models.attachStatic(this.scene);
    this.shadows=new BuildingShadows(this,this.sceneData.shadows);
    this.unitShadows=new UnitShadows(this);
    this.buildingSplats=new BuildingSplats(this,this.sceneData.buildingSplats??[]);
    this.buildingSplats.update();
    for (const { instance } of this.objects)
      instance.nativeInverse = instance.matrixWorld.clone().invert();
    this.resize();
    this.animate();
  }

  height(x, y) {
    return this.terrain.height(x, y);
  }

  resize() {
    const previous=this.layout;
    if(this.frameRoot)this.layout=fitOriginalFrame(this.frameRoot).layout;
    if(this.layout)[this.frameWidth,this.frameHeight]=this.layout.logical;
    const [width,height]=this.layout?.backing??[this.canvas.clientWidth,this.canvas.clientHeight];
    this.renderer.setSize(width, height, false);
    this.camera.aspect = (this.frameWidth??1600) / (this.frameHeight??1200);
    this.camera.updateProjectionMatrix();
    if(this.portraitCamera){this.portraitCamera.aspect=225/214;this.portraitCamera.updateProjectionMatrix();}
    if(previous&&this.layout&&(previous.leftFixed!==this.layout.leftFixed||previous.topFixed!==this.layout.topFixed||previous.widthFixed!==this.layout.widthFixed||previous.heightFixed!==this.layout.heightFixed))this.onLayoutChange?.(this.layout);
    this.updateCamera();
  }

  framePoint(x,y){const rect=this.canvas.getBoundingClientRect(),width=this.frameWidth??1600,height=this.frameHeight??1200;return {x:rect.width?Math.round((x-rect.left)*width*256/rect.width)/256:-1,y:rect.height?Math.round((y-rect.top)*height*256/rect.height)/256:-1};}

  clientPoint(x,y){const rect=this.canvas.getBoundingClientRect();return {x:rect.left+x*rect.width/(this.frameWidth??1600),y:rect.top+y*rect.height/(this.frameHeight??1200)};}

  containsFramePoint(point){const x=Math.round(point.x*256),y=Math.round(point.y*256);return x>=0&&y>=0&&x<(this.frameWidth??1600)*256&&y<(this.frameHeight??1200)*256;}

  destroyLayout(){
    this.frameObserver?.disconnect();
    this.roomObserver?.disconnect();
    this.fullscreenMedia?.removeEventListener("change",this.syncLayout);
    document.removeEventListener("fullscreenchange",this.syncLayout);
  }

  updateCamera(point=this.cameraTarget) {
    const {x,y,z,angle}=boundedCamera(this.terrain,this.cameraBounds,point);
    if(point!==this.cameraTarget&&x===this.cameraTarget[0]&&y===this.cameraTarget[1])return;
    this.cameraTarget=[x,y];
    this.cameraAngle=angle;
    this.camera.position.set(
      x,
      y - Math.cos(angle) * this.distance,
      z + Math.sin(angle) * this.distance,
    );
    this.camera.lookAt(x, y, z);
    this.camera.updateMatrixWorld();
    this.cameraRevision++;
  }

  project(object, offset = 70) {
    const point = new THREE.Vector3(
      object.x,
      object.y,
      this.height(object.x, object.y) + (object.flyHeight??0) + offset,
    ).project(this.camera);
    return [
      Math.round(((point.x + 1) * (this.frameWidth??1600)) / 2),
      Math.round(((1 - point.y) * (this.frameHeight??1200)) / 2),
    ];
  }

  groundAt(x, y, includeExterior=false) {
    if(!this.containsFramePoint({x,y}))return null;
    const caster = new THREE.Raycaster();
    caster.setFromCamera(
      new THREE.Vector2(
        (x / (this.frameWidth??1600)) * 2 - 1,
        1 - (y / (this.frameHeight??1200)) * 2,
      ),
      this.camera,
    );
    if (caster.ray.direction.z >= 0) return null;
    let height = this.height(...this.cameraTarget);
    const point = new THREE.Vector3();
    for (let iteration = 0; iteration < 4; iteration++) {
      const distance = (height - caster.ray.origin.z) / caster.ray.direction.z;
      caster.ray.at(distance, point);
      height = this.height(point.x, point.y);
    }
    if(!includeExterior){
      const {left,bottom,right,top}=this.cameraBounds;
      const px=Math.round(point.x*256),py=Math.round(point.y*256);
      if(px<left*256||px>=right*256||py<bottom*256||py>=top*256)return null;
    }
    point.z = height;
    return point;
  }

  panByPixels(dx, dy) {
    const scale =
      (2 * this.distance * Math.tan((this.camera.fov * Math.PI) / 360)) /
      (this.frameHeight??1200);
    this.panByWorld(-dx*scale,dy*scale/Math.sin(this.cameraAngle));
  }

  panByWorld(dx,dy){
    this.updateCamera([this.cameraTarget[0]+dx,this.cameraTarget[1]+dy]);
  }

  zoomAt(x, y, factor) {
    const before = this.groundAt(x, y);
    this.distance = Math.max(700, Math.min(3000, this.distance * factor));
    this.updateCamera();
    const after = this.groundAt(x, y);
    if (before && after) {
      this.cameraTarget[0] += before.x - after.x;
      this.cameraTarget[1] += before.y - after.y;
      this.updateCamera();
    }
  }

  resetCamera() {
    this.cameraTarget = this.hero ? [this.hero.x, this.hero.y] : [-7000, 6500];
    this.updateCamera();
  }

  pick(x, y, candidates = this.objects) {
    if(!this.containsFramePoint({x,y}))return null;
    const caster = new THREE.Raycaster();
    caster.setFromCamera(
      new THREE.Vector2(
        (x / (this.frameWidth??1600)) * 2 - 1,
        1 - (y / (this.frameHeight??1200)) * 2,
      ),
      this.camera,
    );
    let closest = null;
    let distance = Infinity;
    let circle=null,circleDistance=Infinity;
    const units=[];
    for (const item of candidates) {
      const instance = item.instance;
      if (!instance.visible) continue;
      const battleUnit=this.battle?.match?.units.get(item.battleId);
      if(battleUnit&&(battleUnit.hp<=0||battleUnit.hidden||isLocustUnit(this.battle.match,battleUnit)))continue;
      if(item.unit&&item.hitBox&&!instance.nativeBounds){
        if(!battleUnit||battleUnit!==item.unit)continue;
        const candidate=unitCandidate(caster,item);
        if(candidate)units.push(candidate);
        continue;
      }
      let hit;
      if (instance.nativeBounds) {
        if (!caster.ray.intersectsSphere(instance.nativeSphere)) continue;
        if(item.shop||battleUnit?.role==="fountain"){
          const depth=placedBodyDepth(caster.ray,instance);
          if(depth!==null){
            if(depth<distance){closest=item;distance=depth;}
            continue;
          }
        }
        const ray = caster.ray.clone().applyMatrix4(instance.nativeInverse);
        if(item.type==="ncop"&&instance.source?.model){
          if(ray.direction.z>=0||ray.origin.z<0)continue;
          const at=-ray.origin.z/ray.direction.z;
          const dx=ray.origin.x+ray.direction.x*at,dy=ray.origin.y+ray.direction.y*at;
          const squared=dx*dx+dy*dy;
          if(squared<=circleRadiusSquared(instance.source.model)&&squared<circleDistance){
            circle=item;
            circleDistance=squared;
          }
          continue;
        }
        hit = ray.intersectBox(instance.nativeBounds, new THREE.Vector3());
        if (hit) hit.applyMatrix4(instance.matrixWorld);
      } else if (item.hitBox) {
        const drop=item.groundItem;
        if(drop&&this.battle?.match?.data.powerups?.items?.[drop.itemId]){
          if(drop.removed||drop.hidden||drop.hp<=0||drop.powerupCollector!==undefined||this.battle.ground.get(drop.id)!==item)continue;
          instance.updateMatrixWorld(true);
          const depth=bodyDepth(caster.ray,instance);
          if(Number.isFinite(depth)){
            units.push({item,depth});
            continue;
          }
        }else instance.updateMatrixWorld();
        const ray = caster.ray
          .clone()
          .applyMatrix4(instance.matrixWorld.clone().invert());
        hit = ray.intersectBox(item.hitBox, new THREE.Vector3());
        if(hit){const bindings=instance.bindings.filter(binding=>binding.mesh.visible&&binding.mesh.material.opacity>0);hit=caster.intersectObjects(bindings.map(binding=>binding.mesh),false)[0]?.point??null;}
      }
      if (!hit) continue;
      const gap = pickDepth(hit.distanceTo(caster.ray.origin));
      if (gap < distance) {
        closest = item;
        distance = gap;
      }
    }
    const unit=resolveUnit(caster,units);
    if(unit&&unit.depth<distance)return unit.item;
    if(circle&&!closest?.shop&&!closest?.groundItem&&(!closest?.unit||closest.unit.kind==="structure"))return circle;
    return closest;
  }

  selectPortrait(object) {
    let path = object.appearance?.portrait??object.model.replace(/\.mdx$/i, "_Portrait.mdx");
    if (!this.assets.bytes.has(resourcePath(path))) path = object.model;
    const team = object.color ?? object.team;
    const summoned=object.unit?.kind==="summoned";
    const alternate=(object.unit?.kind==="hero"||summoned)&&object.instance.alternate;
    this.portraitPath=resourcePath(path);
    const key = this.portraitPath + ":" + team+":"+Boolean(alternate)+":"+summoned+":"+(object.vertexColor??[]).join(":");
    if (this.portraitKey !== key) {
      if (this.portrait) {
        this.portraitScene.remove(this.portrait);
        this.portrait.skeleton.dispose();
        for (const binding of this.portrait.bindings)
          binding.mesh.material.dispose();
      }
      this.portrait = this.models.create(path, team);
      this.portraitKey = key;
      if (!this.portrait) return;
      this.portrait.alternate=Boolean(alternate);
      if(object.vertexColor)this.portrait.nativeTint=new THREE.Color(...object.vertexColor.slice(0,3).map(value=>value/255));
      if(summoned){
        const idle=/^(?:stand\s+)?portrait\b(?!.*\btalk\b)/i;
        if(alternate&&!this.portrait.source.model.sequences.some(({name})=>/\balternate\b/i.test(name)&&(idle.test(name)||/^stand\b/i.test(name))))this.portrait.alternate=false;
        this.portrait.sequence(/^stand\b/i);
        this.portrait.sequence(idle);
      }else this.portrait.sequence(/^portrait\b/i);
      this.portraitScene.add(this.portrait);
    }
    const instance = this.portrait;
    const camera = instance.source.model.cameras[0];
    const target = camera?.targetPosition ?? [0, 0, 90];
    const from = camera?.position ?? [240, -260, 190];
    this.portraitCamera.fov =
      ((camera?.fieldOfView ?? Math.PI / 4) * 180) / Math.PI;
    this.portraitCamera.aspect = 225/214;
    this.portraitCamera.near = camera?.nearClippingPlane ?? 1;
    this.portraitCamera.far = camera?.farClippingPlane ?? 2000;
    this.portraitCamera.position.fromArray(from);
    this.portraitCamera.lookAt(new THREE.Vector3().fromArray(target));
    this.portraitCamera.updateProjectionMatrix();
  }

  setSelected(object) {
    this.selected = object;
    if (!this.selection) {
      const path = this.sceneData.selection.texture;
      this.selection = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map: this.models.texture(path),
          color: 0x00ff00,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        }),
      );
      this.selection.renderOrder = 3;
      this.scene.add(this.selection);
    }
    this.selection.visible = Boolean(object?.instance.visible);
    if (object) {
      const size =
        Number(object.fields.scale) * this.sceneData.selection.scaleFactor;
      this.selection.position.set(
        object.x,
        object.y,
        this.height(object.x, object.y) + this.sceneData.selection.baseZ,
      );
      this.selection.scale.set(size, size, 1);
      this.selection.material.color.setHex(
        object.unit && object.unit.team !== this.battle?.actor
          ? 0xee3329
          : 0x00ff00,
      );
    }
  }

  heroBounds() {
    if (!this.hero) return null;
    const box = new THREE.Box3().setFromObject(this.hero.instance, true);
    const center = box.getCenter(new THREE.Vector3());
    return {
      center: center.toArray(),
      screen: center.project(this.camera).toArray(),
      size: box.getSize(new THREE.Vector3()).toArray(),
    };
  }

  animate() {
    let previous = performance.now();
    const render = (now) => {
      const previousFrame = previous;
      const elapsed = Math.max(0, Math.min(50, now - previous));
      previous = now;
      const started = performance.now();
      this.beforeFrame?.(Math.max(0,now-previousFrame));
      this.models.updateStatic(
        this.camera,
        this.cameraRevision,
        elapsed,
        this.performance,
      );
      this.terrain.updateWater(now);
      this.onFrame?.(now);
      this.battle?.animate(elapsed);
      this.shadows.update();
      this.unitShadows.update();
      this.renderer.info.reset();
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.canvas.width, this.canvas.height);
      this.renderer.clear();
      if (this.battle) this.battle.fog.render();
      else this.renderer.render(this.scene, this.camera);
      if (this.portrait) {
        this.portrait.updateAnimation(elapsed,this.portraitCamera);
        const box = [
          Math.round(this.canvas.width * 415 / this.frameWidth),
          Math.round(this.canvas.height * 61.25 / 1200),
          Math.round(this.canvas.width * 180 / this.frameWidth),
          Math.round(this.canvas.height * 171.2 / 1200),
        ];
        this.renderer.setScissorTest(true);
        this.renderer.setScissor(...box);
        this.renderer.setViewport(...box);
        this.renderer.clearDepth();
        this.renderer.render(this.portraitScene, this.portraitCamera);
        this.renderer.setClearColor(0x000000);
        this.portraitFrames++;
      }
      if (
        this.lastInput &&
        this.nativeInputToFrameMs === null &&
        this.hero &&
        (Math.round(this.hero.x * 256) !== Math.round(this.lastInput.x * 256) ||
          Math.round(this.hero.y * 256) !== Math.round(this.lastInput.y * 256))
      ) {
        this.nativeInputToFrameMs = Math.max(
          0,
          Math.round(performance.now() - this.lastInput.time),
        );
      }
      this.performance.drawCalls = this.renderer.info.render.calls;
      this.drawCounts.push(this.performance.drawCalls);
      this.frameTimes.push(Math.round((now - previousFrame) * 1000));
      this.cpuTimes.push(Math.round((performance.now() - started) * 1000));
      if (this.frameTimes.length > 120) this.frameTimes.shift();
      if (this.cpuTimes.length > 120) this.cpuTimes.shift();
      if (this.drawCounts.length > 120) this.drawCounts.shift();
      this.frame++;
      this.frameHandle = requestAnimationFrame(render);
    };
    this.frameHandle = requestAnimationFrame(render);
  }

  destroy() {
    cancelAnimationFrame(this.frameHandle);
    this.battle?.visuals?.abilitySplats?.reset();
    this.buildingSplats?.dispose();
    this.renderer.dispose();
  }
}
