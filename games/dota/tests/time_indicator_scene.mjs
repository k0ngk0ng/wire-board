import mdxModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import {DotaHUD} from "../web/hud.mjs";
import {DotaAssets,resourceDigest,resourcePath} from "../web/assets.mjs";
import {DotaMatch} from "../shared/match.mjs";
import {solarTimeAt,setTimeOverride} from "../shared/solar-clock.mjs";

const root = document.querySelector("main");
const path = "ui\\console\\nightelf\\nightelfui-timeindicator.mdx";
const Model = mdxModule.default ?? mdxModule;
function fingerprint(bytes) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(16).padStart(8,"0");
}

async function setup() {
  const [manifest,scene,combat] = await Promise.all(["manifest","scene","combat"].map(async key => (await fetch("/"+key+".json")).json()));
  const assets = new DotaAssets(manifest);
  const sources = new Map();
  async function load(name) {
    name = resourcePath(name);
    if (sources.has(name)) return;
    const item = manifest.assets[name];
    if (!item) throw Error("Unlisted asset "+name);
    const bytes = await (await fetch("/objects/"+item.file)).arrayBuffer();
    if (await resourceDigest(bytes) !== item.sha256) throw Error("Unverified asset "+name);
    assets.install([name],bytes);
    sources.set(name,item.sha256);
    if (name.endsWith(".mdx")) {
      const model = new Model();
      model.load(bytes);
      for (const texture of model.textures) if (texture.path) await load(texture.path);
    }
  }
  for (const name of [path,"dota-pathing.bin","war3mapmap.blp",scene.selection.commandButtonCooldown,scene.selection.commandButtonAutocast,scene.selection.tipBorder,scene.selection.unitTip]) await load(name);
  for (let index=1;index<=4;index++) await load("ui\\console\\nightelf\\nightelfuitile0"+index+".blp");
  const hud = new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
  const match = new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),combat,"duel");
  const context = hud.context;
  const read = (x,y,w,h) => context.getImageData(x,y,w,h).data;
  const permanent = () => [fingerprint(read(0,0,660,150)),fingerprint(read(950,0,650,150)),fingerprint(read(0,900,1600,300))];
  const baseline = permanent();
  root.querySelector(".dota-loading").remove();
  root.style.transform = "scale(1)";
  function sample(frame,override=false) {
    match.frame = frame;
    if (override) setTimeOverride(match,{durationMs:50000,hour:0,source:1});
    hud.update(match,0,null,"",{intent:()=>null});
    const clock = hud.timeIndicator;
    const instance = clock?.instance;
    const sequence = instance?.source.model.sequences[instance.sequenceIndex];
    const crop = read(660,0,290,138);
    const center = read(792,36,16,16);
    const fringe = read(750,104,100,22);
    let opaqueBlack = 0;
    for (let i=0;i<fringe.length;i+=4) {
      if (fringe[i+3]>=240 && Math.max(fringe[i],fringe[i+1],fringe[i+2])<32) opaqueBlack++;
    }
    let solid = 0;
    for (let i=3;i<center.length;i+=4) if (center[i]===255) solid++;
    return {
      frame, time:solarTimeAt(match), elapsed:root.querySelector(".dota-match-time").textContent,
      hud:fingerprint(crop), center:fingerprint(center),solid,opaqueBlack,
      renderedFrames:clock?.renderer.info.render.frame,
      unchanged:JSON.stringify(baseline)===JSON.stringify(permanent()),
      path:instance?.source.path, sequence:sequence?.name, interval:sequence&&[...sequence.interval],
      position:instance?.elapsed, geosets:instance?.source.model.geosets.length,
      textures:instance?.source.model.textures.map(t=>resourcePath(t.path)),
      shared:clock?.renderer===hud.autocastOverlay.renderer&&clock?.renderer===hud.cooldownOverlay.renderer,
      unresolved:[...assets.unresolved]
    };
  }
  function layout() {
    const scale = Math.min(innerWidth/1600,innerHeight/1200);
    root.style.transform="scale("+scale+")";
    const rect = root.getBoundingClientRect();
    const text = root.querySelector(".dota-match-time").getBoundingClientRect();
    return {
      viewport:[innerWidth,innerHeight],canvas:[hud.canvas.width,hud.canvas.height],
      scale:[Math.round(rect.width/1600*100000),Math.round(rect.height/1200*100000)],
      textRight:Math.round((text.right-rect.left)/scale)
    };
  }
  function destroy() {
    const renderer = hud.autocastOverlay.renderer;
    const gl = renderer.getContext();
    const clock = hud.timeIndicator;
    let released=0;
    for (const item of clock?.instance.bindings??[]) item.mesh.material.addEventListener("dispose",()=>released++);
    hud.destroy();
    assets.destroy();
    return {released,lost:gl.isContextLost()};
  }
  window.indicatorProbe={sample,layout,destroy,sources:Object.fromEntries(sources),begin:()=>{match.phase="playing";}};
}

try {
  await setup();
  root.dataset.timeIndicatorReady="true";
} catch(error) {
  root.dataset.timeIndicatorError=String(error.stack??error);
}
