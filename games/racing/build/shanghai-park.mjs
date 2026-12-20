import * as T from "three";
import { grounds } from "./shanghai-grounds.mjs";
import { vec, rng, painted, surface } from "./shanghai-mesh.mjs";

export function surroundings(kit, m, route) {
  const { pole, block, instance, face } = kit;
  const random = rng(91093);
  const grass = (x, z, w, d, e = -0.68, mat = m.grass, scale = 55) => {
    face(vec(x, e, z), vec(x, e, z + d), vec(x + w, e, z + d), vec(x + w, e, z), mat, 0, 0, d / scale, w / scale);
  };
  grass(-5500, -5500, 11000, 11000, -0.86);
  const ground = grounds(face, groundsData);
  const groundPixels = ground.getImageData(0, 0, 4096, 4096).data;
  grass(-35, -83, 409, 164, -0.42, m.verge, 12);
  grass(-33, 10.5, 417, 54, -0.015, m.verge, 14);
  grass(-34, -77, 401, 64, -0.086, m.verge, 18);
  grass(-31, -16.5, 392, 8.6, -0.01, m.grass, 6);
  const water = surface(
    "Lake",
    painted(512, 512, (ctx, w, h) => {
      ctx.fillStyle = "#498580";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 8000; i++) {
        ctx.fillStyle = random() < 0.5 ? "#abdbd944" : "#11394933";
        ctx.fillRect(random() * w, random() * h, 2 + random() * 37, 0.3 + random() * 1.9);
      }
    }),
  );
  function pool(x, z, w, d, tilt) {
    const p = vec(x, -0.49, z);
    const at = (i, u) =>
      vec(x + (w * u * Math.cos(i)) / 2, -0.49, z + (d * u * Math.sin(i)) / 2 + tilt * Math.cos(i));
    for (let n = 0; n < 40; n++) {
      const a = (n * Math.PI) / 20,
        b = ((n + 1) * Math.PI) / 20;
      const a0 = at(a, 1),
        b0 = at(b, 1);
      face(p, a0, b0, p, water, 0, 0, 1, 1);
      face(a0, b0, at(b, 1.06), at(a, 1.06), 0x97a267);
    }
  }
  pool(145, 132, 336, 122, -8);
  pool(284, 116, 115, 74, -2);
  pool(107, 171, 154, 98, 9);

  const lodges = [
    [181, 141],
    [202, 141],
    [224, 162],
    [292, 105],
    [123, 143],
    [279, 139],
    [34, 132],
    [214, 107],
    [92, 150],
    [150, 165],
    [101, 96],
    [65, 139],
    [52, 108],
    [249, 134],
    [76, 102],
    [179, 175],
    [83, 184],
    [238, 99],
    [124, 196],
    [188, 95],
    [49, 170],
    [29, 101],
    [318, 96],
    [266, 99],
  ];
  for (const [x, z] of lodges) {
    for (const dx of [-6, 6])
      for (const dz of [-6, 6]) pole(vec(x + dx, -0.7, z + dz), vec(x + dx, 2.4, z + dz), 0.34, 0xd1d9d2);
    block(x, 1.74, z, 17, 0.35, 17, 0x8d9e99);
    block(x, 3.5, z, 14, 3.6, 14, 0x315d6c);
    for (const side of [-1, 1]) {
      const d = side * 7.03;
      face(vec(x - 7, 2, z + d), vec(x + 7, 2, z + d), vec(x + 7, 5.4, z + d), vec(x - 7, 5.4, z + d), m.glass);
    }
    block(x, 5.58, z, 19, 0.37, 19, 0x53606b);
    block(x, 5.91, z, 17, 0.18, 17, 0x84919a);
  }
  const treeTrunk = 0x695749;
  const leaf = new T.IcosahedronGeometry(1, 0);
  const crown = new T.IcosahedronGeometry(1, 1);
  const foliage = new T.MeshLambertMaterial({ flatShading: true, name: "Planting" });
  const lit = [0x64873e, 0x739852, 0x779242, 0x648447, 0x638050];
  const shaded = [0x395a33, 0x355835, 0x466434, 0x385838, 0x4a6a38];
  const q = new T.Quaternion();
  function tree(x, z, h, simple) {
    const a = random(),
      r = (0.228 + 0.19 * a) * h;
    const y = 0.66 * h;
    instance(
      simple ? leaf : crown,
      foliage,
      vec(x, y, z),
      vec(r, 0.46 * h, r * 0.9),
      q,
      shaded[Math.floor(random() * 5)],
    );
    if (!simple) {
      pole(vec(x, -1, z), vec(x, h * 0.52, z), 0.025 * h, treeTrunk);
      for (let j = 0; j < 3; j++) {
        const l = random() * 6.284;
        const dy = j === 0 ? 0.28 : 0.13;
        instance(
          leaf,
          foliage,
          vec(x + Math.cos(l) * r * 0.52, y + h * dy, z + Math.sin(l) * r * 0.6),
          vec(0.69 * r, h * 0.27, 0.7 * r),
          q,
          lit[Math.floor(random() * 5)],
        );
      }
    }
  }
  const grid = new Map();
  const key = (x, z) => Math.floor(x / 12) * 1000 + Math.floor(z / 12);
  for (let j = 0; j < route.points.length; j += 8) {
    const p = route.points[j];
    for (let i = -5; i <= 5; i++)
      for (let k = -5; k <= 5; k++) if (i * i + k * k <= 21) grid.set(key(p.x + i * 12, p.z + k * 12), 1);
  }
  function vacant(x, z) {
    if (grid.has(key(x, z))) return false;
    for (const [dx, dz] of [
      [0, 0],
      [3, 2],
      [-3, -3],
    ]) {
      const index = (Math.floor(2048 + (x + dx) * 2) + 4096 * Math.floor(1460 + (z + dz) * 2)) * 4;
      if (groundPixels[index + 1] - groundPixels[index] < 15 || groundPixels[index + 2] > 117) return false;
    }
    if (
      (x > -286 && x < 390 && z > -101 && z < 224) ||
      (x > 419 && z < 198 && z > -83) ||
      (x < -230 && x > -535 && z < 0 && z > -380)
    )
      return false;
    if (
      (x > 263 && x < 426 && z > 306 && z < 585) ||
      (x > 25 && x < 300 && z > -208 && z < -123) ||
      (x > 431 && x < 650 && z > -220 && z < -136)
    )
      return false;
    return true;
  }
  for (let n = 0; n < 326; n++) {
    const x = -855 + random() * 1845,
      z = -635 + random() * 1899;
    if (!vacant(x, z)) continue;
    const count = 8 + Math.floor(random() * 24);
    const bearing = random() * 6.283;
    for (let j = 0; j < count; j++) {
      const px = x + j * Math.cos(bearing) * 4 + random() * 20,
        pz = z + j * Math.sin(bearing) * 4 + random() * 20;
      if (!vacant(px, pz)) continue;
      tree(px, pz, 5 + random() * 11, Math.hypot(px, pz - 310) > 840 || random() < 0.36);
    }
  }
  for (const [x, z, n, dx, dz] of [
    [-170, -72, 52, 11, 0],
    [398, -75, 27, 12, 0],
    [722, -22, 48, 0, 10],
    [400, 40, 8, -3, 12],
    [16, 80, 30, 11, 0],
    [360, 115, 11, 0, 11],
    [653, 401, 31, 0, 11],
    [-557, -326, 48, 4, 10],
    [298, -228, 32, 11, 0],
    [-496, -416, 38, 10, 0],
    [325, 740, 26, 6, -7],
  ]) {
    for (let j = 0; j < n; j++) tree(x + dx * j + random() * 7, z + dz * j + random() * 6, 7 + random() * 9, false);
  }
  const warehouse = [0xcdd3d1, 0xa9b6bb, 0xb8bdc1, 0xb6b1aa, 0x96a1ac];
  for (let i = 0; i < 2400; i++) {
    const angle = random() * Math.PI * 2;
    const r = 920 + random() * 255;
    const x = Math.cos(angle) * r,
      z = Math.sin(angle) * r + 290;
    if (!vacant(x, z)) continue;
    tree(x, z, 13 + random() * 19, true);
  }
  for (let j = 0; j < 670; j++) {
    const angle = random() * Math.PI * 2;
    const radius = 1320 + random() * 1350;
    const x = radius * Math.cos(angle),
      z = radius * Math.sin(angle) + 300;
    const w = 12 + random() * 38,
      d = 14 + random() * 30;
    const h = 8 + random() ** 3 * (j % 4 === 0 ? 52 : 21);
    block(x, h * 0.5 - 1, z, w, h, d, warehouse[j % 5]);
    if (h > 27) {
      block(x, h, z, w * 0.48, 3, d * 0.68, 0x849499);
      for (let i = 4; i < h - 2; i += 4) block(x, i, z, w + 0.5, 1.75, d + 0.5, 0x637d8d);
    }
  }
  for (let j = 0; j < 12; j++) {
    const x = 97 + 14 * j;
    block(x, 1.8, -270, 13, 4.6, 19, 0x678797);
    block(x, 5, -270, 13.94, 0.52, 25, 0xe1e6ec);
    for (const z of [-281, -259]) block(x, 2, z, 0.32, 6, 0.32, 0x748692);
  }
  for (let j = 0; j < 8; j++) {
    const s = [755, 1370, 1958, 2555, 3020, 3770, 4280, 3980][j];
    const at = route.frame(s);
    const p = route.point(s, -44);
    const a = -Math.atan2(at.forward.z, at.forward.x);
    block(p.x, 3.6, p.z, 32, 8, 11, 0xb7c3c5, a);
    block(p.x, 6.2, p.z, 33, 2.14, 11.4, 0x567283, a);
    block(p.x, 7.53, p.z, 33, 0.47, 12, 0xdfe3e4, a);
  }
}

export function atmosphere(scene) {
  scene.background = new T.Color(0xb3d3f1);
  scene.fog = new T.FogExp2(0xc5d9e7, 0.00059);
  const sky = new T.Mesh(
    new T.SphereGeometry(4600, 32, 18),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;
    void main(){
      dir=position;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
      fragmentShader: `varying vec3 dir;
    float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
    float noise(vec2 p){
      vec2 f=fract(p),i=floor(p);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
    }
    void main(){
      vec3 d=normalize(dir);
      float t=max(0.,d.y);
      vec3 col=mix(vec3(.73,.85,.95),vec3(.063,.307,.685),1.-exp(-t*3.7));
      float sun=max(0.,dot(d,normalize(vec3(-.48,.85,.54))));
      col+=vec3(.6,.49,.36)*pow(sun,16.)+vec3(1.2)*pow(sun,550.);
      if(t>.012){
        vec2 uv=d.xz/(t+.028)*1.3;
        float n=0.,w=.54;
        for(int j=0;j<6;j++){
          n+=noise(uv)*w;
          uv=mat2(1.6,1.2,-1.2,1.6)*uv+vec2(4.1,2.1);
          w*=.49;
        }
        col=mix(col,vec3(.88,.93,.96)+.16*sun,smoothstep(.48,.79,n)*smoothstep(.02,.21,t)*.90);
      }
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -3;
  scene.add(sky);
  const fill = new T.HemisphereLight(0xf0f7ff, 0xbab9a3, 1.94);
  const sun = new T.DirectionalLight(0xffefd6, 2.03);
  sun.castShadow = true;
  const shadowSize = Math.min(innerWidth, innerHeight) < 600 ? 1536 : 3072;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.068;
  sun.shadow.radius = 2;
  scene.add(fill, sun, sun.target);
  return (camera, target, radius) => {
    sky.position.copy(camera.position);
    const span = Math.max(180, Math.min(940, radius * 1.04));
    sun.position.copy(target).add(vec(-680, 1200, 760));
    sun.target.position.copy(target);
    Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 10, far: 3600 });
    sun.shadow.camera.updateProjectionMatrix();
    scene.fog.density = 0.00069 - 0.000486 * Math.min(radius / 1240, 1);
  };
}
