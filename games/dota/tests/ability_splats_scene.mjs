import * as THREE from "three";
import {DotaAssets} from "../web/assets.mjs";
import {DotaWorld} from "../web/world.mjs";
import {Battlefield} from "../web/battlefield.mjs";
import {DotaMatch} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {worldPoint} from "../shared/simulation-units.mjs";

function check(pass, message) {
  if (!pass) throw Error(message);
}

function verify(input) {
  return () => {
    try {
      return {...input(), passed: true};
    } catch (error) {
      return {passed: false, error: error.stack ?? String(error)};
    }
  };
}

try {
  const root = document.querySelector("main");
  const manifest = await (await fetch("/manifest.json")).json();
  const assets = new DotaAssets(manifest);
  await assets.prepare();
  const scene = await (await fetch("/scene.json")).json();
  const data = await (await fetch("/combat.json")).json();
  const world = new DotaWorld(root.querySelector(".dota-world"), assets, scene);
  const gl = world.renderer.getContext();
  const probe = stage => {
    const error = gl.getError();
    check(error === gl.NO_ERROR, "WebGL " + stage + " error " + error);
  };
  await world.load(await (await fetch("/scene.w3x")).arrayBuffer());
  probe("world");
  cancelAnimationFrame(world.frameHandle);
  const field = new Battlefield(world, data, root);
  world.battle = field;
  await field.prepare();
  probe("prepare");
  const match = new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")), data, "duel");
  const send = (actor, type, fields) => {
    const bytes = encodeOperation({type, actor, ...fields, frame: match.frame + 1, sequence: match.sequences[actor] + 1});
    check(match.apply(decodeOperation(bytes)), "Rejected " + type);
    return bytes.byteLength;
  };
  for (const [actor, key] of [[0, "jakiro"], [1, "sniper"]]) {
    send(actor, "pick", {arg: heroes.indexOf(key)});
    match.advance();
  }
  for (const unit of match.units.values()) {
    if (unit.kind !== "hero" && unit.kind !== "structure") unit.hp = 0;
  }
  for (const actor of [0, 1]) {
    const unit = match.hero(actor);
    Object.assign(unit, worldPoint(-960 + actor * 500, 832), {
      level: 16, skills: [0,0,0,0], points: 1, idleAggro: false, order: {type:"hold"},
    });
    match.updateVitals(unit);
    unit.mana = unit.maxMana;
  }
  match.unitBodies.invalidate();
  const draw = () => {
    world.renderer.setScissorTest(false);
    world.renderer.setViewport(0, 0, world.canvas.width, world.canvas.height);
    world.renderer.clear();
    field.fog.render();
  };
  const sync = (elapsed = 0) => {
    match.vision.update(match, true);
    const before = match.checksum();
    field.sync(match, 0);
    field.fog.update(match, field.actor);
    world.models.updateStatic(world.camera, world.cameraRevision, elapsed, world.performance);
    field.animate(elapsed);
    world.shadows.update();
    world.unitShadows.update();
    world.frame++;
    draw();
    probe("frame " + match.frame);
    check(before === match.checksum(), "Rendering changed Match");
  };
  const tick = () => {match.advance(); sync(50);};
  sync();
  world.cameraTarget = [-460,832];
  world.distance = 1380;
  world.updateCamera();
  sync();
  root.querySelector(".dota-loading").hidden = true;
  const renderer = field.visuals.abilitySplats;
  check(renderer, "Missing ability ubersplat renderer");
  const definition = data.abilities.A0O6.ubersplat;
  const texture = world.buildingSplats.textures.get(definition.texture);
  check(texture && texture.image.width === 64 && texture.image.height === 64, "Original BLP not prepared");
  check(!texture.flipY && !texture.generateMipmaps && texture.mipmaps.length === 7, "Invalid original mip/UV setup");
  check(texture.mipmaps.every(({width,height},index) => width === 64 >> index && height === width), "Malformed original mip chain");
  check(world.buildingSplats.records.every(record => record.mesh.material.map.mipmaps.length === 9), "Building mip regression");
  const records = () => [...renderer.records.values()];
  const compare = () => {
    const read = () => {
      draw();
      probe("draw");
      const pixels = new Uint8Array(world.canvas.width * world.canvas.height * 4);
      gl.readPixels(0,0,world.canvas.width,world.canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      probe("read");
      return pixels;
    };
    const normal = read();
    const visible = records().map(record => record.mesh).filter(mesh => mesh.visible);
    for (const mesh of visible) mesh.visible = false;
    const hidden = read();
    for (const mesh of visible) mesh.visible = true;
    const repeated = read();
    let pixels = 0, maximum = 0;
    for (let i = 0; i < normal.length; i+=4) {
      const delta = Math.max(Math.abs(normal[i]-hidden[i]), Math.abs(normal[i+1]-hidden[i+1]), Math.abs(normal[i+2]-hidden[i+2]));
      check(normal[i] === repeated[i] && normal[i+1] === repeated[i+1] && normal[i+2] === repeated[i+2], "Unstable comparison");
      maximum = Math.max(maximum, delta);
      if (delta > 8) pixels++;
    }
    check(pixels > 20, "IPTH did not alter the actual scene");
    return {pixels, maximum};
  };
  const meshCheck = ({mesh, definition: placement}) => {
    const {position, uv} = mesh.geometry.attributes;
    check(position.count === 25 && mesh.geometry.index.count === 96, "IPTH grid missing");
    for (let i=0;i<position.count;i++) {
      const x=position.getX(i), y=position.getY(i);
      check(Math.round(position.getZ(i)*256) === Math.round((world.height(x,y)+0.8)*256), "Wrong terrain offset");
      check(Math.round(uv.getX(i)*81920) === 256*x-placement.x+40960, "Wrong world X projection");
      check(Math.round(uv.getY(i)*81920) === 40960-256*y+placement.y, "Wrong world Y projection");
    }
    const material = mesh.material;
    check(mesh.frustumCulled && mesh.visible && mesh.renderOrder === 1, "Missing terrain render pass");
    check(material.map === texture && material.transparent && !material.depthWrite && material.depthTest, "Incorrect translucent material");
    check(material.blendSrc === THREE.SrcAlphaFactor && material.blendDst === THREE.OneMinusSrcAlphaFactor, "Wrong blend factors");
    check(material.color.getHex() === 0xffffff && Math.round(material.opacity * 255) === 255, "Create color overridden");
    const shader = {fragmentShader: "#include <alphatest_fragment>"};
    material.onBeforeCompile(shader);
    check(/diffuseColor\.a<=4\.0\/255\.0/.test(shader.fragmentShader), "Invalid alpha threshold");
  };
  let first, saved, clocks, started, checkpointChecksum;
  window.splatChecks = {
    initial: verify(() => {
      check(!records().length, "Unexpected pre-cast surface");
      send(0, "learn", {arg:1});
      tick();
      check(match.hero(0).skills[1] === 1, "Ice Path was not learned");
      const bytes = send(0, "groundCast", {arg:1,x:-360,y:832});
      for (let i=0; i<60 && !records().length; i++) tick();
      check(bytes === 20 && records().length === 1, "Expected first ground segment");
      first = records()[0];
      started = match.frame;
      meshCheck(first);
      check(first.definition.createdAtUs === started*50000, "Creation time drift");
      check(first.definition.x === match.hero(0).x && first.definition.y === match.hero(0).y, "Skipped count-zero creation at the caster");
      return {frame: started, bytes, mips: texture.mipmaps.length, difference: compare()};
    }),
    active: verify(() => {
      for (let count = 2; count<=10; count++) {
        tick();
        check(records().length === count && records()[0].mesh === first.mesh, "Missing, extra or replaced ice segments");
      }
      clocks = records().map(entry => entry.definition.createdAtUs);
      for (const [index, entry] of records().entries()) {
        meshCheck(entry);
        check(clocks[index] === (started+index)*50000, "Merged segment clocks");
        check(entry.definition.x === (-960+100*index)*256 && entry.definition.y === 832*256, "Wrong original segment center");
      }
      check(!match.events.some(event => event.kind === "jakiroIcePathHit"), "Damage before activation");
      tick();
      check(match.events.some(event => event.kind === "jakiroIcePathHit" && event.sourceAtUs === (started+10)*50000), "Missing count-ten activation");
      saved = match.checkpoint();
      checkpointChecksum = match.checksum();
      const difference = compare();
      const visual = field.visuals.inspect().abilitySplats;
      check(visual.length === 10 && visual.every(value => value.painted), "Missing painted IPTH");
      return {frame:match.frame, clocks, visual, difference};
    }),
    destroy: verify(() => {
      let geometries = 0, materials = 0;
      for (const {mesh} of records()) {
        mesh.geometry.addEventListener("dispose", () => geometries++);
        mesh.material.addEventListener("dispose", () => materials++);
      }
      while (match.frame < started+27) {
        tick();
        check(records().length === 10, "Early Destroy");
      }
      tick();
      check(!records().length && geometries === 10 && materials === 10, "Destroy left a surface or leaked a GPU resource");
      check(match.hero(0).skillState.jakiro.paths.some(path => path.innerActive), "Destroy tied to hit testing");
      return {frame: match.frame, geometries, materials};
    }),
    restore: verify(() => {
      match.restore(saved);
      sync();
      check(checkpointChecksum === match.checksum(), "Checkpoint diverged");
      check(records().length === 10 && records().every((entry,index) => entry.definition.createdAtUs === clocks[index]), "Lost segment clocks on restore");
      const descriptor = records()[0].definition;
      const before = match.checksum();
      renderer.sync(match, 0, [{...descriptor, createdAtUs:match.frame*50000+1}]);
      check(!records().length, "Future record appeared");
      renderer.sync(match, 0, [descriptor]);
      const old = records()[0].mesh;
      renderer.sync(match, 0, [{...descriptor,x:descriptor.x+128*256}]);
      meshCheck(records()[0]);
      check(old.parent === null, "Stale same-key position");
      const visibility = value => ({frame:match.frame,round:match.round,vision:{stateAt:()=>value}});
      renderer.sync(visibility(0), 0, [descriptor]);
      check(!records().some(entry => entry.mesh.visible), "Unexplored leak");
      renderer.sync(visibility(1), 0, [descriptor]);
      check(records()[0].mesh.visible, "RenderAlways fog composition missing");
      field.observer = true;
      renderer.sync(visibility(0), 0, [descriptor]);
      check(records()[0].mesh.visible, "Observer lost segment");
      field.observer = false;
      field.visuals.syncAttachments(match,0);
      check(before === match.checksum(), "Correction changed rules");
      return {frame:match.frame, difference: compare(), checksum:before};
    }),
    cleanup: verify(() => {
      let textures = 0;
      texture.addEventListener("dispose", () => textures++);
      const buildings = world.buildingSplats.records.length;
      field.visuals.reset();
      check(!records().length && textures === 0 && world.buildingSplats.records.length === buildings, "Spell reset changed building splats");
      field.visuals.syncAttachments(match, 0);
      check(records().length === 10, "Failed to reconstruct after reset");
      world.destroyLayout();
      world.destroy();
      check(!records().length && textures === 1, "World disposal leaked GPU memory");
      return {textures, buildings};
    }),
  };
  window.splatState = {ready:true};
} catch (error) {
  window.splatState = {ready:false,error:error.stack ?? String(error)};
}
