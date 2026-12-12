import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const out=path.join(root,".local/dota/validation/time-indicator");
const assets=path.join(root,".local/dota/assets");
const profile=path.join(out,"profile");
for (const folder of ["","home","cache","config","profile","tmp","s","images"]) await mkdir(path.join(out,folder),{recursive:true});
const env={...process.env,HOME:path.join(out,"home"),TMPDIR:path.join(out,"tmp"),XDG_CONFIG_HOME:path.join(out,"config"),XDG_CACHE_HOME:path.join(out,"cache"),AGENT_BROWSER_HOME:path.join(out,"home"),AGENT_BROWSER_SOCKET_DIR:"s",AGENT_BROWSER_SCREENSHOT_DIR:path.join(out,"images"),AGENT_BROWSER_NO_VERSION_CHECK:"1"};
const invoke=promisify(execFile);
const run=async (...args)=>(await invoke("agent-browser",args,{cwd:out,env,timeout:90000,maxBuffer:4*1024*1024})).stdout.trim();
const session=await run("session","id","--scope","worktree","--prefix","dota-time");
const browser=(...args)=>run("--session",session,"--profile",profile,...args);
const evaluate=async code=>JSON.parse(await browser("eval","-b",Buffer.from(code).toString("base64"),"--json")).data.result;
const require=createRequire(path.join(root,"web/package.json"));
const bundle=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/time_indicator_scene.mjs")],bundle:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]]]);
for (const [uri,file,type] of [["/","index.html","text/html"],["/style.css","style.css","text/css"]]) pages.set(uri,[await readFile(path.join(root,"games/dota/web",file)),type]);
for (const file of ["manifest.json","scene.json","combat.json"]) pages.set("/"+file,[await readFile(path.join(assets,file)),"application/json"]);
const files=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(v=>v.file));
const server=createServer(async (request,response)=>{
  let item=pages.get(request.url);
  if (!item && request.url.startsWith("/objects/") && files.has(request.url.slice(9))) item=[await readFile(path.join(assets,request.url.slice(9))),"application/octet-stream"];
  if (!item) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200,{"Content-Type":item[1],"Content-Length":item[0].length});
  response.end(item[0]);
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const result={passed:false,scope:"Original HUD, model, textures, match and solar clock on a local Chromium canvas. Controlled frame and time-of-day overrides. No native client or physical touch observations.",samples:{},layouts:[]};
const model="ui\\console\\nightelf\\nightelfui-timeindicator.mdx";
try {
  await browser("open","http://127.0.0.1:"+server.address().port+"/");
  await browser("set","viewport","1600","1200");
  await browser("wait","[data-time-indicator-ready],[data-time-indicator-error]","--timeout","30000");
  const error=await evaluate("document.querySelector('main').dataset.timeIndicatorError??null");
  assert.equal(error,null);
  result.assets=await evaluate("window.indicatorProbe.sources");
  assert.equal(result.assets[model],"bf033939baf8255b8a718398da8d2f4afea32df8cf0386a489206dc5cd4f9985");
  const sample=async (name,frame,expected,forced=false,activate=false)=>{
    const state=await evaluate("window.indicatorProbe.sample("+frame+","+activate+")");
    result.samples[name]=state;
    if (["dawn","noon","night","midnight","forced","restored"].includes(name)) await browser("screenshot",path.join(out,"images",name+".png"));
    assert.equal(state.time,expected);
    assert.equal(state.path,model);
    assert.equal(state.geosets,13);
    assert.equal(state.textures.length,6);
    assert(state.textures.every(name=>result.assets[name]));
    assert.equal(state.shared,true);
    assert.equal(state.unchanged,true);
    assert.deepEqual(state.unresolved,[]);
    assert.equal(state.sequence,forced?"Stand Alternate":"Stand");
    assert.deepEqual(state.interval,forced?[67500,127500]:[0,60000]);
    assert.equal(state.position,expected*60000/9600);
    assert.equal(state.solid,256);
    assert.equal(state.opaqueBlack,0,"additive glow obscures the world with opaque black pixels");
    return state;
  };
  await sample("dawn",0,2400);
  await evaluate("window.indicatorProbe.begin()");
  const noon=await sample("noon",2400,4800);
  assert.equal((await sample("repeat",2400,4800)).hud,noon.hud);
  await sample("beforeSunset",4799,7199);
  await sample("sunset",4800,7200);
  await sample("afterSunset",4801,7201);
  await sample("night",6000,8400);
  await sample("beforeMidnight",7199,9599);
  const midnight=await sample("midnight",7200,0);
  assert.notEqual(midnight.center,noon.center);
  await sample("afterMidnight",7201,1);
  const prior=await sample("prior",14390,7190);
  const forced=await sample("forced",14390,0,true,true);
  assert.notEqual(forced.hud,midnight.hud);
  const last=await sample("frozen",15389,0,true);
  assert.notEqual(last.elapsed,forced.elapsed);
  assert.equal(last.center,forced.center);
  assert.equal(last.hud,forced.hud);
  assert.equal(last.renderedFrames,forced.renderedFrames);
  assert.equal((await sample("restored",15390,7190)).hud,prior.hud);
  await sample("resumed",15391,7191);
  for (const [w,h] of [[1600,1200],[320,568],[1024,768]]) {
    await browser("set","viewport",String(w),String(h));
    const geometry=await evaluate("window.indicatorProbe.layout()");
    result.layouts.push(geometry);
    assert.deepEqual(geometry.viewport,[w,h]);
    assert.deepEqual(geometry.canvas,[1600,1200]);
    assert.equal(geometry.scale[0],geometry.scale[1]);
    assert(geometry.textRight<=674,"match time overlaps the original dial");
    await browser("screenshot",path.join(out,"images",w+"x"+h+".png"));
  }
  result.destroy=await evaluate("window.indicatorProbe.destroy()");
  assert.equal(result.destroy.released,13);
  result.passed=true;
} catch(error) {
  result.error=String(error.stack??error);
  process.exitCode=1;
} finally {
  try {
    await browser("close");
    await rm(profile,{recursive:true,force:true});
  } finally {
    server.close();
    await writeFile(path.join(out,"result.json"),JSON.stringify(result,null,2)+"\n");
    console.log(JSON.stringify({passed:result.passed,cases:Object.keys(result.samples).length,error:result.error}));
  }
}
