import * as THREE from "three";

const maxParticles = 12000;
const maxHistoryMs = 2000;
const maxHistorySamples = 256;
const micro = 1000000;
const axisX = new THREE.Vector3(1, 0, 0);
const axisY = new THREE.Vector3(0, 1, 0);
const axisZ = new THREE.Vector3(0, 0, 1);
const basisX = new THREE.Vector3();
const basisY = new THREE.Vector3();
const basisZ = new THREE.Vector3();
const basis = new THREE.Matrix4();

function decomposeEmitter(matrix, position, rotation, scale) {
  const m = matrix.elements;
  const x = m[0] || m[1] || m[2];
  const y = m[4] || m[5] || m[6];
  const z = m[8] || m[9] || m[10];
  if (x && y && z) {
    matrix.decompose(position, rotation, scale);
    return;
  }
  position.setFromMatrixPosition(matrix);
  scale.setFromMatrixScale(matrix);
  basisX.setFromMatrixColumn(matrix, 0).normalize();
  basisY.setFromMatrixColumn(matrix, 1).normalize();
  basisZ.setFromMatrixColumn(matrix, 2).normalize();
  if (x && y) basisZ.crossVectors(basisX, basisY).normalize();
  else if (y && z) basisX.crossVectors(basisY, basisZ).normalize();
  else if (z && x) basisY.crossVectors(basisZ, basisX).normalize();
  else {
    if (x) rotation.setFromUnitVectors(axisX, basisX);
    else if (y) rotation.setFromUnitVectors(axisY, basisY);
    else if (z) rotation.setFromUnitVectors(axisZ, basisZ);
    else rotation.identity();
    return;
  }
  rotation.setFromRotationMatrix(basis.makeBasis(basisX, basisY, basisZ)).normalize();
}

const corners = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];
const uv = [
  new THREE.Vector2(),
  new THREE.Vector2(),
  new THREE.Vector2(),
  new THREE.Vector2(),
];
const color = [1, 1, 1, 1];

function sample(state, node, name, elapsed, fallback) {
  const animation = node.animations?.find((item) => item.name === name);
  const initial = typeof fallback === "number" ? [fallback] : fallback;
  if (!animation?.frames.length)
    return { value: initial, token: "static", ago: 0 };
  const sequence = state.model.sequences[state.sequence];
  const interval = sequence?.interval ?? [0, 1];
  const global = animation.globalSequenceId >= 0;
  const duration = Math.max(
    1,
    global
      ? state.model.globalSequences[animation.globalSequenceId]
      : interval[1] - interval[0],
  );
  const cycle =
    global || !sequence?.nonLooping ? Math.floor(elapsed / duration) : 0;
  const time = global
    ? elapsed % duration
    : interval[0] +
      (sequence?.nonLooping ? Math.min(elapsed, duration) : elapsed % duration);
  let first = 0;
  let last = animation.frames.length - 1;
  if (!global) {
    while (first <= last && animation.frames[first] < interval[0]) first++;
    while (last >= first && animation.frames[last] > interval[1]) last--;
  }
  if (first > last) return { value: initial, token: "outside", ago: 0 };
  let left = first;
  while (left < last && animation.frames[left + 1] <= time) left++;
  const right = Math.min(last, left + 1);
  const a = animation.values[left];
  const b = animation.values[right];
  let value = Array.from(a);
  if (
    animation.interpolationType !== 0 &&
    left !== right &&
    time > animation.frames[first]
  ) {
    const t = THREE.MathUtils.clamp(
      (time - animation.frames[left]) /
        (animation.frames[right] - animation.frames[left]),
      0,
      1,
    );
    value = value.map((v, i) => {
      if (animation.interpolationType === 2)
        return (
          (2 * t ** 3 - 3 * t ** 2 + 1) * v +
          (t ** 3 - 2 * t ** 2 + t) * animation.outTans[left][i] +
          (-2 * t ** 3 + 3 * t ** 2) * b[i] +
          (t ** 3 - t ** 2) * animation.inTans[right][i]
        );
      if (animation.interpolationType === 3)
        return (
          (1 - t) ** 3 * v +
          3 * (1 - t) ** 2 * t * animation.outTans[left][i] +
          3 * (1 - t) * t ** 2 * animation.inTans[right][i] +
          t ** 3 * b[i]
        );
      return v + (b[i] - v) * t;
    });
  }
  state.owner.sampledTracks.add(name);
  return {
    value,
    token: [
      global ? animation.globalSequenceId : state.sequence,
      cycle,
      left,
    ].join(":"),
    ago: Math.max(0, time - animation.frames[left]),
  };
}

function random(record) {
  let value = record.seed;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  record.seed = value >>> 0;
  return record.seed / 4294967296;
}

function property(record, name, elapsed, fallback) {
  return sample(record.state, record.node, name, elapsed, fallback).value[0];
}

function blend(kind, mode) {
  if (kind === "ribbon")
    mode =
      mode === 3 || mode === 4
        ? 1
        : mode === 5
          ? 2
          : mode === 6
            ? 3
            : mode === 1
              ? 4
              : mode === 0
                ? -1
                : 0;
  return {
    mode,
    source:
      mode === 2
        ? THREE.ZeroFactor
        : mode === 3
          ? THREE.DstColorFactor
          : THREE.SrcAlphaFactor,
    destination:
      mode === 1
        ? THREE.OneFactor
        : mode === 2 || mode === 3
          ? THREE.SrcColorFactor
          : THREE.OneMinusSrcAlphaFactor,
  };
}

class EmitterBatch {
  constructor(world, texture, spec) {
    const config = blend(spec.kind, spec.mode);
    this.material = new THREE.MeshBasicMaterial({
      map: texture,
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: config.mode !== -1,
      blending: config.mode === -1 ? THREE.NoBlending : THREE.CustomBlending,
      blendSrc: config.source,
      blendDst: config.destination,
      blendEquation: THREE.AddEquation,
      alphaTest:
        config.mode === 4
          ? 0.75
          : config.mode === 2 || config.mode === 3
            ? 0.02
            : 0,
      depthWrite: false,
      depthTest: !(spec.kind === "ribbon" && spec.flags & 64),
      fog: !(spec.flags & (spec.kind === "ribbon" ? 32 : 262144)),
      toneMapped: false,
    });
    this.material.forceSinglePass = true;
    this.geometry = new THREE.BufferGeometry();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10 + (spec.priority ?? 0);
    this.mesh.userData.nativeEmitter = true;
    this.painted=-1;
    this.mesh.onAfterRender=()=>{this.painted=world.frame;};
    this.mesh.visible = false;
    world.scene.add(this.mesh);
    this.capacity = 0;
    this.count = 0;
  }

  reserve(count) {
    if (count <= this.capacity) return;
    let capacity = Math.max(32, this.capacity);
    while (capacity < count) capacity *= 2;
    const old = this.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [
      ["position", 3],
      ["uv", 2],
      ["color", 4],
    ]) {
      const attribute = new THREE.BufferAttribute(
        new Float32Array(capacity * 4 * size),
        size,
      ).setUsage(THREE.DynamicDrawUsage);
      const previous = old.getAttribute(name);
      if (previous) attribute.array.set(previous.array);
      geometry.setAttribute(name, attribute);
    }
    const indices = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++)
      indices.set(
        [i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3],
        i * 6,
      );
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry = geometry;
    this.mesh.geometry = geometry;
    this.capacity = capacity;
    old.dispose();
  }

  push(points, texcoords, tint) {
    this.reserve(this.count + 1);
    const positions = this.geometry.attributes.position.array;
    const colors = this.geometry.attributes.color.array;
    const coordinates = this.geometry.attributes.uv.array;
    for (let i = 0; i < 4; i++) {
      const vertex = this.count * 4 + i;
      points[i].toArray(positions, vertex * 3);
      texcoords[i].toArray(coordinates, vertex * 2);
      colors.set(tint, vertex * 4);
    }
    this.count++;
  }

  flush() {
    this.mesh.visible = this.count > 0;
    this.geometry.setDrawRange(0, this.count * 6);
    if (!this.count) return;
    for (const attribute of Object.values(this.geometry.attributes)) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * 4 * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

export class EffectEmitters {
  constructor(world) {
    this.world = world;
    this.active = new Map();
    this.states = new Set();
    this.batches = new Map();
    this.particles = [];
    this.particleLimit = maxParticles;
    this.sampledTracks = new Set();
    this.errors = new Set();
    this.uvCells = new Set();
    this.emitted = 0;
    this.dropped = 0;
    this.serial = 0;
    this.clock = 0;
    this.heads = 0;
    this.tails = 0;
    this.ribbonSegments = 0;
    this.recoveredInstances = 0;
    this.recoverySamples = 0;
    this.historyClamped = 0;
    this.historyUnavailable = 0;
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.back = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.start = new THREE.Vector3();
    this.normal = new THREE.Vector3();
  }

  reset(){
    this.active.clear();this.states.clear();this.particles=[];
    this.serial=0;this.clock=0;this.emitted=0;this.dropped=0;this.particleLimit=maxParticles;this.recoveredInstances=0;this.recoverySamples=0;this.historyClamped=0;this.historyUnavailable=0;
    for(const batch of this.batches.values()){batch.count=0;batch.flush();}
  }

  batch(instance, node, kind) {
    const model = instance.source.model;
    const layer =
      kind === "ribbon" ? model.materials[node.materialId]?.layers[0] : null;
    const definition =
      model.textures[kind === "ribbon" ? layer?.textureId : node.textureId];
    let path = definition?.path;
    const replaceable =
      kind === "ribbon"
        ? definition?.replaceableId
        : node.replaceableId || definition?.replaceableId;
    if (replaceable === 1 || replaceable === 2) {
      const team = String(instance.teamColor ?? instance.team ?? 0).padStart(
        2,
        "0",
      );
      path =
        "ReplaceableTextures\\" +
        (replaceable === 1 ? "TeamColor\\TeamColor" : "TeamGlow\\TeamGlow") +
        team +
        ".blp";
    }
    const texture = path
      ? this.world.models.texture(path, definition?.wrapMode ?? 0)
      : null;
    if (!texture || (kind === "ribbon" && !layer)) {
      this.errors.add("缺少原版发射器材质: " + (path ?? node.name));
      return null;
    }
    const spec = {
      kind,
      mode: kind === "ribbon" ? layer.filterMode : node.filterMode,
      flags: kind === "ribbon" ? layer.flags : node.flags,
      priority:
        node.priorityPlane ??
        model.materials[node.materialId]?.priorityPlane ??
        0,
    };
    const config = blend(kind, spec.mode);
    const key = [
      texture.uuid,
      config.mode,
      spec.flags & (kind === "ribbon" ? 96 : 262144),
      spec.priority,
    ].join(":");
    if (!this.batches.has(key))
      this.batches.set(key, new EmitterBatch(this.world, texture, spec));
    return this.batches.get(key);
  }

  bind(instance) {
    if (this.active.has(instance))
      return this.active.get(instance).records.length;
    const model = instance.source.model;
    instance.updateMatrixWorld(true);
    const state = {
      owner: this,
      instance,
      model,
      sequence: instance.sequenceIndex,
      elapsed: Math.max(0, Math.round(instance.elapsed ?? 0)),
      previousElapsed: Math.max(0, Math.round(instance.elapsed ?? 0)),
      historyReady: false,
      active: true,
      records: [],
      serial: ++this.serial,
    };
    for (const [kind, definitions] of [
      ["particle", model.particleEmitters2 ?? []],
      ["ribbon", model.ribbonEmitters ?? []],
    ])
      for (const node of definitions) {
        const bone = instance.bones[node.objectId];
        if (
          !bone ||
          !Number.isFinite(node.lifeSpan) ||
          Math.round(node.lifeSpan * 1000) <= 0
        ) {
          this.errors.add("原版发射器骨骼或寿命无效: " + node.name);
          continue;
        }
        const batch = this.batch(instance, node, kind);
        if (!batch) continue;
        let seed = (state.serial * 2654435761 + node.objectId + 1) >>> 0;
        for (const char of instance.source.path ?? node.name)
          seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
        const matrix = bone.matrixWorld.clone();
        state.records.push({
          state,
          kind,
          node,
          batch,
          bone,
          seed: seed || 1,
          lifeMs: Math.max(1, Math.round(node.lifeSpan * 1000)),
          credit: 0,
          token: null,
          previous: matrix.clone(),
          current: matrix.clone(),
          matrix,
          fromPosition: new THREE.Vector3(),
          toPosition: new THREE.Vector3(),
          fromRotation: new THREE.Quaternion(),
          toRotation: new THREE.Quaternion(),
          fromScale: new THREE.Vector3(),
          toScale: new THREE.Vector3(),
          position: new THREE.Vector3(),
          rotation: new THREE.Quaternion(),
          scale: new THREE.Vector3(),
          points: [],
        });
      }
    if (state.records.length) {
      this.active.set(instance, state);
      this.states.add(state);
    }
    return state.records.length;
  }

  release(instance, options) {
    const state = this.active.get(instance);
    if (!state) return false;
    state.active = false;
    this.active.delete(instance);
    if (options?.discard) {
      this.states.delete(state);
      this.particles = this.particles.filter(particle => particle.record.state !== state);
      for (const record of state.records) record.points.length = 0;
      return true;
    }
    instance.updateMatrixWorld(true);
    for (const record of state.records) {
      record.current.copy(record.bone.matrixWorld);
      record.matrix.copy(record.current);
    }
    return true;
  }

  spawn(record, elapsed, preAge = 0) {
    if (this.particles.length >= this.particleLimit) {
      this.dropped++;
      return;
    }
    const node = record.node;
    const pivot = record.state.model.pivotPoints[node.objectId] ?? [0, 0, 0];
    const width = property(record, "KP2N", elapsed, node.width) * 0.5;
    const length = property(record, "KP2W", elapsed, node.length) * 0.5;
    const latitude =
      (property(record, "KP2L", elapsed, node.latitude) * Math.PI) / 180;
    const variation = property(record, "KP2R", elapsed, node.variation);
    const speed = property(record, "KP2S", elapsed, node.speed);
    const gravity = property(record, "KP2G", elapsed, node.gravity);
    if (
      ![width, length, latitude, variation, speed, gravity].every(
        Number.isFinite,
      )
    ) {
      this.errors.add("发射器动画数值无效");
      return;
    }
    const position = new THREE.Vector3(
      pivot[0] + (random(record) * 2 - 1) * width,
      pivot[1] + (random(record) * 2 - 1) * length,
      pivot[2],
    );
    const rotation = new THREE.Quaternion()
      .setFromAxisAngle(axisZ, Math.PI / 2)
      .multiply(
        new THREE.Quaternion().setFromAxisAngle(
          axisY,
          (random(record) * 2 - 1) * latitude,
        ),
      );
    if (!(node.flags & 131072))
      rotation.multiply(
        new THREE.Quaternion().setFromAxisAngle(
          axisX,
          (random(record) * 2 - 1) * latitude,
        ),
      );
    const local = Boolean(node.flags & 524288);
    if (!local) {
      position.applyMatrix4(record.matrix);
      rotation.premultiply(record.rotation);
    }
    const velocity = new THREE.Vector3(0, 0, 1)
      .applyQuaternion(rotation)
      .multiplyScalar(speed * (1 + (random(record) * 2 - 1) * variation));
    if (!local) velocity.multiply(record.scale);
    const particle = {
      record,
      local,
      position,
      velocity,
      scale: record.scale.clone(),
      gravity: gravity * record.scale.z,
      ageMs: 0,
      lifeMs: record.lifeMs,
      facing: Math.atan2(velocity.y, velocity.x) - Math.PI + Math.PI / 8,
    };
    this.advanceParticle(particle, preAge);
    if (particle.ageMs < particle.lifeMs) this.particles.push(particle);
    this.emitted++;
  }

  advanceParticle(particle, dt) {
    particle.ageMs += dt;
    const seconds = dt / 1000;
    particle.velocity.z -= particle.gravity * seconds;
    particle.position.addScaledVector(particle.velocity, seconds);
  }

  emit(record, elapsed, dt) {
    const state = record.state;
    const sequence = state.model.sequences[state.sequence];
    if (
      !state.active ||
      state.instance.visible === false ||
      (sequence?.nonLooping &&
        elapsed > sequence.interval[1] - sequence.interval[0])
    )
      return;
    const node = record.node;
    const visibility = property(
      record,
      record.kind === "ribbon" ? "KRVS" : "KP2V",
      elapsed,
      1,
    );
    if (!Number.isFinite(visibility) || Math.round(visibility * 10000) <= 0)
      return;
    let count;
    let preAge = 0;
    if (record.kind === "particle") {
      const emission = sample(state, node, "KP2E", elapsed, node.emissionRate);
      const rate = emission.value[0];
      if (!Number.isFinite(rate)) {
        this.errors.add("原版发射率无效");
        return;
      }
      if (node.squirt) {
        if (record.token === emission.token) return;
        record.token = emission.token;
        record.credit += Math.round(Math.max(0, rate) * micro);
        count = record.credit >= micro ? Math.ceil(record.credit / micro) : 0;
        preAge = Math.min(dt, emission.ago);
      } else {
        record.credit += Math.round(Math.max(0, rate) * dt * 1000);
        count = Math.floor(record.credit / micro);
      }
      record.credit -= count * micro;
      const allowed = Math.min(count, this.particleLimit - this.particles.length);
      this.dropped += count - allowed;
      for (let i = 0; i < allowed; i++) this.spawn(record, elapsed, preAge);
    } else {
      const alpha = property(record, "KRAL", elapsed, node.alpha);
      if (Math.round(alpha * 10000) <= 0) return;
      record.credit += Math.round(node.emissionRate * dt * 1000);
      count = Math.floor(record.credit / micro);
      record.credit -= count * micro;
      const pivot = state.model.pivotPoints[node.objectId] ?? [0, 0, 0];
      for (let i = 0; i < Math.min(count, 64); i++) {
        const above = new THREE.Vector3(
          pivot[0],
          pivot[1] + property(record, "KRHA", elapsed, node.heightAbove),
          pivot[2],
        ).applyMatrix4(record.matrix);
        const below = new THREE.Vector3(
          pivot[0],
          pivot[1] - property(record, "KRHB", elapsed, node.heightBelow),
          pivot[2],
        ).applyMatrix4(record.matrix);
        record.points.push({ above, below, ageMs: 0, velocity: 0 });
        this.emitted++;
      }
    }
  }

  advanceRibbon(record, dt) {
    const seconds = dt / 1000;
    for (const point of record.points) {
      point.ageMs += dt;
      point.velocity -= record.node.gravity * seconds;
      point.above.z += point.velocity * seconds;
      point.below.z += point.velocity * seconds;
    }
    record.points = record.points.filter(point=>point.ageMs<record.lifeMs);
  }

  recoverHistory(state, requestedElapsed) {
    const history=state.instance.nativeEmitterHistory;
    if(!Array.isArray(history)||!history.length)return null;
    if(history.length>maxHistorySamples||history.some((point,index)=>!Number.isSafeInteger(point.elapsedMs)||point.elapsedMs<0||index>0&&point.elapsedMs<=history[index-1].elapsedMs||!Number.isSafeInteger(point.x)||!Number.isSafeInteger(point.y)||!Number.isFinite(point.height)||!Number.isSafeInteger(point.facingMilliRadians))){this.errors.add("原版发射器历史样本无效");return null;}
    const through=Math.min(requestedElapsed,history[history.length-1].elapsedMs),lifetime=Math.max(...state.records.map(record=>record.lifeMs)),start=Math.max(history[0].elapsedMs,through-Math.min(lifetime,maxHistoryMs));
    if(start>through)return null;
    if(start>0||requestedElapsed>through)this.historyClamped++;
    const instance=state.instance,saved={elapsed:instance.elapsed,position:instance.position.clone(),quaternion:instance.quaternion.clone(),scale:instance.scale.clone()},retained=this.particles.filter(particle=>particle.record.state!==state),previousLimit=this.particleLimit;
    this.particles=[];this.particleLimit=Math.max(0,maxParticles-retained.length);
    for(const record of state.records){record.points=[];record.token=null;record.credit=0;}
    const times=new Set([start,through]);for(let elapsed=start+16;elapsed<through;elapsed+=16)times.add(elapsed);for(const point of history)if(point.elapsedMs>start&&point.elapsedMs<through)times.add(point.elapsedMs);
    let samples=[...times].sort((a,b)=>a-b);if(samples.length>maxHistorySamples){const available=samples;samples=Array.from({length:maxHistorySamples},(_,index)=>available[Math.floor(index*(available.length-1)/(maxHistorySamples-1))]);this.historyClamped++;}
    let index=0,previous=start;
    const pose=elapsed=>{
      while(index+1<history.length&&history[index+1].elapsedMs<=elapsed)index++;
      const point=history[index],x=point.x/256,y=point.y/256;instance.position.set(x,y,(this.world.height?.(x,y)??0)+point.height);instance.rotation.z=point.facingMilliRadians/1000;instance.elapsed=elapsed;instance.updateAnimation(0,this.world.camera);instance.updateMatrixWorld(true);
      for(const record of state.records){record.matrix.copy(record.bone.matrixWorld);decomposeEmitter(record.matrix,record.position,record.rotation,record.scale);}
    };
    try{
      for(const elapsed of samples){
        const dt=elapsed-previous;for(const particle of this.particles)this.advanceParticle(particle,dt);this.particles=this.particles.filter(particle=>particle.ageMs<particle.lifeMs);for(const record of state.records)if(record.kind==="ribbon")this.advanceRibbon(record,dt);
        pose(elapsed);for(const record of state.records){if(elapsed===start&&start>0&&record.kind==="particle"&&record.node.squirt){const emission=sample(state,record.node,"KP2E",elapsed,record.node.emissionRate);if(emission.ago>0)record.token=emission.token;}this.emit(record,elapsed,dt);}previous=elapsed;this.recoverySamples++;
      }
      const lag=requestedElapsed-through;if(lag){for(const particle of this.particles)this.advanceParticle(particle,lag);this.particles=this.particles.filter(particle=>particle.ageMs<particle.lifeMs);for(const record of state.records)if(record.kind==="ribbon")this.advanceRibbon(record,lag);}
      for(const record of state.records){record.current.copy(record.matrix);record.previous.copy(record.matrix);}
    }finally{
      const recovered=this.particles;this.particles=retained.concat(recovered);this.particleLimit=previousLimit;instance.elapsed=saved.elapsed;instance.position.copy(saved.position);instance.quaternion.copy(saved.quaternion);instance.scale.copy(saved.scale);instance.updateAnimation(0,this.world.camera);instance.updateMatrixWorld(true);
    }
    if(requestedElapsed>0)this.recoveredInstances++;return requestedElapsed;
  }

  update(elapsedMs) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      this.errors.add("特效帧间隔无效");
      return;
    }
    const delta = Math.round(elapsedMs);
    this.clock += delta;
    for (const state of this.active.values()) {
      const now = Math.max(
        0,
        Math.round(state.instance.elapsed ?? state.elapsed + delta),
      );
      const changed=state.sequence!==state.instance.sequenceIndex,rewound=now<state.elapsed,jumped=now-state.elapsed>Math.max(100,delta*4),fresh=!state.historyReady;
      if (changed || rewound) {
        state.sequence = state.instance.sequenceIndex;
        state.previousElapsed = 0;
        for (const record of state.records) {
          record.token = null;
          record.credit = 0;
        }
      } else state.previousElapsed = state.elapsed;
      if(fresh||!changed&&(rewound||jumped)){
        const requested=Math.max(0,now-delta),restored=this.recoverHistory(state,requested);if(restored!==null)state.previousElapsed=restored;else if(requested>0&&Array.isArray(state.instance.nativeEmitterHistory))this.historyUnavailable++;
      }
      state.historyReady=true;
      state.elapsed = now;
      state.instance.updateMatrixWorld(true);
      for (const record of state.records) {
        const firstBurst = fresh && !state.instance.nativeEmitterHistory?.length && record.kind === "particle" && record.node.squirt;
        record.previous.copy(firstBurst ? record.bone.matrixWorld : record.current);
        record.current.copy(record.bone.matrixWorld);
        decomposeEmitter(
          record.previous,
          record.fromPosition,
          record.fromRotation,
          record.fromScale,
        );
        decomposeEmitter(
          record.current,
          record.toPosition,
          record.toRotation,
          record.toScale,
        );
      }
    }
    const window = Math.min(delta, 2000);
    const gap = delta - window;
    if (gap) this.advance(gap);
    let consumed = 0;
    while (consumed < window) {
      const dt = Math.min(16, window - consumed);
      consumed += dt;
      this.advance(dt);
      const fraction = delta ? (gap + consumed) / delta : 1;
      for (const state of this.active.values())
        for (const record of state.records) {
          record.position.lerpVectors(
            record.fromPosition,
            record.toPosition,
            fraction,
          );
          record.rotation.slerpQuaternions(
            record.fromRotation,
            record.toRotation,
            fraction,
          );
          record.scale.lerpVectors(record.fromScale, record.toScale, fraction);
          record.matrix.compose(record.position, record.rotation, record.scale);
          this.emit(
            record,
            Math.round(
              THREE.MathUtils.lerp(
                state.previousElapsed,
                state.elapsed,
                fraction,
              ),
            ),
            dt,
          );
        }
    }
    for (const state of this.states)
      if (
        !state.active &&
        !state.records.some((record) => record.points.length) &&
        !this.particles.some((particle) => particle.record.state === state)
      )
        this.states.delete(state);
    this.draw();
  }

  advance(dt) {
    for (const particle of this.particles) this.advanceParticle(particle, dt);
    this.particles = this.particles.filter(
      (particle) => particle.ageMs < particle.lifeMs,
    );
    for (const state of this.states)
      for (const record of state.records)
        if (record.kind === "ribbon") this.advanceRibbon(record,dt);
  }

  particleQuad(particle, tail, scale, phase, factor) {
    const record = particle.record;
    const node = record.node;
    this.center.copy(particle.position);
    if (particle.local) this.center.applyMatrix4(record.matrix);
    if (tail) {
      this.start
        .copy(particle.position)
        .addScaledVector(particle.velocity, -node.tailLength);
      if (particle.local) this.start.applyMatrix4(record.matrix);
      this.normal
        .subVectors(this.center, this.start)
        .normalize()
        .cross(this.back)
        .normalize()
        .multiplyScalar(scale * Math.abs(particle.scale.x));
      corners[0].copy(this.start).sub(this.normal);
      corners[1].copy(this.center).sub(this.normal);
      corners[2].copy(this.center).add(this.normal);
      corners[3].copy(this.start).add(this.normal);
      this.tails++;
    } else {
      const right =
        node.flags & 1048576
          ? new THREE.Vector3(
              Math.cos(particle.facing),
              Math.sin(particle.facing),
              0,
            )
          : this.right;
      const up =
        node.flags & 1048576
          ? new THREE.Vector3(
              -Math.sin(particle.facing),
              Math.cos(particle.facing),
              0,
            )
          : this.up;
      for (const [i, x, y] of [
        [0, -1, -1],
        [1, -1, 1],
        [2, 1, 1],
        [3, 1, -1],
      ])
        corners[i]
          .copy(this.center)
          .addScaledVector(right, x * scale * Math.abs(particle.scale.x))
          .addScaledVector(up, y * scale * Math.abs(particle.scale.y));
      this.heads++;
    }
    const columns = Math.max(1, node.columns);
    const rows = Math.max(1, node.rows);
    const interval = (tail ? node.tailIntervals : node.headIntervals)[phase];
    const count = interval[1] - interval[0];
    const cell = Math.min(
      columns * rows - 1,
      interval[0] +
        (count > 0 ? Math.floor(count * interval[2] * factor) % count : 0),
    );
    this.uvCells.add(cell);
    const left = (cell % columns) / columns;
    const top = Math.floor(cell / columns) / rows;
    uv[0].set(left + 1 / columns, top);
    uv[1].set(left, top);
    uv[2].set(left, top + 1 / rows);
    uv[3].set(left + 1 / columns, top + 1 / rows);
    record.batch.push(corners, uv, color);
  }

  draw() {
    this.world.camera.updateMatrixWorld();
    this.right
      .setFromMatrixColumn(this.world.camera.matrixWorld, 0)
      .normalize();
    this.up.setFromMatrixColumn(this.world.camera.matrixWorld, 1).normalize();
    this.back.setFromMatrixColumn(this.world.camera.matrixWorld, 2).normalize();
    for (const batch of this.batches.values()) batch.count = 0;
    this.heads = 0;
    this.tails = 0;
    this.ribbonSegments = 0;
    this.uvCells.clear();
    for (const particle of this.particles) {
      const node = particle.record.node;
      const middle = THREE.MathUtils.clamp(
        Math.round(node.timeMiddle * 10000),
        0,
        10000,
      );
      const first = particle.ageMs * 10000 < middle * particle.lifeMs;
      const phase = first ? 0 : 1;
      const factor = THREE.MathUtils.clamp(
        first
          ? (particle.ageMs * 10000) / Math.max(1, middle * particle.lifeMs)
          : (particle.ageMs * 10000 - middle * particle.lifeMs) /
              Math.max(1, (10000 - middle) * particle.lifeMs),
        0,
        1,
      );
      for (let i = 0; i < 3; i++)
        color[i] = THREE.MathUtils.lerp(
          node.segmentColors[phase][i],
          node.segmentColors[phase + 1][i],
          factor,
        );
      color[3] =
        THREE.MathUtils.lerp(
          node.segmentAlphas[phase],
          node.segmentAlphas[phase + 1],
          factor,
        ) / 255;
      const scale = THREE.MathUtils.lerp(
        node.segmentScaling[phase],
        node.segmentScaling[phase + 1],
        factor,
      );
      if (node.headOrTail !== 1)
        this.particleQuad(particle, false, scale, phase, factor);
      if (node.headOrTail !== 0)
        this.particleQuad(particle, true, scale, phase, factor);
    }
    for (const state of this.states)
      for (const record of state.records)
        if (record.kind === "ribbon" && record.points.length > 1) {
          const node = record.node;
          const tint = sample(
            state,
            node,
            "KRCO",
            state.elapsed,
            node.color,
          ).value;
          for (let i = 0; i < 3; i++) color[i] = tint[i];
          color[3] = property(record, "KRAL", state.elapsed, node.alpha);
          const columns = Math.max(1, node.columns);
          const rows = Math.max(1, node.rows);
          const slot =
            Math.max(
              0,
              Math.floor(
                property(record, "KRTX", state.elapsed, node.textureSlot),
              ),
            ) %
            (columns * rows);
          const count = record.points.length - 1;
          for (let i = 0; i < count; i++) {
            corners[0].copy(record.points[i].above);
            corners[1].copy(record.points[i].below);
            corners[2].copy(record.points[i + 1].below);
            corners[3].copy(record.points[i + 1].above);
            const left = ((slot % columns) + 1 - (i + 1) / count) / columns;
            const right = left + 1 / count / columns;
            const top = Math.floor(slot / columns) / rows;
            uv[0].set(right, top);
            uv[1].set(right, top + 1 / rows);
            uv[2].set(left, top + 1 / rows);
            uv[3].set(left, top);
            record.batch.push(corners, uv, color);
            this.ribbonSegments++;
          }
        }
    for (const batch of this.batches.values()) batch.flush();
  }

  inspect() {
    const records = [...this.states].flatMap((state) => state.records);
    return {
      boundInstances: this.active.size,
      retiringInstances: [...this.states].filter((state) => !state.active)
        .length,
      particles: this.particles.length,
      ribbonPoints: records.reduce(
        (sum, record) => sum + record.points.length,
        0,
      ),
      ribbonSegments: this.ribbonSegments,
      heads: this.heads,
      tails: this.tails,
      emitted: this.emitted,
      dropped: this.dropped,
      batches: this.batches.size,
      activeBatches: [...this.batches.values()].filter(
        (batch) => batch.count > 0,
      ).length,
      quads: [...this.batches.values()].reduce(
        (sum, batch) => sum + batch.count,
        0,
      ),
      uvCells: [...this.uvCells].sort((a, b) => a - b),
      sampledTracks: [...this.sampledTracks].sort(),
      errors: [...this.errors],
      samples: this.particles
        .slice(0, 6)
        .map((particle) => ({
          ageMs: particle.ageMs,
          lifeMs: particle.lifeMs,
          modelSpace: particle.local,
          position: particle.position.toArray(),
        })),
      clockMs: this.clock,
      recoveredInstances:this.recoveredInstances,
      recoverySamples:this.recoverySamples,
      historyClamped:this.historyClamped,
      historyUnavailable:this.historyUnavailable,
      historyBudgetMs:maxHistoryMs,
      historyBudgetSamples:maxHistorySamples,
    };
  }
}
