import * as T from "three";
import { origin } from "./shanghai-course.mjs";
import { vec } from "./shanghai-mesh.mjs";

function webpPixels(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(12) !== 0x56503858 || !(bytes[20] & 32)) return bytes;
  const start = 20 + view.getUint32(16, true);
  if (view.getUint32(start) !== 0x49434350) throw Error("无法识别画布 WebP 色彩配置");
  const size = view.getUint32(start + 4, true);
  const end = start + 8 + size + (size % 2);
  const result = new Uint8Array(bytes.length - end + start);
  result.set(bytes.subarray(0, start));
  result.set(bytes.subarray(end), start);
  result[20] &= ~32;
  new DataView(result.buffer).setUint32(4, result.length - 8, true);
  return result;
}

export function glb(scene, props, extras, night) {
  const extensions = ["KHR_materials_unlit", "EXT_texture_webp", "EXT_mesh_gpu_instancing"];
  const doc = {
    asset: {
      version: "2.0",
      generator: "Wire Board · Shanghai",
      copyright: "© OpenStreetMap contributors, ODbL 1.0",
    },
    extensionsUsed: extensions,
    extensionsRequired: extensions,
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors: [],
    bufferViews: [],
    animations: [],
    extras,
  };
  const chunks = [];
  let offset = 0,
    triangles = 0;
  function append(list, item) {
    list.push(item);
    return list.length - 1;
  }
  function store(bytes, target) {
    const index = append(doc.bufferViews, { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target });
    chunks.push([offset, bytes]);
    offset = (offset + bytes.byteLength + 3) & ~3;
    return index;
  }
  function accessor(bytes, type, components, target, normalized) {
    const componentType =
      bytes instanceof Float32Array
        ? 5126
        : bytes instanceof Uint32Array
          ? 5125
          : bytes instanceof Uint16Array
            ? 5123
            : 5121;
    const min = Array(components).fill(Infinity),
      max = Array(components).fill(-Infinity);
    for (let i = 0; i < bytes.length; i++) {
      const n = i % components;
      min[n] = Math.min(min[n], bytes[i]);
      max[n] = Math.max(max[n], bytes[i]);
    }
    return append(doc.accessors, {
      bufferView: store(bytes, target),
      componentType,
      count: bytes.length / components,
      type,
      min,
      max,
      normalized,
    });
  }
  const texIds = new Map();
  function texture(src) {
    if (texIds.has(src)) return texIds.get(src);
    const scale = Math.min(1, 2048 / src.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(src.width * scale);
    canvas.height = Math.round(src.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(1, -1);
    ctx.drawImage(src, 0, -canvas.height, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", src.width <= 1024 ? 0.88 : 0.78);
    if (!data.startsWith("data:image/webp;")) throw Error("需要支持 WebP 的构建浏览器");
    const bytes = Uint8Array.from(atob(data.split(",")[1]), (v) => v.charCodeAt(0));
    const source = append(doc.images, { bufferView: store(webpPixels(bytes)), mimeType: "image/webp" });
    const index = append(doc.textures, { sampler: 0, extensions: { EXT_texture_webp: { source } } });
    texIds.set(src, index);
    return index;
  }
  const materials = new Map();
  function material(mat) {
    if (materials.has(mat)) return materials.get(mat);
    const pbr = { metallicFactor: 0, roughnessFactor: 1, baseColorFactor: [1, 1, 1, mat.opacity] };
    if (mat.map) pbr.baseColorTexture = { index: texture(mat.map.image) };
    const index = append(doc.materials, {
      name: mat.name || "Structure",
      doubleSided: true,
      alphaMode: mat.transparent ? "BLEND" : "OPAQUE",
      pbrMetallicRoughness: pbr,
      extensions: { KHR_materials_unlit: {} },
    });
    materials.set(mat, index);
    return index;
  }
  function node(value) {
    const index = append(doc.nodes, value);
    doc.scenes[0].nodes.push(index);
    return index;
  }
  const normal = vec(0, 0, 0),
    sun = vec(-0.48, 0.85, 0.54).normalize(),
    tmpColor = new T.Color();
  function mesh(geometry, mat, indexedQuads) {
    const pos = geometry.getAttribute("position"),
      uv = geometry.getAttribute("uv"),
      normals = geometry.getAttribute("normal"),
      color = geometry.getAttribute("color");
    const count = indexedQuads ? (pos.count / 6) * 4 : pos.count;
    const xyz = new Float32Array(3 * count),
      tint = new Uint8Array(4 * count),
      coords = uv && mat.map ? new Float32Array(count * 2) : null;
    const lit = ["Sign", "Glass", "Line", "Light"].includes(mat.name);
    for (let i = 0; i < count; i++) {
      const src = indexedQuads ? Math.floor(i / 4) * 6 + [0, 1, 2, 5][i % 4] : i;
      const x = pos.getX(src),
        y = pos.getY(src),
        z = pos.getZ(src);
      xyz.set([x, y, z], i * 3);
      if (coords) coords.set([uv.getX(src), uv.getY(src)], i * 2);
      if (color) tmpColor.fromBufferAttribute(color, src);
      else tmpColor.copy(mat.color);
      const up = normals ? normal.fromBufferAttribute(normals, src) : normal.set(0, 1, 0);
      if (up.y < 0) up.negate();
      const incidence = Math.max(0, up.dot(sun));
      let gain = 0.56 + 0.49 * incidence;
      if (!night && indexedQuads && Math.abs(z) < 14 && y < 2 && ((x > -28 && x < 3) || (x > 332 && x < 364)))
        gain *= 0.67;
      if (night) {
        const n = lit
          ? 0.81
          : mat.name === "Planting"
            ? 0.085
            : mat.name === "Road_Asphalt"
              ? 0.54
              : mat.name === "Kerb"
                ? 0.68
                : 0.245;
        const pool = indexedQuads && !lit ? 0.79 + 0.2 * Math.sin(0.083 * x + 0.064 * z) : 1;
        gain = n * pool;
      }
      const byte = (n) => Math.min(255, Math.round(n * gain * 255));
      tint.set(
        [
          byte(tmpColor.r * (night ? 0.81 : 1)),
          byte(tmpColor.g * (night ? 0.93 : 1)),
          byte(tmpColor.b * (night ? 1.18 : 0.97)),
          255,
        ],
        i * 4,
      );
    }
    const attributes = {
      POSITION: accessor(xyz, "VEC3", 3, 34962),
      COLOR_0: accessor(tint, "VEC4", 4, 34962, true),
    };
    if (coords) attributes.TEXCOORD_0 = accessor(coords, "VEC2", 2, 34962);
    const primitive = { attributes, material: material(mat) };
    if (indexedQuads) {
      const ix = count > 65535 ? new Uint32Array(count * 1.5) : new Uint16Array(count * 1.5);
      for (let i = 0; i < count; i += 4) ix.set([i, i + 1, i + 2, i, i + 2, i + 3], i * 1.5);
      primitive.indices = accessor(ix, "SCALAR", 1, 34963);
    } else if (geometry.index) primitive.indices = accessor(geometry.index.array, "SCALAR", 1, 34963);
    return append(doc.meshes, { primitives: [primitive] });
  }
  const move = origin.clone().negate().toArray();
  for (const obj of scene.children) {
    if (!obj.isInstancedMesh) {
      const number = mesh(obj.geometry, obj.material, true);
      triangles += obj.geometry.attributes.position.count / 3;
      node({ name: obj.name, mesh: number, translation: move });
      continue;
    }
    let geo = obj.geometry;
    if (geo.type === "CylinderGeometry") geo = new T.CylinderGeometry(1, 1, 1, 5, 1, true);
    if (geo.type === "IcosahedronGeometry") geo = new T.IcosahedronGeometry(1, 0);
    const number = mesh(geo, obj.material, false);
    const slices = new Map();
    const p = new T.Vector3(),
      s = new T.Vector3(),
      q = new T.Quaternion(),
      matrix = new T.Matrix4();
    for (let i = 0; i < obj.count; i++) {
      obj.getMatrixAt(i, matrix);
      matrix.decompose(p, q, s);
      if (obj.material.name === "Planting" && Math.hypot(p.x, p.z - 275) > 930 && i % 3 !== 0) continue;
      const key = Math.floor((p.x + 90) / 290) + "," + Math.floor((p.z + 125) / 290);
      if (!slices.has(key)) slices.set(key, { positions: [], rotations: [], scales: [], colors: [] });
      const batch = slices.get(key);
      batch.positions.push(...p.sub(origin).toArray());
      batch.rotations.push(...q.normalize().toArray());
      batch.scales.push(...s.toArray());
      obj.getColorAt(i, tmpColor);
      batch.colors.push(...tmpColor.toArray());
    }
    for (const batch of slices.values()) {
      const attributes = {
        TRANSLATION: accessor(new Float32Array(batch.positions), "VEC3", 3),
        ROTATION: accessor(new Float32Array(batch.rotations), "VEC4", 4),
        SCALE: accessor(new Float32Array(batch.scales), "VEC3", 3),
        _COLOR_0: accessor(new Float32Array(batch.colors), "VEC3", 3),
      };
      node({ mesh: number, name: obj.name, extensions: { EXT_mesh_gpu_instancing: { attributes } } });
      triangles += ((geo.index?.count ?? geo.attributes.position.count) * batch.scales.length) / 9;
    }
  }
  const boards = new Map();
  let posts;
  for (const prop of props) {
    if (!boards.has(prop.label)) {
      const board = new T.PlaneGeometry(1.78, 0.98);
      board.rotateY(-Math.PI / 2);
      board.translate(0, 1.24, 0);
      boards.set(prop.label, mesh(board, scene.userData.signs.get(prop.label), false));
    }
    const upright = append(doc.nodes, { mesh: boards.get(prop.label) });
    const supports = append(doc.nodes, {
      mesh: (posts ??= mesh(
        new T.BoxGeometry(0.08, 0.76, 0.1).translate(0, 0.38, 0),
        new T.MeshBasicMaterial({ color: 0x71828c }),
        false,
      )),
    });
    const motion = append(doc.nodes, { name: prop.motionNode, children: [upright, supports] });
    const rot = new T.Quaternion().setFromAxisAngle(vec(0, 1, 0), prop.angle);
    node({
      name: prop.node,
      translation: prop.position,
      rotation: rot.toArray(),
      children: [motion],
      extras: { destructible: true, propIndex: prop.index, propId: prop.id },
    });
    for (const speed of ["low", "high"]) {
      const fast = speed === "high";
      const duration = fast ? 1.5 : 0.46875;
      const input = accessor(new Float32Array([0, duration * 0.36, duration]), "SCALAR", 1);
      const output = accessor(
        new Float32Array([0, 0, 0, fast ? 3 : 1, fast ? 2 : 0.35, 0, fast ? 8 : 2, -4, 0]),
        "VEC3",
        3,
      );
      const rotation = accessor(
        new Float32Array([0, 0, 0, 1, 0, 0, -0.70710678, 0.70710678, 0, 0, -1, 0]),
        "VEC4",
        4,
      );
      doc.animations.push({
        name: prop.clips[speed],
        samplers: [
          { input, output },
          { input, output: rotation },
        ],
        channels: [
          { sampler: 0, target: { node: motion, path: "translation" } },
          { sampler: 1, target: { node: motion, path: "rotation" } },
        ],
      });
    }
    triangles += 14;
  }
  doc.buffers = [{ byteLength: offset }];
  const description = new TextEncoder().encode(JSON.stringify(doc));
  const length = (description.byteLength + 3) & ~3;
  const result = new Uint8Array(28 + length + offset);
  const header = new DataView(result.buffer);
  [0x46546c67, 2, result.length, length, 0x4e4f534a].forEach((n, i) => header.setUint32(i * 4, n, true));
  result.fill(32, 20, 20 + length);
  result.set(description, 20);
  header.setUint32(20 + length, offset, true);
  header.setUint32(24 + length, 0x004e4942, true);
  for (const [at, bytes] of chunks)
    result.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), 28 + length + at);
  return {
    result,
    stats: {
      triangles: Math.round(triangles),
      materials: doc.materials.length,
      images: doc.images.length,
      vertices: doc.meshes.reduce((n, v) => n + doc.accessors[v.primitives[0].attributes.POSITION].count, 0),
    },
  };
}
