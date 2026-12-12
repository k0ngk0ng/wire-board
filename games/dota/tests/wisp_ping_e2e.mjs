import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root=new URL("../../../",import.meta.url),base=new URL(".local/dota/assets/",root);
const out=new URL(".local/dota/validation/wisp/ping/",root);
const require=createRequire(new URL("web/package.json",root));
const isolated=process.argv.includes("--isolated");
const report={passed:false,isolated,scope:"Real operation stream, match, original MDX and BLP material buffers. CPU canvas records draw calls only. No Chrome, GPU or native desktop observation.",events:[],samples:[]};
await mkdir(out,{recursive:true});
class Pixels {
  constructor(width,height) {
    this.width=width;
    this.height=height;
    this.data=new Uint8ClampedArray(width*height*4);
  }
}
class RecordingCanvas {
  constructor() {
    this.width=256;
    this.height=256;
    this.offsetWidth=180;
    this.draws=[];
  }
  getContext() {return this;}
  createImageData(w,h) {return new Pixels(w,h);}
  putImageData(pixels) {this.pixels=structuredClone(pixels);}
  getImageData() {return structuredClone(this.pixels);}
  save() {}
  restore() {}
  beginPath() {}
  rect() {}
  clip() {}
  fillRect() {}
  clearRect() {this.draws=[];}
  setTransform(...args) {this.transform=args;}
  drawImage(texture,x,y,w,h) {
    if(w===1&&h===1) {
      assert(this.transform.every(Number.isFinite));
      this.draws.push({transform:this.transform,pixels:texture.pixels.data,opacity:this.globalAlpha});
    } else if(texture.pixels) this.pixels=structuredClone(texture.pixels);
  }
}
globalThis.ImageData=Pixels;
globalThis.document={createElement:()=>new RecordingCanvas()};
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
try {
  const runtime=new URL("runtime.mjs",out);
  const bundle=await require("esbuild").build({
    stdin:{contents:'export {NativeModels} from "./games/dota/web/model.mjs";export {DotaAssets} from "./games/dota/web/assets.mjs";export {DotaMinimap} from "./games/dota/web/minimap.mjs";export {OperationStream} from "./games/dota/web/synchronization.mjs";export {DotaMatch} from "./games/dota/shared/match.mjs";export {heroes,worldPoint} from "./games/dota/shared/combat-rules.mjs";export {encodeOperation,decodeOperation} from "./games/dota/shared/movement.mjs";export * as THREE from "three";',resolveDir:fileURLToPath(root)},
    plugins:isolated?[{name:"wisp-overlay",setup(build){
      build.onLoad({filter:/hero-kits\/registry\.mjs$/},async args=>{
        const source=await readFile(args.path,"utf8");
        if(/\bwisp:\s*wispKit\b/.test(source))return;
        return {contents:'import {wispKit} from "./wisp.mjs";\n'+source.replace("export const heroKeys=","kits.wisp=wispKit;\nexport const heroKeys="),loader:"js"};
      });
    }}]:[],
    bundle:true,format:"esm",platform:"node",nodePaths:[fileURLToPath(new URL("web/node_modules",root))],write:false,
  });
  await writeFile(runtime,bundle.outputFiles[0].contents);
  const {DotaMatch,DotaAssets,DotaMinimap,NativeModels,OperationStream,heroes,encodeOperation,decodeOperation,worldPoint,THREE}=await import(runtime.href);
  const manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
  const data=JSON.parse(await readFile(new URL("combat.json",base)));
  if(isolated) {
    const kit=JSON.parse(await readFile(new URL("../data.json",out)));
    Object.assign(data.abilities,kit.abilities);
    data.heroes.wisp=kit.hero;
    data.heroKits.wisp={resources:kit.resources};
    Object.assign(data.explicitSounds,kit.explicitSounds);
  }
  const sprite=data.abilities.A01O.minimapIndicator;
  const assets=new DotaAssets(manifest);
  for(const path of [sprite.model,...sprite.textures,"dota-pathing.bin"]) {
    const record=manifest.assets[path],bytes=await readFile(new URL(record.file,base));
    assert.equal(digest(bytes),record.sha256);
    assets.bytes.set(path,new Uint8Array(bytes));
  }
  const models=new NativeModels(assets),canvas=new RecordingCanvas();
  const view=Object.assign(Object.create(DotaMinimap.prototype),{world:{models,frameWidth:1024},canvas,context:canvas,
    rayVertices:Array.from({length:4},()=>new THREE.Vector3()),footprint:()=>({clippedMapFixed:[]}),fog:()=>null,original:{width:256,height:256},fogCanvas:{}});
  const grid=assets.bytes.get("dota-pathing.bin");
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
  let lastSeen=0;
  const stream=Object.assign(Object.create(OperationStream.prototype),{
    state:match,actor:0,tickMs:50,history:new Map(),hashes:new Map(),operations:[],unconfirmed:[],anchor:{frame:0,time:0},
    onChange(state,authority) {
      assert.equal(authority,match);
      for(const event of authority.events) if(event.n>lastSeen) {
        if(["cameraPan","minimapPing","prophetTeleportStart"].includes(event.kind)) report.events.push(event);
        lastSeen=event.n;
      }
    },
  });
  const advance=count=>{for(let i=0;i<count;i++)stream.update(match.frame*50);};
  const send=(actor,type,fields={})=>{
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
    advance(1);
  };
  for(const [actor,key] of ["wisp","lina","naturesProphet"].entries())send(actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const hero of match.players){
    Object.assign(hero,worldPoint(-960+hero.actor*165,832),{level:16,points:3,order:{type:"hold"},idleAggro:false});
    match.updateVitals(hero);
    hero.hp=hero.maxHp=2000000;
    hero.mana=hero.maxMana=100000;
  }
  match.vision.explored[0].fill(1);
  match.vision.explored[1].fill(1);
  send(0,"learn",{arg:0});
  send(0,"learn",{arg:3});
  send(2,"learn",{arg:1});
  send(0,"cast",{arg:0,target:match.hero(1).id});
  advance(1);
  send(2,"groundCast",{arg:1,x:-3072,y:4096});
  send(0,"groundCast",{arg:3,x:4096,y:-1024});
  advance(1);
  const start=match.frame;
  const event=report.events.find(e=>e.kind==="minimapPing");
  assert(event&&event.frame===start&&event.durationMs===4000&&event.x===4096&&event.y===-1024);
  assert.deepEqual(event.color,[255,0,0]);
  const textures=()=>sprite.textures.map(name=>digest(assets.image(name).pixels.data));
  const before=textures();
  function sample(state,team,observer=false,showPings=true) {
    const checksum=state.checksum();
    view.draw(state,team,{observer,showPings,showViewport:false});
    assert.equal(checksum,state.checksum());
    const pings=view.inspect().pings;
    const layers=canvas.draws.map(row=>{
      const pixels=row.pixels;
      let red=0,other=0;
      for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]) {
        red+=pixels[i];
        other+=pixels[i+1]+pixels[i+2];
      }
      return {red,other,opacity:row.opacity,digest:digest(pixels)};
    });
    const sample={age:state.frame-start,team,observer,showPings,pings,layers};
    report.samples.push(sample);
    return sample;
  }
  const first=sample(match,0);
  assert.equal(first.pings.length,1,"Relocate must draw the global native ping on the caster's map");
  assert.deepEqual(first.pings[0].point,[192,144]);
  assert.equal(first.pings[0].sequence,"Stand");
  advance(8);
  const ally=sample(match,0),foe=sample(match,1),observer=sample(match,0,true);
  assert(ally.layers.some(row=>row.red>0&&row.opacity>0));
  assert(ally.layers.every(row=>row.other===0));
  assert.equal(foe.pings.length,2);
  assert(foe.layers.some(row=>row.other>0&&row.opacity>0));
  assert.deepEqual(observer.pings,ally.pings);
  assert.deepEqual(observer.layers,ally.layers);
  assert.equal(sample(match,0,false,false).pings.length,0);
  assert.deepEqual(before,textures());
  const restored=new DotaMatch(grid,data,"duel");
  restored.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(restored.events.length,0);
  assert.deepEqual(sample(restored,1),foe);
  const interrupted=new DotaMatch(grid,data,"duel");
  interrupted.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  interrupted.hero(0).stunUntil=interrupted.frame+10;
  interrupted.advance(1);
  assert(!interrupted.hero(0).skillState.wisp.relocate);
  assert.equal(sample(interrupted,0).pings.length,1);
  advance(71);
  assert.equal(sample(match,1).pings[0].sequence,"Stand");
  advance(1);
  assert.equal(sample(match,0).pings[0].sequence,"Death");
  advance(6);
  assert.equal(sample(match,0).pings[0].sequence,"Death");
  advance(1);
  assert.equal(sample(match,0).pings.length,0);
  advance(203);
  const pans=report.events.filter(value=>value.kind==="cameraPan");
  assert.deepEqual(pans.map(value=>[value.frame-start,value.audienceActor]),[[51,0],[51,1],[290,0],[290,1]]);
  assert(pans.every(item=>item.minimumDistance===0));
  assert.equal(new Set(pans.slice(0,2).map(item=>item.x+","+item.y)).size,1);
  assert.equal(new Set(pans.slice(2).map(item=>item.x+","+item.y)).size,1);
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"registered.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,samples:report.samples.length,events:report.events.length}));
