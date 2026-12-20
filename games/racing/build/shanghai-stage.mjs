import * as T from "three";
import { circuit } from "./shanghai-route.mjs";
import { roadway } from "./shanghai-road.mjs";
import { buildings } from "./shanghai-architecture.mjs";
import { surroundings } from "./shanghai-park.mjs";
import { materials, meshKit, vec, high, rng } from "./shanghai-mesh.mjs";
import { course, origin } from "./shanghai-course.mjs";
import { glb } from "./shanghai-glb.mjs";

const route = circuit(mapData, profileData);
const race = course(route);
const group = new T.Group();
const kit = meshKit(group),
  m = materials();
roadway(kit, m, route, race);
window.course = race.data();

const lights = [];
function prepare() {
  buildings(kit, m, route);
  surroundings(kit, m, route);
  for (let s = 0; s < 5451; s += 72) {
    if (s < 390 || (s > 4700 && s < 4905)) continue;
    const side = Math.floor(s / 72) % 2 === 0 ? 1 : -1;
    const base = race.mount(s, side);
    const top = high(base, 13);
    const light = route.point(s, side * 10, 13);
    kit.pole(high(base, -2), top, 0.13, 0x525d6a);
    kit.pole(top, light, 0.105, 0x748695);
    kit.block(light.x, light.y, light.z, 2, 0.31, 1, 0xfff8d6);
    lights.push({ position: light.sub(origin).toArray(), color: [255, 240, 204], size: 1.6 });
  }
  for (let x = 0; x < 342; x += 18) {
    for (const [z, h] of [
      [-18, 32],
      [26, 6.1],
    ]) {
      lights.push({ position: vec(x, h, z).sub(origin).toArray(), color: [255, 244, 218], size: 1.6 });
    }
  }
  kit.finish();
  group.userData.signs = new Map([50, 100, 150].map((n) => [n, m.sign(String(n), "#ffffff", "#121921", 1.82)]));
}
function sky(night) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const random = rng(820);
  const gradient = ctx.createLinearGradient(0, 0, 0, 125);
  gradient.addColorStop(0, night ? "#22305000" : "#c5dfed00");
  gradient.addColorStop(0.14, night ? "#343e59" : "#d4e5f1");
  gradient.addColorStop(0.7, night ? "#202333" : "#8eacba");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1024, 128);
  for (let x = 0; x < 1024; x += 4) {
    const h = 8 + Math.floor(random() ** 3 * 14);
    ctx.fillStyle = night ? "#272e42" : "#abbfca";
    ctx.fillRect(x, h, 4, 128);
    if (night && random() > 0.42) {
      ctx.fillStyle = "#ebd199";
      ctx.fillRect(x, h + 1, 1, 1);
    }
  }
  return canvas.toDataURL("image/png").split(",")[1];
}
function miniature() {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 432;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, 432);
  gradient.addColorStop(0, "#edf4f6");
  gradient.addColorStop(1, "#d6e3dc");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 768, 432);
  const xy = (p) => [
    384 + (-p.x * 0.974 - p.z * 0.228 + 60) * 0.52,
    201 + (p.x * 0.228 - p.z * 0.974 + 345) * 0.32,
  ];
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const p of route.points) ctx.lineTo(...xy(p));
  ctx.closePath();
  for (const [dy, w, col] of [
    [5, 18, "#a4b7b8"],
    [0, 19, "#ffffff"],
    [0, 13, "#344455"],
    [0, 2, "#97abbb"],
  ]) {
    ctx.save();
    ctx.translate(0, dy);
    ctx.lineWidth = w;
    ctx.strokeStyle = col;
    ctx.stroke();
    ctx.restore();
  }
  const [x, y] = xy(route.point(190));
  ctx.fillStyle = "#e02d3b";
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - 1, y - 48, 3, 48);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 5; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#ffffff" : "#192c40";
      ctx.fillRect(x + c * 6, y - 48 + r * 6, 6, 6);
    }
  const mini = document.createElement("canvas");
  mini.width = 384;
  mini.height = 216;
  mini.getContext("2d").drawImage(canvas, 0, 0, 384, 216);
  return mini.toDataURL("image/webp", 0.96).split(",")[1];
}
window.packCourse = (catalog, night) => {
  if (!group.children.length) prepare();
  const environment = {
    horizon: {
      sun_top_side: night ? [8, 14, 38] : [64, 142, 211],
      sun_opposite_side: night ? [41, 54, 85] : [205, 227, 242],
      earth_top: night ? [34, 38, 48] : [107, 137, 124],
    },
    fog: { density: night ? 20 : 11, color: night ? [35, 44, 65] : [183, 208, 225] },
    lights: night ? lights : [],
  };
  const { result, stats } = glb(
    group,
    catalog.props,
    {
      geometryHash: catalog.geometry,
      propsCatalogHash: catalog.catalogHash,
      environment,
      period: night ? "night" : "day",
      circuit: "shanghai",
    },
    night,
  );
  const lines = [];
  for (let i = 0; i < result.length; i += 32766)
    lines.push(btoa(String.fromCharCode(...result.subarray(i, i + 32766))));
  return { model: lines.join(""), stats, horizon: sky(night), preview: night ? null : miniature() };
};
