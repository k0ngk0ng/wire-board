import * as THREE from "three";
import {sha256}from "@noble/hashes/sha2.js";
import {bytesToHex}from "@noble/hashes/utils.js";
import mdxModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import replaceableModule from "mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/replaceableids.js";
import { resourcePath } from "./assets.mjs";
import {initializeModelAttachments,updateModelAttachments}from "./model-attachments.mjs";
export {nativeModelTree}from "./model-attachments.mjs";

const Model = mdxModule.default ?? mdxModule;

function modelSource(key,bytes){
  if(key!=="war3mapimported\\icebolt.mdx"||bytes.byteLength!==7990)return bytes;
  const data=new Uint8Array(bytes);
  if(bytesToHex(sha256(data))!=="45cde66088125ce43190ec936fe78be68292d6b53d23128b9b2c10ee1cfce714")return bytes;
  const classic=data.slice().buffer;
  new DataView(classic).setUint32(12,800,true);
  return classic;
}
const replacements = replaceableModule.default ?? replaceableModule;
const one = new THREE.Vector3(1, 1, 1);
const pivot = new THREE.Vector3();
const translation = new THREE.Vector3();
const scaling = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const matrix = new THREE.Matrix4();
const unpivot = new THREE.Matrix4();
const billboardBasis = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)
  .multiply(
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -Math.PI / 2,
    ),
  );
const parentRotation = new THREE.Quaternion();
const localRotation = new THREE.Quaternion();
const pivotPosition = new THREE.Vector3();

function track(object, name, frame, globalTime, globals, fallback, interval) {
  const animation = object.animations.find((item) => item.name === name);
  if (!animation || animation.frames.length === 0) return fallback;
  const time =
    animation.globalSequenceId >= 0
      ? globalTime % globals[animation.globalSequenceId]
      : frame;
  const frames = animation.frames;
  let first = 0;
  let last = frames.length - 1;
  if (animation.globalSequenceId < 0 && interval) {
    while (first < frames.length && frames[first] < interval[0]) first++;
    while (last >= 0 && frames[last] > interval[1]) last--;
    if (first > last) return fallback;
  }
  let left = first;
  while (left + 1 <= last && frames[left + 1] <= time) left++;
  const right = Math.min(left + 1, last);
  if (
    animation.interpolationType === 0 ||
    left === right ||
    time <= frames[first]
  )
    return animation.values[left];
  const t = Math.max(
    0,
    Math.min(1, (time - frames[left]) / (frames[right] - frames[left])),
  );
  const a = animation.values[left];
  const b = animation.values[right];
  if (name === "KGRT" || name === "KTAR") {
    const result = new THREE.Quaternion()
      .fromArray(a)
      .slerp(new THREE.Quaternion().fromArray(b), t);
    if (animation.interpolationType >= 2) {
      const tangents = new THREE.Quaternion()
        .fromArray(animation.outTans[left])
        .slerp(new THREE.Quaternion().fromArray(animation.inTans[right]), t);
      result.slerp(tangents, 2 * t * (1 - t));
    }
    return result.toArray();
  }
  return Array.from(a, (value, index) => {
    if (animation.interpolationType === 2) {
      return (
        (2 * t ** 3 - 3 * t ** 2 + 1) * value +
        (t ** 3 - 2 * t ** 2 + t) * animation.outTans[left][index] +
        (-2 * t ** 3 + 3 * t ** 2) * b[index] +
        (t ** 3 - t ** 2) * animation.inTans[right][index]
      );
    }
    if (animation.interpolationType === 3) {
      return (
        (1 - t) ** 3 * value +
        3 * (1 - t) ** 2 * t * animation.outTans[left][index] +
        3 * (1 - t) * t ** 2 * animation.inTans[right][index] +
        t ** 3 * b[index]
      );
    }
    return value + (b[index] - value) * t;
  });
}

export class NativeModels {
  constructor(assets) {
    this.assets = assets;
    this.models = new Map();
    this.textures = new Map();
    this.staticPoses = new Map();
    this.staticBatches = new Map();
    this.animatedBuildings = [];
    this.animationTime = 0;
    this.attachmentErrors=new Set();
  }

  texture(path, wrapMode = 0) {
    let name = resourcePath(path);
    if (!this.assets.bytes.has(name)) name = name.replace(/\.tga$/, ".blp");
    const key = name + ":" + wrapMode;
    if (this.textures.has(key)) return this.textures.get(key);
    if (!this.assets.bytes.has(name)) {
      this.assets.unresolved.add(name);
      return null;
    }
    const pixels = this.assets.image(name);
    const result = new THREE.CanvasTexture(pixels);
    result.wrapS =
      wrapMode & 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    result.wrapT =
      wrapMode & 2 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    result.flipY = false;
    result.colorSpace = THREE.SRGBColorSpace;
    result.magFilter = THREE.LinearFilter;
    result.minFilter = THREE.LinearMipmapLinearFilter;
    this.textures.set(key, result);
    return result;
  }

  load(path) {
    const key = resourcePath(path).replace(/\.mdl$/,".mdx");
    if (this.models.has(key)) return this.models.get(key);
    const bytes = this.assets.bytes.get(key);
    if (!bytes) {
      this.assets.unresolved.add(key);
      return null;
    }
    const model = new Model();
    model.load(modelSource(key,bytes));
    if(key==="war3mapimported\\unstableconcoctionrangedisplay3.mdx"&&bytesToHex(sha256(new Uint8Array(bytes)))==="d5f01c0bffab14e0f5453dcc05837dc43951464da4353632f4abe85dcb073502"){
      model.geosetAnimations[0].alpha=1;
    }
    const objects = [
      ...model.bones,
      ...model.helpers,
      ...model.attachments,
      ...model.lights,
      ...model.particleEmitters,
      ...model.particleEmitters2,
      ...model.ribbonEmitters,
      ...model.eventObjects,
      ...model.collisionShapes,
    ];
    const baseCount = Math.max(0, ...objects.map((node) => node.objectId)) + 1;
    const virtualGroups = [];
    const geometries = model.geosets.map((geoset) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(geoset.vertices, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(geoset.normals, 3),
      );
      geometry.setAttribute(
        "uv",
        new THREE.BufferAttribute(geoset.uvSets[0], 2),
      );
      geometry.setIndex(new THREE.BufferAttribute(geoset.faces, 1));
      const groups = [];
      let cursor = 0;
      for (const count of geoset.matrixGroups) {
        groups.push(
          Array.from(geoset.matrixIndices.subarray(cursor, cursor + count)),
        );
        cursor += count;
      }
      const indices = new Uint16Array((geoset.vertices.length / 3) * 4);
      const weights = new Float32Array(indices.length);
      const groupOffset = baseCount + virtualGroups.length;
      virtualGroups.push(...groups);
      for (let index = 0; index < geoset.vertexGroups.length; index++) {
        const group=geoset.vertexGroups[index]<groups.length?geoset.vertexGroups[index]:0;
        indices[index * 4] = groups.length?groupOffset+group:0;
        weights[index * 4] = 1;
      }
      geometry.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
      geometry.setAttribute(
        "skinWeight",
        new THREE.BufferAttribute(weights, 4),
      );
      geometry.computeBoundingSphere();
      return geometry;
    });
    const result = { model, geometries, path: key, baseCount, virtualGroups };
    this.models.set(key, result);
    return result;
  }

  material(model, layer, team, overrides) {
    const definition = model.textures[layer.textureId];
    let path = definition?.path;
    if (definition?.replaceableId) {
      path =
        "ReplaceableTextures/" +
        replacements[definition.replaceableId] +
        ".blp";
      if (definition.replaceableId === 1 || definition.replaceableId === 2)
        path = path.replace("00.blp", String(team).padStart(2, "0") + ".blp");
      if (overrides[definition.replaceableId])
        path = overrides[definition.replaceableId];
    }
    const texture = path ? this.texture(path, definition.wrapMode) : null;
    const options = {
      map: texture,
      color: 0xffffff,
      side: layer.flags & 16 ? THREE.DoubleSide : THREE.FrontSide,
      transparent: layer.filterMode >= 2,
      alphaTest: layer.filterMode === 1 ? 0.75 : 0,
      depthWrite: layer.filterMode <= 1 && !(layer.flags & 128),
      depthTest: !(layer.flags & 64),
      opacity: layer.alpha,
    };
    if (layer.filterMode === 3 || layer.filterMode === 4)
      options.blending = THREE.AdditiveBlending;
    if (layer.filterMode === 5 || layer.filterMode === 6) {
      options.blending = THREE.CustomBlending;
      options.blendSrc =
        layer.filterMode === 5 ? THREE.ZeroFactor : THREE.DstColorFactor;
      options.blendDst = THREE.SrcColorFactor;
    }
    const material =
      layer.flags & 1
        ? new THREE.MeshBasicMaterial(options)
        : new THREE.MeshLambertMaterial(options);
    return material;
  }

  createStatic(path, team = 0, overrides = {}, tint, properties=[],nativeBuilding=false) {
    const source = this.load(path);
    if (!source) return null;
    if(nativeBuilding){
      const instance=new NativeInstance(this,source,team,overrides);
      instance.alternate=properties.includes("alternate");instance.nativeBuilding=true;instance.nativeAnimationProperties=[...properties];
      instance.sequence(/^stand\b/i);instance.updateAnimation(0);
      instance.nativeBounds=new THREE.Box3();
      const point=new THREE.Vector3();
      for(const binding of instance.bindings)if(binding.mesh.visible)for(let vertex=0;vertex<binding.mesh.geometry.attributes.position.count;vertex++)instance.nativeBounds.expandByPoint(binding.mesh.getVertexPosition(vertex,point));
      if(instance.nativeBounds.isEmpty())instance.nativeBounds.set(new THREE.Vector3().fromArray(source.model.extent.min),new THREE.Vector3().fromArray(source.model.extent.max));
      instance.nativeTint=tint?new THREE.Color(tint[0]/255,tint[1]/255,tint[2]/255):null;
      instance.nativeAlpha=(tint?.[3]??255)/255;
      this.animatedBuildings.push(instance);return instance;
    }
    const poseKey=source.path+":"+[...properties].sort().join(",");
    let pose = this.staticPoses.get(poseKey);
    if (!pose) {
      const instance = new NativeInstance(this, source, team, overrides);
      instance.alternate=properties.includes("alternate");
      instance.sequence(/^stand\b/i);
      instance.updateAnimation(0);
      instance.skeleton.computeBoneTexture();
      instance.skeleton.update();
      const bounds = new THREE.Box3();
      const point = new THREE.Vector3();
      for (const binding of instance.bindings) {
        if (!binding.mesh.visible) continue;
        for (
          let vertex = 0;
          vertex < binding.mesh.geometry.attributes.position.count;
          vertex++
        ) {
          bounds.expandByPoint(binding.mesh.getVertexPosition(vertex, point));
        }
      }
      if (bounds.isEmpty()) {
        bounds.min.fromArray(source.model.extent.min);
        bounds.max.fromArray(source.model.extent.max);
      }
      pose = { instance, source, bounds, updated: -1 };
      this.staticPoses.set(poseKey, pose);
    }
    const key = JSON.stringify([poseKey, team, overrides, tint]);
    let batch = this.staticBatches.get(key);
    if (!batch) {
      batch = new StaticModelBatch(this, pose, team, overrides, tint);
      this.staticBatches.set(key, batch);
    }
    const object = new THREE.Object3D();
    object.nativeBounds = pose.bounds;
    object.nativePose=pose.instance;
    object.nativeAnimationProperties=properties;
    batch.placements.push(object);
    return object;
  }

  attachStatic(scene) {
    for (const batch of this.staticBatches.values()) batch.attach(scene);
    for(const instance of this.animatedBuildings){
      scene.add(instance);instance.updateMatrixWorld(true);
      instance.nativeSphere=instance.nativeBounds.getBoundingSphere(new THREE.Sphere()).applyMatrix4(instance.matrixWorld);instance.nativeSphere.radius+=40;
    }
  }

  inspectStatic(path) {
    const buildings=this.animatedBuildings.filter(instance=>instance.source.path===resourcePath(path));
    if(buildings.length)return {sequence:buildings[0].source.model.sequences[buildings[0].sequenceIndex]?.name,visibleInstances:buildings.filter(instance=>instance.visible&&instance.bindings.some(binding=>binding.mesh.visible)).length,visibleGeosets:[...new Set(buildings.filter(instance=>instance.visible).flatMap(instance=>instance.bindings.filter(binding=>binding.mesh.visible).map(binding=>binding.geosetIndex)))]};
    const pose = [...this.staticPoses.values()].find(p=>p.source.path===resourcePath(path));
    if (!pose) return null;
    let visibleInstances = 0;
    const visibleGeosets = new Set();
    for (const batch of this.staticBatches.values()) {
      if (batch.pose !== pose || batch.count === 0) continue;
      visibleInstances += batch.count;
      for (const { binding, mesh } of batch.meshes) {
        if (mesh.visible) visibleGeosets.add(binding.geosetIndex);
      }
    }
    return {
      sequence: pose.source.model.sequences[pose.instance.sequenceIndex]?.name,
      visibleInstances,
      visibleGeosets: [...visibleGeosets],
    };
  }

  updateStatic(camera, revision, elapsed, counters) {
    this.animationTime += elapsed;
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    let visible = 0;
    for (const batch of this.staticBatches.values()) {
      if (batch.revision !== revision) batch.selectVisible(frustum, revision);
      if (!batch.count) continue;
      visible += batch.count;
      const pose = batch.pose;
      if (pose.updated !== this.animationTime) {
        pose.instance.elapsed = this.animationTime - elapsed;
        pose.instance.updateAnimation(elapsed);
        pose.instance.skeleton.update();
        pose.updated = this.animationTime;
      }
      batch.updateMaterials();
    }
    for(const instance of this.animatedBuildings){
      const inView=instance.visible&&frustum.intersectsSphere(instance.nativeSphere);
      if(inView){instance.updateAnimation(elapsed,camera);visible++;}
      else{instance.elapsed+=elapsed;for(const binding of instance.bindings)binding.mesh.visible=false;}
    }
    counters.visibleStatic = visible;
    counters.staticBatches = this.staticBatches.size;
  }

  create(path, team = 0, overrides = {}, ancestry = []) {
    const key=resourcePath(path).replace(/\.mdl$/,".mdx");
    if(ancestry.includes(key)||ancestry.length>=32){this.attachmentErrors.add("Recursive original model attachment: "+[...ancestry,key].join(" -> "));return null;}
    const source = this.load(path);
    if (!source) return null;
    return new NativeInstance(this, source, team, overrides,[...ancestry,key]);
  }
}

export class NativeInstance extends THREE.Group {
  constructor(factory, source, team, overrides,ancestry=[source.path]) {
    super();
    this.source = source;
    this.teamColor=team;
    this.elapsed = 0;
    this.alternate = false;
    this.sequenceIndex = Math.max(
      0,
      source.model.sequences.findIndex((sequence) =>
        /^stand\b/i.test(sequence.name) && !/\balternate\b/i.test(sequence.name),
      ),
    );
    this.bindings = [];
    const model = source.model;
    const nodes = [
      ...model.bones,
      ...model.helpers,
      ...model.attachments,
      ...model.lights,
      ...model.particleEmitters,
      ...model.particleEmitters2,
      ...model.ribbonEmitters,
      ...model.eventObjects,
      ...model.collisionShapes,
    ];
    const count = source.baseCount + source.virtualGroups.length;
    this.bones = Array.from({ length: count }, () => new THREE.Bone());
    for (const bone of this.bones) bone.matrixAutoUpdate = false;
    this.nodes = nodes;
    this.billboards = nodes.filter((node) => (node.flags & 8) !== 0);
    for (const node of nodes) {
      const bone = this.bones[node.objectId];
      const parent = this.bones[node.parentId];
      if (parent) parent.add(bone);
      else this.add(bone);
    }
    for (let index = 0; index < this.bones.length; index++) {
      if (!this.bones[index].parent) this.add(this.bones[index]);
    }
    this.skeleton = new THREE.Skeleton(
      this.bones,
      this.bones.map(() => new THREE.Matrix4()),
    );
    for (let index = 0; index < source.geometries.length; index++) {
      const geoset = model.geosets[index];
      for (const layer of model.materials[geoset.materialId]?.layers ?? []) {
        const material = factory.material(model, layer, team, overrides);
        const mesh = new THREE.SkinnedMesh(source.geometries[index], material);
        mesh.bind(this.skeleton, new THREE.Matrix4());
        mesh.frustumCulled = false;
        this.add(mesh);
        this.bindings.push({
          mesh,
          layer,
          geosetIndex: index,
          geoset: model.geosetAnimations.find(
            (item) => item.geosetId === index,
          ),
        });
      }
    }
    initializeModelAttachments(this,factory,team,overrides,ancestry);
    this.updateAnimation(0);
  }

  sequence(pattern) {
    const index = this.source.model.sequences.findIndex((item) =>
      pattern.test(item.name.replace(/\balternate\b\s*/ig,"").trim()) && this.alternate === /\balternate\b/i.test(item.name),
    );
    if (index >= 0 && index !== this.sequenceIndex) {
      this.sequenceIndex = index;
      this.elapsed = 0;
    }
  }

  updateAnimation(dt, camera) {
    this.elapsed += dt;
    const model = this.source.model;
    const globalTime=this.nativeGlobalElapsedMs??this.elapsed;
    const sequence = model.sequences[this.sequenceIndex];
    const begin = sequence?.interval[0] ?? 0;
    const end = sequence?.interval[1] ?? 1;
    const frame =
      begin +
      (this.effectOneShot
        ? Math.min(this.elapsed, Math.max(0, end - begin))
        : this.elapsed % Math.max(1, end - begin));
    for (const node of this.nodes) {
      pivot.fromArray(model.pivotPoints[node.objectId] ?? [0, 0, 0]);
      translation
        .fromArray(
          track(
            node,
            "KGTR",
            frame,
            globalTime,
            model.globalSequences,
            [0, 0, 0],
            sequence?.interval,
          ),
        )
        .add(pivot);
      rotation.fromArray(
        track(
          node,
          "KGRT",
          frame,
          globalTime,
          model.globalSequences,
          [0, 0, 0, 1],
          sequence?.interval,
        ),
      );
      scaling.fromArray(
        track(
          node,
          "KGSC",
          frame,
          globalTime,
          model.globalSequences,
          one.toArray(),
          sequence?.interval,
        ),
      );
      matrix.compose(translation, rotation, scaling);
      unpivot.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
      this.bones[node.objectId].matrix.multiplyMatrices(matrix, unpivot);
    }
    for (const binding of this.bindings) {
      const alpha = track(
        binding.layer,
        "KMTA",
        frame,
        globalTime,
        model.globalSequences,
        [binding.layer.alpha],
        sequence?.interval,
      )[0];
      const geosetAlpha = binding.geoset
        ? track(
            binding.geoset,
            "KGAO",
            frame,
            globalTime,
            model.globalSequences,
            [binding.geoset.alpha],
            sequence?.interval,
          )[0]
        : 1;
      const uvTrack =
        camera && model.textureAnimations[binding.layer.textureAnimationId];
      if (uvTrack && binding.mesh.material.map) {
        if (!binding.animatedMap) {
          binding.animatedMap = binding.mesh.material.map.clone();
          binding.mesh.material.map = binding.animatedMap;
        }
        const t = track(
          uvTrack,
          "KTAT",
          frame,
          globalTime,
          model.globalSequences,
          [0, 0, 0],
          sequence?.interval,
        );
        const r = track(
          uvTrack,
          "KTAR",
          frame,
          globalTime,
          model.globalSequences,
          [0, 0, 0, 1],
          sequence?.interval,
        );
        const k = track(
          uvTrack,
          "KTAS",
          frame,
          globalTime,
          model.globalSequences,
          [1, 1, 1],
          sequence?.interval,
        );
        const texture = binding.animatedMap;
        texture.matrixAutoUpdate = false;
        const cosine=1-2*r[2]*r[2],sine=2*r[2]*r[3],offsetX=t[0]-0.5,offsetY=t[1]-0.5;
        texture.matrix.set(k[0]*cosine,-k[0]*sine,k[0]*(cosine*offsetX-sine*offsetY)+0.5,k[1]*sine,k[1]*cosine,k[1]*(sine*offsetX+cosine*offsetY)+0.5,0,0,1);
      }
      const nativeOpacity=Math.max(0,Math.min(255,this.nativeOpacityByte??255))/255*(this.nativeBuilding?this.nativeAlpha??1:1),material=binding.mesh.material,transparent=binding.layer.filterMode>=2||nativeOpacity<1;
      if(material.transparent!==transparent){material.transparent=transparent;material.needsUpdate=true;}
      material.alphaTest=binding.layer.filterMode===1?0.75*Math.max(1/255,nativeOpacity):0;
      material.depthWrite=binding.layer.filterMode<=1&&!(binding.layer.flags&128)&&nativeOpacity===1;
      binding.mesh.material.opacity = alpha * geosetAlpha*nativeOpacity;
      binding.mesh.visible = Math.round(alpha * geosetAlpha*nativeOpacity * 10000) > 0;
      if (binding.geoset) {
        const color = track(
          binding.geoset,
          "KGAC",
          frame,
          globalTime,
          model.globalSequences,
          binding.geoset.color,
          sequence?.interval,
        );
        binding.mesh.material.color.setRGB(color[2], color[1], color[0]);
      }else binding.mesh.material.color.setHex(0xffffff);
      if(this.nativeTint)binding.mesh.material.color.multiply(this.nativeTint);
    }
    this.updateMatrixWorld(true);
    if (camera)
      for (const node of this.billboards) {
        const bone = this.bones[node.objectId];
        pivot.fromArray(model.pivotPoints[node.objectId] ?? [0, 0, 0]);
        pivotPosition.copy(pivot).applyMatrix4(bone.matrix);
        bone.matrix.decompose(translation, localRotation, scaling);
        bone.parent.getWorldQuaternion(parentRotation);
        rotation
          .copy(parentRotation)
          .invert()
          .multiply(camera.quaternion)
          .multiply(billboardBasis)
          .multiply(localRotation);
        bone.matrix
          .compose(pivotPosition, rotation, scaling)
          .multiply(unpivot.makeTranslation(-pivot.x, -pivot.y, -pivot.z));
        bone.updateMatrixWorld(true);
      }
    const inverse = this.matrixWorld.clone().invert();
    for (let index = 0; index < this.source.virtualGroups.length; index++) {
      const group = this.source.virtualGroups[index];
      const combined = new THREE.Matrix4();
      combined.elements.fill(0);
      for (const id of group) {
        const source = this.bones[id].matrixWorld.elements;
        for (let element = 0; element < 16; element++)
          combined.elements[element] += source[element] / group.length;
      }
      const target = this.bones[this.source.baseCount + index];
      target.matrix.multiplyMatrices(inverse, combined);
      target.updateMatrixWorld(true);
    }
    updateModelAttachments(this,camera,track,frame,sequence);
  }
}

class StaticModelBatch {
  constructor(factory, pose, team, overrides, tint) {
    this.factory = factory;
    this.pose = pose;
    this.team = team;
    this.overrides = overrides;
    this.tint =
      tint && new THREE.Color(tint[0] / 255, tint[1] / 255, tint[2] / 255);
    this.alpha = (tint?.[3] ?? 255) / 255;
    this.placements = [];
    this.matrixSources = [];
    this.meshes = [];
    this.count = 0;
    this.revision = -1;
  }

  attach(scene) {
    const source = this.pose.source;
    const skeleton = this.pose.instance.skeleton;
    const textureSize = skeleton.boneTexture.image.width;
    const sphere = this.pose.bounds.getBoundingSphere(new THREE.Sphere());
    for (const placement of this.placements) {
      placement.updateMatrixWorld(true);
      placement.nativeSphere = sphere
        .clone()
        .applyMatrix4(placement.matrixWorld);
      placement.nativeSphere.radius += 40;
    }
    for (const binding of this.pose.instance.bindings) {
      const material = this.factory.material(
        source.model,
        binding.layer,
        this.team,
        this.overrides,
      );
      material.onBeforeCompile = (shader) => {
        shader.uniforms.nativeBones = { value: skeleton.boneTexture };
        shader.uniforms.nativeBoneSize = { value: textureSize };
        shader.vertexShader =
          `
attribute vec4 skinIndex;
uniform sampler2D nativeBones;
uniform float nativeBoneSize;
mat4 nativeSkin(float index) {
 float offset=index*4.0;
 float x=mod(offset,nativeBoneSize);
 float y=floor(offset/nativeBoneSize);
 float size=nativeBoneSize;
 vec4 a=texture2D(nativeBones,vec2(x+0.5,y+0.5)/size);
 vec4 b=texture2D(nativeBones,vec2(x+1.5,y+0.5)/size);
 vec4 c=texture2D(nativeBones,vec2(x+2.5,y+0.5)/size);
 vec4 d=texture2D(nativeBones,vec2(x+3.5,y+0.5)/size);
 return mat4(a,b,c,d);
}
` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          "#include <beginnormal_vertex>\nobjectNormal=mat3(nativeSkin(skinIndex.x))*objectNormal;",
        );
        shader.vertexShader = shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\ntransformed=(nativeSkin(skinIndex.x)*vec4(transformed,1.0)).xyz;",
        );
      };
      material.customProgramCacheKey = () => "dota-native-static";
      const mesh = new THREE.InstancedMesh(
        binding.mesh.geometry,
        material,
        this.placements.length,
      );
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
      this.meshes.push({ mesh, binding });
    }
  }

  selectVisible(frustum, revision) {
    let count = 0;
    let changed = false;
    for (const placement of this.placements) {
      if (
        !placement.visible ||
        !frustum.intersectsSphere(placement.nativeSphere)
      )
        continue;
      if (this.matrixSources[count] !== placement) {
        this.matrixSources[count] = placement;
        changed = true;
        for (const entry of this.meshes)
          entry.mesh.setMatrixAt(count, placement.matrixWorld);
      }
      count++;
    }
    if (changed || count !== this.count || this.revision === -1) {
      for (const {mesh} of this.meshes) {
        mesh.count = count;
        if (!count) mesh.visible = false;
        if (changed) mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.count = count;
    this.revision = revision;
  }

  updateMaterials() {
    for (const entry of this.meshes) {
      entry.mesh.visible = this.count > 0 && entry.binding.mesh.visible;
      const material = entry.mesh.material;
      material.opacity = this.alpha * entry.binding.mesh.material.opacity;
      material.color.copy(entry.binding.mesh.material.color);
      if (this.tint) material.color.multiply(this.tint);
    }
  }
}
