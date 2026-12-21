import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const folder = path.join(root, ".local/racing/cockpits");
const tmp = path.join(folder, "tmp", "vision-" + process.pid);
const out = path.join(folder, "evidence", "scenes");
const fleet = process.argv.slice(2);
if (!fleet.length) fleet.push("tesla", "mustang", "veyron", "evo10", "spyderrs", "octavia", "model3", "ae86");
await Promise.all([tmp, out].map((p) => mkdir(p, { recursive: true })));
process.env.TMPDIR = tmp;
const assetRoot = path.join(root, "games/racing/assets/public/racing/v3");
const script = await require("esbuild").build({
  stdin: {
    contents: `
import {ClassicRenderer} from "./classic-renderer.ts";
import {classicTrackFromRoute} from "./classic-road.ts";
import {classicVehicle} from "./classic-motion.ts";
import {vehiclePaint} from "./vehicle-paint.ts";
import {classicTerrainForRoute} from "./classic-terrain-loading.ts";
import {selectClassicAssets} from "./classic-assets.ts";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import * as T from "three";
import {createModernModel} from "./modern-model.ts";
import {isModernCar,isImportedCar,classicVehicleByID} from "./classic-catalog.ts";
import {classicInlineImagePlugin} from "./classic-images.ts";
import {recolorCarPixels} from "./classic-paint.ts";
let engine,canvas,course;
const get=async path=>(await fetch("/"+path)).arrayBuffer();
window.init=async (vehicles,period)=>{
 engine?.dispose();
 document.body.innerHTML="";
 canvas=document.createElement("canvas");
 canvas.style.cssText="display:block;width:100vw;height:100vh";
 document.body.append(canvas);
 const manifest=await (await fetch("/manifest.json")).json();
 const files=new Map();
 const entries=selectClassicAssets(manifest,"shanghai",period,vehicles);
 for(const row of entries)files.set(row.path,await get(row.path));
 const decode=path=>JSON.parse(new TextDecoder().decode(files.get(path)));
 const route=decode("tracks/shanghai.route.json");
 course=classicTrackFromRoute(route);
 course.terrain=classicTerrainForRoute(decode("tracks/shanghai.collision.json"),route,entries.find(x=>x.path.endsWith("collision.json")).sha256,course);
 engine=await ClassicRenderer.create(canvas,course,files,{timeOfDay:period,vehicles,paints:["seat","green","white","black","blue","yellow","orange","purple"]});
};
window.picture=({id,speed,turn,mode=3,gear=3,rear=false,seat=0})=>{
 const rpm=Math.round(classicVehicle(id).redlineRPM*speed/215);
 const pt=course.points[37];
 const car={seat,vehicle:id,angle:0,x:pt.x,y:pt.y,height:course.road[37].height,routeIndex:37,vx:speed/.36,vy:0,steer:turn,throttle:.4,speed:speed/.36,rpm,gear,brake:false,drift:false,pitch:0,roll:0,motion:{steering:turn,longAccel:0,lateralAccel:0}};
 engine.render({cars:[car],follow:seat,now:performance.now(),cameraMode:mode,rear,reduced:false});
 const stats={...canvas.dataset};
 const frame=canvas.toDataURL("image/jpeg",.94).split(",")[1];
 return {stats,frame};
};
window.traffic=(list,follow)=>{
 const pt=course.points[37];
 const cars=Array.from({length:8},(_,seat)=>{
  const distance=Math.floor(seat/2)*102;
  return {seat,vehicle:list[seat%list.length],angle:0,x:pt.x+distance,y:pt.y+(seat%2?18:-18),height:course.road[37].height,routeIndex:37,vx:0,vy:0,speed:0,steer:0,throttle:0,rpm:0,gear:1,brake:seat%2===1,drift:false,pitch:0,roll:0};
 });
 engine.render({cars,follow,now:performance.now(),cameraMode:0,rear:false,reduced:false});
 const levels=cars.map(({seat})=>{
  const view=engine.vehicles.get(seat);
  const level=view.exterior.getCurrentLevel();
  const target=view.exterior.levels[level].object;
  let wheels=0,painted=0;
  target.traverseVisible(n=>{
   if(n.name.endsWith("_whl"))wheels++;
   if(n.material?.userData.seatPaint && "#"+n.material.color.getHexString()===vehiclePaint(engine.config.paints[seat],seat))painted++;
  });
  return {level,wheels,painted,visible:target.visible};
 });
 return {levels,triangles:Number(canvas.dataset.triangles),frame:canvas.toDataURL("image/jpeg",.94).split(",")[1]};
};
window.thumbnail=async(id)=>{
 const loader=new GLTFLoader();
 if(!isImportedCar(id)&&!isModernCar(id))loader.register(parser=>classicInlineImagePlugin(parser,image=>new T.Texture(image)));
 const {scene}=isModernCar(id)?createModernModel(id,true):await loader.parseAsync(await get("cars/"+id+".glb"),"");
 const view=new T.WebGLRenderer({alpha:true,antialias:true});
 view.setSize(600,280);
 const world=new T.Scene();
 const model=scene.getObjectByName("exterior");
 world.add(model);
 const studio=document.createElement("canvas");studio.width=512;studio.height=256;
 const brush=studio.getContext("2d"),sky=brush.createLinearGradient(0,0,0,256);
 for(const [at,c] of [[0,"#7c94ab"],[.28,"#f2f7fd"],[.42,"#394454"],[.48,"#1a2a3b"],[.59,"#dae9ef"],[.8,"#3f5165"],[1,"#1f3044"]])sky.addColorStop(at,c);
 brush.fillStyle=sky;brush.fillRect(0,0,512,256);
 const env=new T.CanvasTexture(studio);env.mapping=T.EquirectangularReflectionMapping;env.colorSpace=T.SRGBColorSpace;
 world.environment=env;world.environmentIntensity=1.16;
 const light=new T.DirectionalLight(0xfff4df,2.2);light.position.set(1,4,6);
 const rim=new T.DirectionalLight(0xe1f2ff,2.8);rim.position.set(2,5,-3);
 world.add(new T.HemisphereLight(0xe4efff,0x99918b,1.5),light,rim);
 model.traverse(n=>{if(n.isMesh && n.material.userData.seatPaint)n.material.color.set(({model3:"#c3cedd",ae86:"#de2028",spyderrs:"#f8b91e",evo10:"#d51621",octavia:"#1761bc"})[id]??"#de2028")});
 const eye=new T.PerspectiveCamera(14,600/280,.1,80);
 const box=new T.Box3().setFromObject(model,true);const center=box.getCenter(new T.Vector3());
 const size=box.getSize(new T.Vector3());
 const radius=size.z*.495+size.y*.62;
 const draw=(dir)=>{eye.position.copy(center).addScaledVector(dir,radius*3.39);eye.lookAt(center);view.render(world,eye);return view.domElement.toDataURL("image/webp",.94).split(",")[1]};
 const image=draw(new T.Vector3(.75,.225,.63).normalize());
 const rear=draw(new T.Vector3(-.72,.28,-.69).normalize());
 const atlas=document.createElement("canvas");
 atlas.width=480;atlas.height=448;
 const ctx=atlas.getContext("2d");
 const textures=new Map();
 model.traverse(node=>{
  const mat=node.material;
  if(mat?.map&&mat.userData.carPaintMaskInAlpha)textures.set(mat,mat.map);
 });
 view.setSize(480,224);
 for(let pass=0;pass<2;pass++){
  const tint=pass===0?0:255;
  model.traverse(n=>{if(n.material?.userData.seatPaint)n.material.color.set(pass===0?"#000000":"#ffffff")});
  for(const [mat,source] of textures){
   const canvas=document.createElement("canvas");
   canvas.width=source.image.width;
   canvas.height=source.image.height;
   const brush=canvas.getContext("2d");
   brush.drawImage(source.image,0,0);
   const pixels=brush.getImageData(0,0,canvas.width,canvas.height);
   pixels.data.set(recolorCarPixels(pixels.data,[tint,tint,tint],classicVehicleByID(id).colors[0]));
   brush.putImageData(pixels,0,0);
   const texture=new T.CanvasTexture(canvas);
   texture.flipY=source.flipY;texture.colorSpace=T.SRGBColorSpace;
   mat.map=texture;mat.needsUpdate=true;
  }
  draw(new T.Vector3(.75,.225,.63).normalize());
  ctx.drawImage(view.domElement,0,pass*224);
 }
 const atlas64=atlas.toDataURL("image/webp",.9).split(",")[1];
 view.dispose();view.forceContextLoss();return {image,rear,atlas64};
};
`,
    resolveDir: path.join(root, "games/racing/web"),
    loader: "js",
  },
  bundle: true,
  write: false,
  nodePaths: [path.join(root, "web/node_modules")],
});
const ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), {
  executablePath: process.env.CHROMIUM,
  headless: true,
  env: { ...process.env, HOME: tmp, TMPDIR: tmp, XDG_CACHE_HOME: tmp },
  args: [
    "--use-angle=swiftshader",
    "--use-gl=angle",
    "--enable-unsafe-swiftshader",
    "--disable-crash-reporter",
    "--disable-background-networking",
  ],
  viewport: { width: 1440, height: 810 },
});
const page = ctx.pages()[0];
const report = { passed: false, errors: [], views: [] };
try {
  page.on("pageerror", (e) => report.errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") report.errors.push(e.text());
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, "http://127.0.0.1");
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><meta charset=utf-8><style>body{margin:0}</style>",
      });
    const file = path.resolve(assetRoot, url.pathname.slice(1));
    assert(file.startsWith(assetRoot + path.sep));
    return route.fulfill({ body: await readFile(file) });
  });
  await page.goto("http://127.0.0.1/");
  await page.addScriptTag({ content: script.outputFiles[0].text });
  if (process.env.COCKPIT_THUMBNAILS === "1") {
    for (const id of fleet) {
      assert.match(id, /^[a-z0-9]+$/);
      const result = await page.evaluate((id) => window.thumbnail(id), id);
      await writeFile(path.join(out, id + "-paint.webp"), Buffer.from(result.atlas64, "base64"));
      await writeFile(path.join(out, id + ".webp"), Buffer.from(result.image, "base64"));
      await writeFile(path.join(out, id + "-rear.webp"), Buffer.from(result.rear, "base64"));
    }
    assert.deepEqual(report.errors, []);
  } else {
    for (const period of process.env.COCKPIT_PERIOD ? [process.env.COCKPIT_PERIOD] : ["day", "night"]) {
      await page.setViewportSize({ width: 1440, height: 810 });
      await page.evaluate(([list, period]) => window.init(list, period), [fleet, period]);
      async function shot(params, label) {
        const { stats, frame } = await page.evaluate((input) => window.picture(input), params);
        const bytes = Buffer.from(frame, "base64");
        assert(bytes.length > 6000);
        assert.equal(stats.vehicle, params.id);
        const file = params.id + "-" + period + "-" + label + ".jpg";
        await writeFile(path.join(out, file), bytes);
        const row = {
          file,
          vehicle: params.id,
          mode: stats.cameraMode,
          controls: stats.cockpitDynamics,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
        report.views.push(row);
        return row;
      }
      const imports = fleet.filter((id) => ["evo10", "spyderrs", "octavia", "model3", "ae86"].includes(id));
      if (imports.length) {
        for (const follow of [0, 4]) {
          const { levels, triangles, frame } = await page.evaluate(
            ([list, seat]) => window.traffic(list, seat),
            [imports, follow],
          );
          assert(levels.every((x) => x.visible && x.wheels === 4 && x.painted > 0));
          assert.equal(levels[follow].level, 0);
          assert.equal(levels[follow + 2].level, 1);
          const file = "traffic-" + period + "-" + follow + ".jpg";
          await writeFile(path.join(out, file), Buffer.from(frame, "base64"));
          (report.traffic ??= []).push({ file, levels, triangles, follow });
        }
      }
      for (const id of fleet) {
        const input = { id, speed: 97, turn: 0, gear: id === "model3" || id === "tesla" ? 1 : 3 };
        const straight = await shot(input, "ahead");
        const steered = await shot({ ...input, speed: 54, turn: 0.43, gear: input.gear === 1 ? 1 : 2 }, "turn");
        assert.notEqual(straight.sha256, steered.sha256);
        assert(
          JSON.parse(steered.controls).some((part) => part.kind === "steering" && Math.abs(part.angle) > 0.1),
        );
        await shot({ ...input, speed: 0, mode: 0 }, "exterior");
        await shot({ ...input, rear: true }, "rear");
        await page.setViewportSize({ width: 390, height: 780 });
        await shot({ ...input, speed: 15, gear: -1 }, "portrait");
        await page.setViewportSize({ width: 1440, height: 810 });
      }
    }
    assert.deepEqual(report.errors, []);
    report.passed = true;
    const label = process.env.COCKPIT_PERIOD || process.argv.length > 2 ? "selected-views" : "views";
    await writeFile(path.join(out, label + ".json"), JSON.stringify(report, null, 2) + "\n");
  }
  console.log(JSON.stringify({ pictures: report.views.length, errors: report.errors }));
} finally {
  await ctx.close();
  await rm(tmp, { recursive: true, force: true });
}
