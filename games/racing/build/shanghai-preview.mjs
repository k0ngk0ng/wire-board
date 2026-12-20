import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const dir = path.join(root, ".local/racing/shanghai");
await Promise.all(["sources", "evidence", "tmp"].map((p) => mkdir(path.join(dir, p), { recursive: true })));
const text = (file) => readFile(file, "utf8");
const sources = path.join(dir, "sources");
const source = JSON.parse(await text(path.join(sources, "circuit.json")));
const grounds = JSON.parse(await text(path.join(sources, "grounds.json")));
const profile = JSON.parse(await text(path.join(sources, "profile.json")));
if (profile.length !== 218 || !profile.every(Number.isInteger)) throw Error("须提供 218 段高程记录");
const osm = {
  elements: source.elements.map(({ id, type, lat, lon, version, nodes }) => ({
    id,
    type,
    lat,
    lon,
    version,
    nodes,
  })),
};
const result = await require("esbuild").build({
  entryPoints: [fileURLToPath(new URL("shanghai-view.mjs", import.meta.url))],
  nodePaths: [path.join(root, "web/node_modules")],
  platform: "browser",
  bundle: true,
  format: "iife",
  target: "es2022",
  write: false,
  minify: true,
  legalComments: "none",
  define: {
    groundsData: JSON.stringify(grounds),
    mapData: JSON.stringify(osm),
    profileData: JSON.stringify(profile),
  },
});
const styles = await text(new URL("shanghai-preview.css", import.meta.url));
const license = await text(path.join(root, "web/node_modules/three/LICENSE"));
const icons = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7v.6"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2 6M4 5v6h6"/>',
  hide: '<path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  play: '<path class="go" d="M6 4L20 12L6 20Z" fill="currentColor"/><path class="pause" d="M8 5v14M16 5v14" stroke-width="4"/>',
};
const icon = (id) =>
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
  icons[id] +
  "</svg>";
const button = (id, title) =>
  '<button class="round" id="' +
  id +
  '" title="' +
  title +
  '" aria-label="' +
  title +
  '">' +
  icon(id) +
  "</button>";
const tabs = [
  ["straight", "主看台"],
  ["grid", "发车区"],
  ["snail", "一号弯"],
  ["esses", "连续弯"],
  ["bank", "十三弯"],
  ["hairpin", "发卡弯"],
  ["overview", "全景"],
];
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>上海国际赛车场 · Three.js 三维预览</title>
<style>${styles}</style></head>
<body>
<canvas id="scene" aria-label="上海国际赛车场三维模型，可拖动旋转或双指缩放"></canvas>
<div id="loading">正在绘制上海国际赛车场…</div>
<div id="shade"></div>
<header><div class="name">
<svg width="48" height="44" viewBox="0 0 52 44" fill="currentColor" aria-hidden="true"><path d="M24 3h9l-3 9h18l-3 7H28l-4 12h23l-3 8H1l3-8h11z"/></svg>
<div><h1>上海国际赛车场</h1><p>SHANGHAI INTERNATIONAL CIRCUIT</p></div></div>
<div class="summary">5.451 <span>km</span><i></i>16 <span>弯</span></div></header>
<div id="map"><svg viewBox="-12 -12 186 170" aria-label="赛道平面与当前里程" fill="none" stroke-linecap="round" stroke-linejoin="round"><path id="course" stroke="white" stroke-width="4"/><g id="locator"><circle r="6" fill="#ef2c38" stroke="white" stroke-width="2.5"/></g></svg></div>
<section class="tools">${button("reset", "复位视角")}${button("info", "尺寸与资料")}${button("hide", "隐藏控制栏 (H)")}</section>
<footer>
<nav aria-label="切换机位">${tabs.map(([id, title], i) => '<button data-view="' + id + '" title="' + title + " (" + (i + 1) + ')">' + title + "</button>").join("")}</nav>
<div class="timeline">
<button id="play" aria-label="巡游一圈" title="巡游一圈" aria-pressed="false">${icon("play")}<span id="play-title">巡游一圈</span></button>
<output id="readout" for="position">0.000 km</output><input aria-label="沿路线查看" id="position" type="range" min="0" max="5450" value="0" step="1">
<span class="total">5.451 km</span>
<select id="speed" aria-label="巡游速度"><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select>
</div>
</footer>
<dialog id="facts">${button("close", "关闭")}<h2>上海国际赛车场</h2><p>大奖赛布局　·　上海嘉定</p>
<dl><div><dt>三维中心线</dt><dd>5,451 m</dd></div><div><dt>主路宽度</dt><dd>13–15 m</dd></div><div><dt>弯道</dt><dd>左 7　右 9</dd></div><div><dt>相对高差</dt><dd>约 6.74 m</dd></div></dl>
<p>拖动旋转，滚轮缩放，右键或双指平移。数字键 1–7 切换机位，H 切换界面。拖动里程条可从任意位置巡游。</p>
<h3>尺寸依据</h3>
<p><a href="https://tilke.de/projects/shanghai-international-circuit/">Tilke</a> 公布了全长、弯数和路宽。依据 <a href="https://www.fia.com/system/files/decision-document/2025_chinese_grand_prix_-_event_notes_-_circuit_map_pit_lane_and_quarantine_zone.pdf">FIA 平面图</a> 区分发车线和计时线。两线间距按 <a href="https://www.formula1.com/en/racing/2025/china">F1 赛事数据</a> 推算为 190 m。</p>
<p>路形取自 <a href="https://www.openstreetmap.org/way/156328670">OpenStreetMap 赛道中心线</a>，经过平滑及等长校正。建筑按公开轮廓和照片建模。<a href="https://openf1.org/docs/#location">OpenF1</a> 定位估计起伏，按<a href="https://zh.wikipedia.org/wiki/上海国际赛车场">公开高差</a>缩放。局部宽度、横坡、缓冲区和建筑细节为近似值。巡游速度仅用于看模型。</p>
<details><summary>看台与维修区</summary><p><a href="https://www.openstreetmap.org/way/107371135">主看台</a>高约 35 m，<a href="https://www.openstreetmap.org/way/1371942059">翼形桥</a>横跨约 138 m，桥底净高约 24.5 m。<a href="https://www.openstreetmap.org/way/156328694">维修楼</a>长约 322 m。十四号弯两侧的<a href="https://www.openstreetmap.org/way/1372223261">H 看台</a>和<a href="https://www.openstreetmap.org/way/1372223262">K 看台</a>各有 13 片交错排列的莲叶顶棚。</p></details>
<p>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL 1.0</p>
<details><summary>Three.js · MIT</summary><pre>${license}</pre></details></dialog>
<script>window.addEventListener("error",()=>{const message=document.getElementById("loading");if(!message.hidden)message.textContent="三维预览未能加载，请使用支持 WebGL 2 的浏览器打开。"})</script>
<script>${result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
await writeFile(path.join(dir, "index.html"), html);
console.log(path.join(dir, "index.html"));
