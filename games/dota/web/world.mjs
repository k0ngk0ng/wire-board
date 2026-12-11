import * as THREE from "three";
import { BuildingShadows,UnitShadows } from "./shadows.mjs";
import { NativeModels } from "./model.mjs";
import { DotaTerrain } from "./terrain.mjs";
import { resourcePath } from "./assets.mjs";
import {isLocustUnit}from "../shared/spell-protection.mjs";

export class DotaWorld {
  constructor(canvas, assets, sceneData) {
    this.canvas = canvas;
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
  }

  async load(mapBytes) {
    this.terrain = new DotaTerrain(
      this.assets,
      this.models,
      mapBytes,
      this.sceneData.ramps,
    );
    this.terrain.buildWater(this.sceneData.water);
    this.scene.add(this.terrain.group);
    for (const unit of this.sceneData.units) {
      const instance = this.models.createStatic(
        unit.model,
        unit.color ?? unit.team,
        {},
        unit.vertexColor,
        unit.animationProperties,
      );
      if (!instance) continue;
      instance.position.set(unit.x, unit.y, this.height(unit.x, unit.y));
      instance.rotation.z = (unit.facing * Math.PI) / 180;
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
    for (const { instance } of this.objects)
      instance.nativeInverse = instance.matrixWorld.clone().invert();
    this.resize();
    this.animate();
  }

  height(x, y) {
    return this.terrain.height(x, y);
  }

  resize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.updateCamera();
  }

  updateCamera() {
    this.cameraTarget = this.cameraTarget.map((value) =>
      THREE.MathUtils.clamp(value, -8000, 8000),
    );
    const [x, y] = this.cameraTarget;
    const z = this.height(x, y);
    const angle = (56 * Math.PI) / 180;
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
      Math.round(((point.x + 1) * this.canvas.width) / 2),
      Math.round(((1 - point.y) * this.canvas.height) / 2),
    ];
  }

  groundAt(x, y) {
    const caster = new THREE.Raycaster();
    caster.setFromCamera(
      new THREE.Vector2(
        (x / this.canvas.width) * 2 - 1,
        1 - (y / this.canvas.height) * 2,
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
    point.z = height;
    return point;
  }

  panByPixels(dx, dy) {
    const scale =
      (2 * this.distance * Math.tan((this.camera.fov * Math.PI) / 360)) /
      this.canvas.height;
    this.cameraTarget[0] = Math.max(
      -8000,
      Math.min(8000, this.cameraTarget[0] - dx * scale),
    );
    this.cameraTarget[1] = Math.max(
      -8000,
      Math.min(
        8000,
        this.cameraTarget[1] + (dy * scale) / Math.sin((56 * Math.PI) / 180),
      ),
    );
    this.updateCamera();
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
    const caster = new THREE.Raycaster();
    caster.setFromCamera(
      new THREE.Vector2(
        (x / this.canvas.width) * 2 - 1,
        1 - (y / this.canvas.height) * 2,
      ),
      this.camera,
    );
    let closest = null;
    let distance = Infinity;
    for (const item of candidates) {
      const instance = item.instance;
      if (!instance.visible) continue;
      const battleUnit=this.battle?.match?.units.get(item.battleId);
      if(battleUnit&&isLocustUnit(this.battle.match,battleUnit))continue;
      let hit;
      if (instance.nativeBounds) {
        if (!caster.ray.intersectsSphere(instance.nativeSphere)) continue;
        const ray = caster.ray.clone().applyMatrix4(instance.nativeInverse);
        hit = ray.intersectBox(instance.nativeBounds, new THREE.Vector3());
        if (hit) hit.applyMatrix4(instance.matrixWorld);
      } else if (item.hitBox) {
        instance.updateMatrixWorld();
        const ray = caster.ray
          .clone()
          .applyMatrix4(instance.matrixWorld.clone().invert());
        hit = ray.intersectBox(item.hitBox, new THREE.Vector3());
        if(hit){const bindings=instance.bindings.filter(binding=>binding.mesh.visible&&binding.mesh.material.opacity>0);hit=caster.intersectObjects(bindings.map(binding=>binding.mesh),false)[0]?.point??null;}
      }
      if (!hit) continue;
      const gap = hit.distanceTo(caster.ray.origin);
      if (gap < distance) {
        closest = item;
        distance = gap;
      }
    }
    return closest;
  }

  selectPortrait(object) {
    let path = object.model.replace(/\.mdx$/i, "_Portrait.mdx");
    if (!this.assets.bytes.has(resourcePath(path))) path = object.model;
    const team = object.color ?? object.team;
    const alternate=object.unit?.kind==="hero"&&object.instance.alternate;
    const key = resourcePath(path) + ":" + team+":"+Boolean(alternate)+":"+(object.vertexColor??[]).join(":");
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
      this.portrait.sequence(/^portrait\b/i);
      this.portraitScene.add(this.portrait);
    }
    const instance = this.portrait;
    const camera = instance.source.model.cameras[0];
    const target = camera?.targetPosition ?? [0, 0, 90];
    const from = camera?.position ?? [240, -260, 190];
    this.portraitCamera.fov =
      ((camera?.fieldOfView ?? Math.PI / 4) * 180) / Math.PI;
    this.portraitCamera.aspect =
      (this.canvas.width * 0.1) / (this.canvas.height * 0.192);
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
      this.beforeFrame?.(elapsed);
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
        this.portrait.updateAnimation(elapsed);
        const box = [
          Math.round(this.canvas.width * 0.207),
          Math.round(this.canvas.height * 0.041),
          Math.round(this.canvas.width * 0.1),
          Math.round(this.canvas.height * 0.192),
        ];
        this.renderer.setScissorTest(true);
        this.renderer.setScissor(...box);
        this.renderer.setViewport(...box);
        this.renderer.clearDepth();
        this.renderer.render(this.portraitScene, this.portraitCamera);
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
    this.renderer.dispose();
  }
}
