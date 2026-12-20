import * as T from "three";

export const vec = (x, y, z) => new T.Vector3(x, y, z);
export const high = (v, h) => vec(v.x, v.y + h, v.z);
export const between = (a, b, t) => a.clone().lerp(b, t);
export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function painted(width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}
export function meshKit(world) {
  const batched = new Map(),
    solid = new Map();
  const palette = new Map();
  const color = (c) => {
    if (!palette.has(c)) palette.set(c, new T.Color(c));
    return palette.get(c);
  };
  const boxGeometry = new T.BoxGeometry();
  const poleGeometry = new T.CylinderGeometry(1, 1, 1, 9);
  const flat = new T.MeshLambertMaterial({ color: 0xffffff, side: T.DoubleSide, vertexColors: true });
  const rigid = new T.MeshLambertMaterial();
  const unit = vec(0, 1, 0);
  function instance(geometry, mat, p, s, q, c) {
    if (!solid.has(geometry)) solid.set(geometry, new Map());
    const batches = solid.get(geometry);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push([new T.Matrix4().compose(p, q, s), color(c)]);
  }
  function block(x, y, z, w, h, d, c, angle = 0, mat = rigid) {
    instance(boxGeometry, mat, vec(x, y, z), vec(w, h, d), new T.Quaternion().setFromAxisAngle(unit, angle), c);
  }
  function pole(a, b, r, c, geometry = poleGeometry, mat = rigid) {
    const v = b.clone().sub(a);
    const len = v.length();
    instance(
      geometry,
      mat,
      between(a, b, 0.5),
      vec(r, len, r),
      new T.Quaternion().setFromUnitVectors(unit, v.normalize()),
      c,
    );
  }
  function face(a, b, c, d, tint, u = 0, v = 0, u2 = 1, v2 = 1) {
    const mat = tint.isMaterial ? tint : flat;
    if (!batched.has(mat)) batched.set(mat, { positions: [], uv: [], colors: [] });
    const target = batched.get(mat);
    const { positions, colors, uv } = target;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    if (mat === flat) {
      const col = color(tint);
      for (let i = 0; i < 6; i++) colors.push(col.r, col.g, col.b);
    } else uv.push(u, v, u2, v, u2, v2, u, v, u2, v2, u, v2);
  }
  function finish() {
    const attach = (mesh, material) => {
      mesh.castShadow = !material.userData.noCast;
      mesh.receiveShadow = true;
      mesh.name = material.name || "Architecture";
      world.add(mesh);
    };
    for (const [mat, data] of batched) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(data.positions, 3));
      if (data.uv.length) geo.setAttribute("uv", new T.Float32BufferAttribute(data.uv, 2));
      if (data.colors.length) geo.setAttribute("color", new T.Float32BufferAttribute(data.colors, 3));
      geo.computeVertexNormals();
      attach(new T.Mesh(geo, mat), mat);
    }
    for (const [geometry, batches] of solid)
      for (const [material, list] of batches) {
        const mesh = new T.InstancedMesh(geometry, material, list.length);
        list.forEach(([matrix, tint], index) => {
          mesh.setMatrixAt(index, matrix);
          mesh.setColorAt(index, tint);
        });
        attach(mesh, material);
      }
    batched.clear();
    solid.clear();
  }
  return { face, block, pole, finish, instance };
}
export function surface(name, map, settings = {}) {
  const mat = new T.MeshLambertMaterial({ name, map, side: T.DoubleSide, ...settings });
  mat.userData.noCast = true;
  return mat;
}

export function materials() {
  const rand = rng(128);
  function granular(name, r, g, b, amount, extra) {
    const tex = painted(1024, 1024, (ctx, w, h) => {
      const buffer = ctx.createImageData(w, h);
      const data = buffer.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (x + w * y) * 4;
          const v = amount * (rand() + rand() - 1);
          data[i] = r + v;
          data[i + 1] = g + v;
          data[i + 2] = b + v;
          data[i + 3] = 255;
        }
      }
      ctx.putImageData(buffer, 0, 0);
      extra?.(ctx, w, h);
    });
    return surface(name, tex);
  }
  const grass = granular("Grass", 112, 147, 69, 46, (ctx, w, h) => {
    for (let x = 0; x < w; x += 256) {
      ctx.fillStyle = "rgba(225,253,136,.057)";
      ctx.fillRect(x, 0, 128, h);
    }
    for (let n = 0; n < 3600; n++) {
      ctx.fillStyle = rand() > 0.48 ? "rgba(239,229,109,.07)" : "rgba(28,79,29,.09)";
      ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 10, 2 + rand() * 19);
    }
  });
  const asphalt = granular("Road_Asphalt", 82, 84, 88, 30, (ctx, w, h) => {
    for (let n = 0; n < 2100; n++) {
      ctx.fillStyle = rand() > 0.5 ? "rgba(173,186,204,.014)" : "rgba(16,14,20,.032)";
      ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 7, rand() * 740);
    }
    for (const start of [287, 415, 613, 738]) {
      const shade = ctx.createLinearGradient(start - 120, 0, start + 120, 0);
      shade.addColorStop(0, "#10121900");
      shade.addColorStop(0.5, "#18191e2e");
      shade.addColorStop(1, "#14151900");
      ctx.fillStyle = shade;
      ctx.fillRect(start - 120, 0, 240, h);
    }
    ctx.fillStyle = "#11132630";
    for (const x of [50, 344, 690, 980]) ctx.fillRect(x, 0, 1.5, h);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = "#07090577";
      ctx.fillRect(rand() ** 3 * 125 + (i % 2) * 895, rand() * h, 1 + rand() * 3, rand() * 5);
    }
  });
  const gravel = granular("Runoff", 199, 179, 146, 66);
  const verge = granular("Apron", 109, 115, 118, 29);
  const kerb = surface(
    "Kerb",
    painted(512, 512, (ctx, w, h) => {
      ctx.fillStyle = "#ed3240";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#fbf9ed";
      ctx.fillRect(0, 0, w, h / 2);
      for (let i = 0; i < h; i += 32) {
        ctx.fillStyle = "#15152a48";
        ctx.fillRect(0, i, w, 5);
        ctx.fillStyle = "#ffffff66";
        ctx.fillRect(0, i + 5, w, 3);
      }
    }),
  );
  const noise = painted(512, 512, (ctx, w, h) => {
    ctx.strokeStyle = "#273846cc";
    ctx.lineWidth = 3;
    for (let s = -w; s <= w * 2; s += 24) {
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(s + w, h);
      ctx.moveTo(s, 0);
      ctx.lineTo(s - w, h);
      ctx.stroke();
    }
    ctx.fillStyle = "#172530";
    ctx.fillRect(0, 0, 5, h);
    ctx.fillRect(0, 0, w, 5);
  });
  const fence = surface("Safety_mesh", noise, { transparent: true, depthWrite: false, opacity: 0.74 });
  const line = new T.MeshLambertMaterial({
    name: "Line",
    color: 0xfafaf1,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  line.userData.noCast = true;
  const glass = surface(
    "Glass",
    painted(512, 512, (ctx, w, h) => {
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      ["#80bdd2", "#527a90", "#305667", "#173140", "#294856"].forEach((c, i) => gradient.addColorStop(i / 4, c));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = "rgba(193,232,234," + rand() * 0.14 + ")";
        ctx.fillRect(i * 64, 0, 64, h);
        ctx.fillStyle = "#254452";
        ctx.fillRect(i * 64, 0, 4, h);
        ctx.fillStyle = "#b2dce3";
        ctx.fillRect(i * 64 + 4, 0, 1, h);
      }
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = "#101e2d88";
        ctx.fillRect(0, i * 32, w, 2);
        ctx.fillStyle = "#dcfafba6";
        ctx.fillRect(0, i * 32 + 1, w, 1);
      }
    }),
  );
  const roof = surface(
    "Metal_roof",
    painted(512, 512, (ctx, w, h) => {
      ctx.fillStyle = "#d2dae2";
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 16) {
        ctx.fillStyle = "#a9b1bf";
        ctx.fillRect(x, 0, 2, h);
        ctx.fillStyle = "#f5f7fa";
        ctx.fillRect(x + 2, 0, 2, h);
      }
      ctx.fillStyle = "#6a7985";
      ctx.fillRect(0, 0, w, 3);
    }),
  );
  const chairs = surface(
    "Tribune",
    painted(2048, 512, (ctx, w, h) => {
      ctx.fillStyle = "#4d4351";
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 128; x++) {
          const n = (x + y * 0.65) % 75;
          const palette =
            n < 17
              ? ["#bd2539", "#e64640", "#ab2841"]
              : n < 40
                ? ["#ffb334", "#f8cc68", "#dc863a"]
                : ["#efd9b4", "#e6d8c6", "#dee1e1"];
          const left = x * 16,
            top = y * 16;
          ctx.fillStyle = "#201d28";
          ctx.fillRect(left + 1, top + 2, 15, 14);
          ctx.fillStyle = palette[Math.floor(rand() * 3)];
          ctx.fillRect(left + 1, top, 14, 10);
          ctx.fillStyle = "#ffffff73";
          ctx.fillRect(left + 1, top, 14, 2);
          if (rand() < 0.53) {
            ctx.fillStyle = ["#27374e", "#232636", "#b42e39", "#e6e5d6", "#e5532d", "#47576c"][
              Math.floor(rand() * 6)
            ];
            ctx.fillRect(left + 3, top + 5, 10, 9);
            ctx.fillStyle = rand() < 0.74 ? "#302a34" : "#caa492";
            ctx.fillRect(left + 5, top + 1, 6, 6);
          }
        }
      }
    }),
  );
  const signs = new Map();
  function sign(text, bg = "#bb172e", fg = "#ffffff", aspect = 7) {
    const key = text + bg + fg + aspect;
    if (!signs.has(key)) {
      const map = painted(1024, Math.max(64, Math.round(1024 / aspect)), (ctx, w, h) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = fg;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "italic 900 " + Math.round(0.68 * h) + "px Arial, sans-serif";
        ctx.fillText(text, w / 2, h * 0.54, w * 0.91);
      });
      signs.set(key, surface("Sign", map));
    }
    return signs.get(key);
  }
  return { asphalt, grass, gravel, verge, kerb, line, glass, roof, chairs, fence, sign };
}
