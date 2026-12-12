import * as THREE from "three";
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image.js";

export class BuildingSplats {
  constructor(world, definitions) {
    this.world = world;
    this.textures = new Map();
    this.records = [];
    this.round = null;
    this.lastTime = null;
    this.disposed = false;
    const ids = new Set();
    for (const def of definitions) {
      if (ids.has(def.id))
        throw Error("Duplicate building ubersplat source " + def.id);
      ids.add(def.id);
      const object = world.objects.find((value) => value.sourceId === def.id);
      if (!object)
        throw Error("Original building ubersplat source missing " + def.id);
      const mesh = this.createMesh(def, object.x, object.y);
      this.records.push({
        def,
        object,
        mesh,
        phase: "middle",
        begin: 0,
        color: [...def.phaseColors[1]],
        fromColor: [...def.phaseColors[1]],
        lastAlive: true,
        lastAttached: true,
        x: object.x,
        y: object.y,
      });
    }
  }

  createMesh(def, x, y) {
    const material = new THREE.MeshBasicMaterial({
      map: this.loadTexture(def.texture),
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.SrcAlphaFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <alphatest_fragment>",
        "if(diffuseColor.a<=4.0/255.0)discard;",
      );
    };
    material.customProgramCacheKey = () => "dota-original-building-ubersplat-1";
    const mesh = new THREE.Mesh(this.createGeometry(def, x, y), material);
    mesh.renderOrder = 1;
    mesh.visible = false;
    this.world.scene.add(mesh);
    return mesh;
  }

  loadTexture(name) {
    if (this.textures.has(name)) return this.textures.get(name);
    const body = this.world.assets.bytes.get(name);
    if (!body)
      throw Error("Original ubersplat texture missing " + name);
    const parser = new BlpImage();
    parser.load(body);
    const mipmaps = [];
    for (let level = 0; level < parser.mipmaps(); level++) {
      const pixels = parser.getMipmap(level);
      mipmaps.push({
        data: pixels.data,
        width: pixels.width,
        height: pixels.height,
      });
      if (pixels.width === 1 && pixels.height === 1) break;
    }
    if (!mipmaps.length)
      throw Error("Original ubersplat mipmaps missing " + name);
    const first = mipmaps[0],
      texture = new THREE.DataTexture(
        first.data,
        first.width,
        first.height,
        THREE.RGBAFormat,
      );
    texture.mipmaps = mipmaps;
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapNearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    this.textures.set(name, texture);
    return texture;
  }

  createGeometry(def, x, y) {
    const origin = this.world.terrain.environment.centerOffset,
      side = def.scale * 2,
      cells = 2 + Math.floor(side / 128),
      vertices = cells + 1,
      left = origin[0] + Math.trunc((x - def.scale - origin[0]) / 128) * 128,
      bottom = origin[1] + Math.trunc((y - def.scale - origin[1]) / 128) * 128,
      positions = [],
      uv = [],
      indices = [];
    for (let row = 0; row < vertices; row++)
      for (let column = 0; column < vertices; column++) {
        const px = left + column * 128,
          py = bottom + row * 128;
        positions.push(px, py, this.world.height(px, py) + 0.8);
        uv.push(
          (px - (x - def.scale)) / side,
          1 - (py - (y - def.scale)) / side,
        );
        if (row < cells && column < cells) {
          const index = row * vertices + column;
          indices.push(
            index,
            index + 1,
            index + vertices,
            index + 1,
            index + vertices + 1,
            index + vertices,
          );
        }
      }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    return geometry;
  }

  phaseColor(record, now) {
    const { def } = record;
    if (record.phase === "gone") return [0, 0, 0, 0];
    if (record.phase === "middle") return [...def.phaseColors[1]];
    const birth = record.phase === "birth",
      duration = birth ? def.birthMs : def.decayMs,
      elapsed = Math.max(0, Math.min(duration, now - record.begin)),
      from = birth ? def.phaseColors[0] : record.fromColor,
      to = def.phaseColors[birth ? 1 : 2];
    if (elapsed >= duration) {
      record.phase = birth ? "middle" : "gone";
      return birth ? [...to] : [0, 0, 0, 0];
    }
    return from.map((value, index) =>
      Math.trunc(
        (value * (duration - elapsed) + to[index] * elapsed) / duration,
      ),
    );
  }

  update() {
    if (this.disposed) return;
    const battle = this.world.battle,
      match = battle?.match,
      now = match
        ? match.frame * 50
        : Math.round(this.world.models.animationTime ?? 0),
      round = match?.round ?? null,
      reset =
        this.lastTime === null || round !== this.round || now < this.lastTime;
    this.round = round;
    this.lastTime = now;
    for (const record of this.records) {
      const { object, def, mesh } = record,
        unit = object.unit,
        attached = !object.nativeRootAbility || object.instance.alternate,
        alive = unit ? unit.hp > 0 && !unit.hidden : object.instance.visible,
        hidden = Boolean(unit?.hidden),
        state =
          !match || battle.observer
            ? 2
            : match.vision.stateAt(
                battle.actor,
                Math.round(record.x * 256),
                Math.round(record.y * 256),
              );
      if (reset) {
        record.phase = attached ? "middle" : "gone";
        record.begin = now;
        record.fromColor = [...def.phaseColors[1]];
        record.lastAlive = true;
        record.lastAttached = attached;
      }
      if (hidden) {
        record.phase = "gone";
      } else if (!alive || !attached) {
        if (record.phase !== "decay" && record.phase !== "gone") {
          record.fromColor = this.phaseColor(record, now);
          record.begin =
            !alive && Number.isSafeInteger(unit?.diedAt)
              ? unit.diedAt * 50
              : now;
          record.phase = state === 2 ? "decay" : "gone";
        }
      } else if (!record.lastAlive || !record.lastAttached) {
        record.phase = "birth";
        record.begin = now;
        record.fromColor = [...def.phaseColors[0]];
        record.x = object.x;
        record.y = object.y;
        mesh.geometry.dispose();
        mesh.geometry = this.createGeometry(def, record.x, record.y);
      }
      record.color = this.phaseColor(record, now);
      mesh.material.color.setRGB(
        record.color[0] / 255,
        record.color[1] / 255,
        record.color[2] / 255,
        THREE.SRGBColorSpace,
      );
      mesh.material.opacity = record.color[3] / 255;
      mesh.visible =
        record.phase !== "gone" && record.color[3] > 4 && state !== 0;
      record.lastAlive = alive;
      record.lastAttached = attached;
    }
  }

  inspect() {
    return {
      buildings: this.records.length,
      visible: this.records.filter((record) => record.mesh.visible).length,
      records: this.records.map((record) => ({
        id: record.def.id,
        type: record.def.type,
        ubersplat: record.def.ubersplat,
        texture: record.def.texture,
        scale: record.def.scale,
        phase: record.phase,
        phaseStartMs: record.begin,
        alpha: record.color[3],
        rgba: [...record.color],
        visible: record.mesh.visible,
        vertices: record.mesh.geometry.attributes.position.count,
        indices: record.mesh.geometry.index.count,
        xFixed: Math.round(record.x * 256),
        yFixed: Math.round(record.y * 256),
        uuid: record.mesh.uuid,
      })),
    };
  }

  dispose() {
    if (this.disposed) return;
    for (const record of this.records) {
      this.world.scene.remove(record.mesh);
      record.mesh.geometry.dispose();
      record.mesh.material.dispose();
    }
    for (const texture of this.textures.values()) texture.dispose();
    this.disposed = true;
  }
}
