import * as THREE from "three";
import {fixed} from "../shared/navigation.mjs";

export class AbilitySplats {
  constructor(world, data) {
    this.world = world;
    this.records = new Map();
    this.settings = new Map();
    for (const {ubersplat} of [...Object.values(data.abilities),...Object.values(data.itemCatalog??{}).map(item=>item.active).filter(Boolean)])
      if (ubersplat) this.settings.set(ubersplat.id, ubersplat);
  }

  prime() {
    for (const settings of this.settings.values()) {
      const texture = this.world.buildingSplats.loadTexture(settings.texture);
      this.world.renderer.initTexture(texture);
    }
  }

  release(record) {
    const {mesh} = record;
    this.world.scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    this.records.delete(record.definition.key);
  }

  sync(match, team, definitions) {
    if (!this.settings.size) return;
    const now = match.frame * 50000;
    const observer = this.world.battle.observer;
    const active = new Set();
    for (const definition of definitions) {
      if (definition.kind !== "ubersplat" || definition.createdAtUs > now) continue;
      const {key, x, y, ubersplat, createColor, renderAlways} = definition;
      const settings = this.settings.get(ubersplat);
      if (!settings) continue;
      if (definition.audienceTeams && !definition.audienceTeams.includes(team) && !(observer && definition.observers)) continue;
      active.add(key);
      let record = this.records.get(key);
      if (record && (record.definition.x !== x || record.definition.y !== y || record.settings !== settings)) {
        this.release(record);
        record = null;
      }
      if (!record) {
        const mesh = this.world.buildingSplats.createMesh(settings, x / fixed, y / fixed);
        record = {definition, settings, mesh, painted: -1};
        mesh.onAfterRender = () => { record.painted = this.world.frame; };
        this.records.set(key, record);
      }
      record.definition = definition;
      record.phase = !definition.noBirthTime && now - definition.createdAtUs < settings.birthUs ? "birth" : "middle";
      const {mesh} = record;
      const [r, g, b, alpha] = createColor;
      mesh.material.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      mesh.material.opacity = alpha / 255;
      const visibility = observer ? 2 : match.vision.stateAt(team, x, y);
      mesh.visible = alpha > 4 && (visibility === 2 || renderAlways && visibility === 1);
    }
    for (const [key, record] of this.records)
      if (!active.has(key)) this.release(record);
  }

  reset() {
    for (const record of this.records.values()) this.release(record);
  }

  inspect() {
    return [...this.records.values()].map(({definition, settings, mesh, phase, painted}) => ({
      ...definition,
      createColor: [...definition.createColor],
      texture: settings.texture,
      scale: settings.scale,
      phase,
      vertices: mesh.geometry.attributes.position.count,
      indices: mesh.geometry.index.count,
      visible: mesh.visible,
      painted: mesh.visible && painted >= 0 && painted >= this.world.frame - 1,
    }));
  }
}
