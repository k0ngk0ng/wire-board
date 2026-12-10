import * as THREE from "three";
import { BattleEffects } from "./battle-effects.mjs";
import { teams } from "../shared/combat-rules.mjs";
import { fixed } from "../shared/navigation.mjs";

function heroesColor(def, side) {
  return def.abilities ? (side ? 7 : 1) : side ? 6 : 0;
}

const animations = {
  stand: /^stand\b/i,
  walk: /^walk\b/i,
  spell: /^spell\b/i,
  attack: /^attack\b/i,
  death: /^death\b/i,
};

export class Battlefield {
  constructor(world, data, root) {
    this.world = world;
    this.data = data;
    this.dynamic = new Map();
    this.static = new Map();
    this.pool = new Map();
    this.overlay = root.querySelector(".dota-unit-bars");
    this.minimap = root.querySelector(".dota-minimap canvas");
    this.minimap.width = this.minimap.height = 256;
    this.lastFrame = -1;
    for (const shop of data.shops) {
      const obj = world.objects.find(
        (o) => o.x === shop.xy[0] && o.y === shop.xy[1],
      );
      if (obj) {
        obj.shop = shop;
        obj.displayName = shop.name;
      }
    }
    for (const [i, def] of [...data.structures, ...data.fountains].entries()) {
      const obj = world.objects.find(
        (o) => o.x === def.xy[0] && o.y === def.xy[1],
      );
      if (obj) {
        obj.battleId = 100 + i;
        obj.displayName = def.name;
        this.static.set(100 + i, obj);
      }
    }
    this.fog = new BattlefieldFog(world);
    this.visuals = new BattleEffects(
      world,
      data,
      (path, team) => this.take(path, team),
      (mesh) => this.release(mesh),
    );
  }

  async prepare() {
    for (const path of this.data.resources) {
      if (path.endsWith(".blp")) this.world.assets.image(path);
      if (path.endsWith(".mdx")) this.world.models.load(path);
    }
    for (const [side, team] of teams.entries()) {
      for (const d of [
        ...Object.values(this.data.heroes),
        ...Object.values(this.data.creeps[team]),
      ]) {
        const mesh = this.take(d.model, heroesColor(d, side));
        if (mesh) this.release(mesh);
      }
    }
    await this.visuals.prime();
  }

  effect(event, match) {
    this.visuals.event(event, match);
  }

  blueprint(unit) {
    return this.match.blueprint(unit);
  }

  take(path, color) {
    const key = path + ":" + color;
    const pool = this.pool.get(key);
    const instance = pool?.pop() ?? this.world.models.create(path, color);
    if (instance) {
      instance.poolKey = key;
      instance.elapsed = 0;
      instance.rotation.set(0, 0, 0);
      instance.scale.setScalar(1);
      instance.visible = true;
      this.world.scene.add(instance);
    }
    return instance;
  }

  release(instance) {
    this.world.scene.remove(instance);
    const pool = this.pool.get(instance.poolKey) ?? [];
    if (pool.length < 12) {
      pool.push(instance);
      this.pool.set(instance.poolKey, pool);
    } else {
      instance.skeleton.dispose();
      for (const b of instance.bindings) {
        b.animatedMap?.dispose();
        b.mesh.material.dispose();
      }
    }
  }

  drop(id, obj) {
    this.release(obj.instance);
    this.dynamic.delete(id);
    const index = this.world.objects.indexOf(obj);
    if (index >= 0) this.world.objects.splice(index, 1);
    if (this.world.selected === obj) this.world.setSelected(null);
  }

  sync(match, actor) {
    const world = this.world,
      side = Math.max(actor, 0);
    const changed =
      this.lastFrame !== match.frame ||
      this.match !== match ||
      this.revision !== world.cameraRevision;
    const roundChanged = this.round !== match.round;
    if (roundChanged) {
      for (const [id, obj] of this.dynamic) this.drop(id, obj);
      world.hero = null;
      this.visuals.reset();
      if (world.portrait) {
        world.portraitScene.remove(world.portrait);
        world.portrait.skeleton.dispose();
        for (const b of world.portrait.bindings) b.mesh.material.dispose();
        world.portrait = null;
        world.portraitKey = null;
      }
      this.fog.memory.fill(0);
    }
    this.round = match.round;
    this.match = match;
    this.actor = side;
    if (!changed && !roundChanged) return;
    this.lastFrame = match.frame;
    this.revision = world.cameraRevision;
    if (world.hero && world.hero.unit?.key !== match.hero(side)?.key) {
      this.drop(world.hero.battleId, world.hero);
      world.hero = null;
      world.cameraTarget = [-7000, 6500];
      world.updateCamera();
    }
    for (const [id, obj] of this.static) {
      obj.unit = match.units.get(id);
      const visible = obj.unit.hp > 0;
      if (obj.instance.visible !== visible) {
        obj.instance.visible = visible;
        world.cameraRevision++;
      }
    }
    for (const [id, obj] of this.dynamic)
      if (!match.units.has(id)) this.drop(id, obj);
    for (const u of match.units.values()) {
      if (u.kind === "structure") continue;
      const own = u.kind === "hero" && u.team === side;
      const x = u.x / fixed,
        y = u.y / fixed;
      const near =
        Math.abs(x - world.cameraTarget[0]) <
          world.distance * (1 + world.camera.aspect) &&
        Math.abs(y - world.cameraTarget[1]) < world.distance * 2;
      let obj = this.dynamic.get(u.id);
      if (!own && (!near || u.hp <= 0 || !match.visibleTo(side, u))) {
        if (obj) this.drop(u.id, obj);
        continue;
      }
      if (!obj) {
        const d = this.blueprint(u),
          color =
            u.kind === "hero" ? (u.team === 0 ? 1 : 7) : u.team === 0 ? 0 : 6;
        const instance = this.take(d.model, color);
        if (!instance) continue;
        obj = {
          id: u.kind === "hero" ? u.key : "creep-" + u.id,
          type: d.id,
          battleId: u.id,
          model: d.model,
          name: d.properName ?? d.name,
          displayName: d.properName ?? d.name,
          color,
          team: color,
          scale: Number(d.modelScale ?? 1),
          fields: { scale: d.selectionScale ?? 1 },
          instance,
        };
        this.dynamic.set(u.id, obj);
        world.objects.push(obj);
        instance.scale.setScalar(obj.scale);
        const seq = instance.source.model.sequences.find((s) =>
          /^stand\b/i.test(s.name),
        );
        const extent = seq?.extent ?? instance.source.model.extent;
        obj.hitBox = new THREE.Box3(
          new THREE.Vector3().fromArray(extent.min),
          new THREE.Vector3().fromArray(extent.max),
        );
        if (obj.hitBox.isEmpty() || obj.hitBox.max.z <= obj.hitBox.min.z)
          obj.hitBox.set(
            new THREE.Vector3(-28, -28, 0),
            new THREE.Vector3(28, 28, 110),
          );
      }
      if (u.key === "sven") {
        const change =
          u.strengthUntil > match.frame
            ? this.data.abilities.A1WH.transform
            : this.data.heroes.sven;
        if (obj.model !== change.model) {
          const mesh = this.take(change.model, obj.color);
          if (mesh) {
            this.release(obj.instance);
            obj.instance = mesh;
            obj.model = change.model;
            obj.scale = Number(change.modelScale);
            mesh.scale.setScalar(obj.scale);
            if (world.selected === obj) world.selectPortrait(obj);
          }
        }
      }
      obj.unit = u;
      obj.goalX = x;
      obj.goalY = y;
      obj.motionSpeed = match.stats(u).speed;
      if (obj.x === undefined || Math.hypot(x - obj.x, y - obj.y) > 220) {
        obj.x = x;
        obj.y = y;
        obj.instance.position.set(x, y, world.height(x, y));
      }
      obj.instance.visible = u.hp > 0;
      obj.instance.rotation.z = u.facing / 1000;
      obj.instance.sequence(animations[u.action] ?? animations.stand);
      if (obj.actionAt !== u.actionAt && ["attack", "spell"].includes(u.action))
        obj.instance.elapsed = 0;
      obj.actionAt = u.actionAt;
      if (own && !world.hero) {
        world.hero = obj;
        world.cameraTarget = [x, y];
        world.updateCamera();
      }
    }
    this.visuals.sync(match, side);
    if (match.frame % 4 === 0 || roundChanged || !this.fog.active)
      this.fog.update(match, side);
  }

  animate(elapsed) {
    const world = this.world;
    if (!this.match) return;
    for (const obj of this.dynamic.values()) {
      if (!obj.instance.visible) continue;
      const dx = obj.goalX - obj.x,
        dy = obj.goalY - obj.y,
        gap = Math.hypot(dx, dy);
      if (gap > 0) {
        const direction = obj.unit.facing / 1000;
        const correction =
          obj.unit.action === "walk" &&
          gap <= obj.motionSpeed * 0.11 &&
          dx * Math.cos(direction) + dy * Math.sin(direction) < -0.5;
        if (!correction) {
          const ratio = Math.min(
            1,
            (((obj.motionSpeed * elapsed) / 1000) *
              (gap > obj.motionSpeed * 0.15 ? 1.5 : 1.12)) /
              gap,
          );
          obj.x += dx * ratio;
          obj.y += dy * ratio;
          obj.instance.position.set(obj.x, obj.y, world.height(obj.x, obj.y));
        }
      }
      const point = world.project(obj);
      if (
        point[0] < -180 ||
        point[0] > world.canvas.width + 180 ||
        point[1] < -160 ||
        point[1] > world.canvas.height
      )
        continue;
      obj.instance.updateAnimation(elapsed);
    }
    this.visuals.animate(elapsed);
    if (world.selected?.unit) world.setSelected(world.selected);
    this.drawBars();
  }

  drawBars() {
    const match = this.match,
      world = this.world;
    if (!match) return;
    const w = world.canvas.width,
      h = world.canvas.height;
    if (this.overlay.width !== w || this.overlay.height !== h) {
      this.overlay.width = w;
      this.overlay.height = h;
    }
    const ctx = this.overlay.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    for (const obj of [...this.dynamic.values(), ...this.static.values()]) {
      const u = obj.unit;
      if (
        !u ||
        u.hp <= 0 ||
        !obj.instance.visible ||
        (u.kind === "structure" && u.hp === u.maxHp && world.selected !== obj)
      )
        continue;
      const [x, y] = world.project(
        obj,
        u.kind === "structure" ? 165 : u.kind === "hero" ? 138 : 88,
      );
      if (x < 0 || x > w || y < 2 || y > h * 0.72) continue;
      const width = u.kind === "hero" ? 48 : 33,
        height = 4;
      ctx.fillStyle = "#131510";
      ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, height + 2);
      ctx.fillStyle = u.team === this.actor ? "#40c83f" : "#df4735";
      ctx.fillRect(x - width / 2, y, (width * u.hp) / u.maxHp, height);
    }
    const mini = this.minimap.getContext("2d");
    mini.clearRect(0, 0, 256, 256);
    if (match.phase !== "picking") {
      mini.drawImage(this.fog.mini, 0, 0, 256, 256);
      for (const unit of match.units.values()) {
        if (
          unit.hp <= 0 ||
          (unit.team !== this.actor && !match.visibleTo(this.actor, unit))
        )
          continue;
        const x = (unit.x / fixed + 8192) / 64,
          y = (8192 - unit.y / fixed) / 64,
          size = unit.kind === "hero" ? 5 : unit.kind === "structure" ? 3 : 2;
        mini.fillStyle =
          unit.kind === "hero" && unit.team === this.actor
            ? "#fff365"
            : unit.team === this.actor
              ? "#4ceb53"
              : "#ef4c39";
        mini.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
    const area = [
      [0, 0],
      [w, 0],
      [w, h * 0.72],
      [0, h * 0.72],
    ].map(([x, y]) => world.groundAt(x, y));
    if (area.every(Boolean)) {
      mini.strokeStyle = "#f5f3ca";
      mini.lineWidth = 1;
      mini.beginPath();
      area.forEach((p, i) => {
        const x = (p.x + 8192) / 64,
          y = (8192 - p.y) / 64;
        if (i) mini.lineTo(x, y);
        else mini.moveTo(x, y);
      });
      mini.closePath();
      mini.stroke();
    }
  }
}

class BattlefieldFog {
  constructor(world) {
    this.world = world;
    const size = 128;
    this.memory = new Uint8Array(size * size);
    this.values = new Uint8Array(size * size);
    this.texture = new THREE.DataTexture(
      this.values,
      size,
      size,
      THREE.RedFormat,
    );
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.mini = document.createElement("canvas");
    this.mini.width = this.mini.height = size;
    this.image = this.mini.getContext("2d").createImageData(size, size);
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.screen = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        sceneMap: { value: this.target.texture },
        depthMap: { value: this.target.depthTexture },
        fogMap: { value: this.texture },
        inverseProjection: { value: world.camera.projectionMatrixInverse },
        cameraWorld: { value: world.camera.matrixWorld },
      },
      vertexShader:
        "varying vec2 screenUv;void main(){screenUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}",
      fragmentShader: `uniform sampler2D sceneMap,depthMap,fogMap;uniform mat4 inverseProjection,cameraWorld;varying vec2 screenUv;
void main(){float depth=texture2D(depthMap,screenUv).r;vec4 p=inverseProjection*vec4(screenUv*2.0-1.0,depth*2.0-1.0,1.0);vec2 world=(cameraWorld*vec4(p.xyz/p.w,1.0)).xy;float v=texture2D(fogMap,(world+8192.0)/16384.0).r;gl_FragColor=vec4(texture2D(sceneMap,screenUv).rgb*v,1.0);
#include <colorspace_fragment>
}`,
    });
    this.screen.add(
      new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material),
    );
  }

  update(match, side) {
    this.active = match.phase !== "picking";
    if (!this.active) return;
    this.values.set(this.memory);
    const reveal = (x, y, r) => {
      const col = (x + 8192) / 128,
        row = (y + 8192) / 128,
        radius = r / 128;
      for (
        let j = Math.max(0, Math.floor(row - radius));
        j <= Math.min(127, Math.ceil(row + radius));
        j++
      )
        for (
          let i = Math.max(0, Math.floor(col - radius));
          i <= Math.min(127, Math.ceil(col + radius));
          i++
        ) {
          if ((i + 0.5 - col) ** 2 + (j + 0.5 - row) ** 2 > radius * radius)
            continue;
          const k = j * 128 + i;
          this.memory[k] = 78;
          this.values[k] = 255;
        }
    };
    for (const u of match.units.values())
      if (u.team === side && u.hp > 0)
        reveal(u.x / fixed, u.y / fixed, match.sight(u));
    reveal(-7000, 6800, 700);
    this.texture.needsUpdate = true;
    const pixels = this.image.data;
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++)
        pixels[((127 - y) * 128 + x) * 4 + 3] = Math.round(
          (255 - this.values[y * 128 + x]) * 0.7,
        );
    this.mini.getContext("2d").putImageData(this.image, 0, 0);
  }

  render() {
    const w = this.world,
      r = w.renderer;
    if (!this.active) {
      r.render(w.scene, w.camera);
      return;
    }
    if (
      this.target.width !== w.canvas.width ||
      this.target.height !== w.canvas.height
    )
      this.target.setSize(w.canvas.width, w.canvas.height);
    r.setRenderTarget(this.target);
    r.clear();
    r.render(w.scene, w.camera);
    r.setRenderTarget(null);
    r.setViewport(0, 0, w.canvas.width, w.canvas.height);
    r.render(this.screen, this.camera);
  }
}
