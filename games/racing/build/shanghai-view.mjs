import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { meshKit, materials, vec } from "./shanghai-mesh.mjs";
import { circuit, lap, wrap } from "./shanghai-route.mjs";
import { roadway } from "./shanghai-road.mjs";
import { buildings } from "./shanghai-architecture.mjs";
import { surroundings, atmosphere } from "./shanghai-park.mjs";

const find = (id) => document.getElementById(id);
const canvas = find("scene");
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(49, 1, 0.28, 5600);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false;
controls.maxPolarAngle = Math.PI * 0.497;
controls.minDistance = 3;
controls.maxDistance = 3080;
controls.zoomToCursor = true;
const renderer = new T.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const daylight = atmosphere(scene);
const route = circuit(mapData, profileData);
const kit = meshKit(scene);
const inks = materials();
roadway(kit, inks, route);
buildings(kit, inks, route);
surroundings(kit, inks, route);
kit.finish();

const views = {
  straight: [[-147, 85, 79], [104, 4, -6], 46, 0],
  grid: [[31, 2.64, -2], [220, 7, 0], 60, 31],
  snail: [[698, 129, 181], [512, 3, 95], 51, 698],
  esses: [[88, 139, 607], [232, 0, 353], 53, 2160],
  bank: [[-152, 104, 1029], [64, 1, 814], 47, 3450],
  hairpin: [[-539, 84, -455], [-419, 0, -226], 48, 4802],
  overview: [[339, 1530, -671], [82, 0, 293], 48, 0],
};
const links = [...document.querySelectorAll("button[data-view]")];
const play = find("play"),
  slider = find("position");
let selected = "straight",
  station = 0,
  playing = false,
  prior = 0,
  previousShadow = -1;
let dirty = true,
  placed = false;

function mapCoord(p) {
  return [(-p.x * 0.974 - p.z * 0.228 + 96) / 8.1 + 81, (p.x * 0.228 - p.z * 0.974 + 346) / 8.1 + 72];
}
const path = route.points
  .filter((_, index) => index % 7 === 0)
  .map((p) =>
    mapCoord(p)
      .map((v) => v.toFixed(2))
      .join(","),
  )
  .join(" ");
find("course").setAttribute("d", "M" + path + " Z");
function showPosition(distance) {
  station = wrap(distance);
  slider.value = String(Math.floor(station));
  slider.style.setProperty("--progress", (station * 100) / lap + "%");
  const [x, y] = mapCoord(route.point(station));
  find("locator").setAttribute("transform", "translate(" + x + " " + y + ")");
  find("readout").textContent = (Math.floor(station) / 1000).toFixed(3) + " km";
}
function stop() {
  playing = false;
  play.setAttribute("aria-pressed", "false");
  play.setAttribute("aria-label", "巡游一圈");
  play.title = "巡游一圈";
  find("play-title").textContent = "巡游一圈";
}
function light(target, distance) {
  daylight(camera, target, distance);
  renderer.shadowMap.needsUpdate = true;
}
function notify(view) {
  canvas.dataset.view = view;
  for (const link of links) link.setAttribute("aria-pressed", String(link.dataset.view === view));
}
function setView(name) {
  selected = name;
  stop();
  notify(name);
  const [eye, aim, fov, location] = views[name];
  const t = vec(...aim);
  const adjustment = Math.max(1, Math.min(2.18, 1.14 / camera.aspect));
  camera.position.set(...eye);
  if (name !== "grid") {
    camera.position.sub(t).multiplyScalar(adjustment).add(t);
    if (name === "overview") {
      const factor = Math.max(1, 1.18 / camera.aspect);
      camera.position
        .sub(t)
        .setLength(1835 * factor)
        .add(t);
    }
  }
  camera.fov = name === "grid" && camera.aspect < 1 ? 78 : fov;
  camera.near = name === "grid" ? 0.24 : name === "overview" ? 19 : 1.1;
  camera.updateProjectionMatrix();
  controls.target.copy(t);
  controls.maxDistance = name === "overview" ? 6800 : 3100;
  controls.enabled = true;
  controls.update();
  light(t, camera.position.distanceTo(t));
  previousShadow = -1;
  showPosition(location);
  placed = true;
  dirty = true;
}
function tour(distance) {
  notify("tour");
  controls.enabled = false;
  showPosition(distance);
  const view = route.frame(station);
  const angle = Math.min(1, Math.abs(view.forward.clone().cross(route.frame(station + 22).forward).y));
  camera.position.copy(route.point(station, 0, 1.63));
  const target = route.point(station + 20 - angle * 14, 0, 1.45);
  camera.fov = camera.aspect < 1 ? 86 : 68;
  camera.near = 0.21;
  camera.updateProjectionMatrix();
  camera.lookAt(target);
  if (previousShadow < 0 || Math.abs(station - previousShadow) > 115) {
    light(route.point(station + 67), 204);
    previousShadow = station;
  }
  dirty = true;
}
function playToggle() {
  if (playing) {
    stop();
    return;
  }
  playing = true;
  play.setAttribute("aria-pressed", "true");
  play.setAttribute("aria-label", "暂停巡游");
  play.title = "暂停巡游";
  find("play-title").textContent = "暂停巡游";
  prior = performance.now();
  tour(station);
}
function resize() {
  camera.aspect = innerWidth / innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65, 2240 / innerWidth, 2160 / innerHeight));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.updateProjectionMatrix();
  if (canvas.dataset.view === "tour") tour(station);
  else setView(selected);
  dirty = true;
}
function frame(now) {
  if (playing) {
    const seconds = Math.min(0.18, Math.max(0, (now - prior) / 1000));
    const direction = route.frame(station).forward;
    const turn = Math.max(
      ...[8, 20, 36].map((a) => Math.abs(direction.clone().cross(route.frame(station + a).forward).y)),
    );
    const speed = (66 - 49 * Math.sqrt(turn)) * Number(find("speed").value);
    tour(station + speed * seconds);
  }
  prior = now;
  if (dirty) {
    if (controls.enabled) {
      camera.near = Math.max(0.25, 0.012 * camera.position.distanceTo(controls.target));
      camera.far = Math.max(5600, camera.position.length() + 2350);
      camera.updateProjectionMatrix();
    }
    if (controls.enabled && camera.position.y < 1.8) {
      camera.position.y = 1.8;
      camera.lookAt(controls.target);
    }
    renderer.render(scene, camera);
    if (!canvas.dataset.ready) {
      route.stats.triangles = renderer.info.render.triangles;
      canvas.dataset.ready = JSON.stringify(route.stats);
      find("loading").hidden = true;
    }
    dirty = false;
  }
  requestAnimationFrame(frame);
}
controls.addEventListener("change", () => {
  dirty = true;
});
controls.addEventListener("end", () => {
  if (placed) {
    light(controls.target, camera.position.distanceTo(controls.target));
    dirty = true;
  }
});
links.forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
slider.addEventListener("input", () => {
  stop();
  tour(Number(slider.value));
});
play.addEventListener("click", playToggle);
find("reset").addEventListener("click", () => setView(selected));
find("info").addEventListener("click", () => {
  stop();
  find("facts").showModal();
});
find("close").addEventListener("click", () => find("facts").close());
function hide() {
  const clean = document.body.classList.toggle("clean");
  find("hide").setAttribute("aria-label", clean ? "显示控制栏" : "隐藏控制栏");
  find("hide").title = clean ? "显示控制栏 (H)" : "隐藏控制栏 (H)";
}
find("hide").addEventListener("click", hide);
window.addEventListener("keydown", (e) => {
  if (find("facts").open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === "KeyH") hide();
  if (e.code === "Escape") {
    if (document.body.classList.contains("clean")) hide();
    else setView(selected);
  }
  if (e.code === "Space" && !["BUTTON", "SELECT"].includes(e.target.tagName)) {
    e.preventDefault();
    playToggle();
  }
  const index = Number(e.key) - 1;
  if (links[index]) setView(links[index].dataset.view);
});
window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
let press;
canvas.addEventListener("pointerdown", (e) => {
  press = [e.clientX, e.clientY];
});
canvas.addEventListener("pointerup", (e) => {
  if (
    press &&
    document.body.classList.contains("clean") &&
    Math.round(Math.hypot(press[0] - e.clientX, press[1] - e.clientY)) < 5
  )
    hide();
  press = null;
});
canvas.addEventListener("pointercancel", () => {
  press = null;
});
resize();
requestAnimationFrame(frame);
