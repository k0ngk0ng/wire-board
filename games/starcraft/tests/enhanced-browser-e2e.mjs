import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {ruleVersion,fixedScale,tileSize} from "../shared/catalog.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/enhanced/",session="sc-enhanced",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const directory of [out,local+"enhanced-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(directory,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"enhanced-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000,maxBuffer:4*1024*1024});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"enhanced-profile"],cwd:root,env,encoding:"utf8",timeout:45000,maxBuffer:4*1024*1024});}
function state(){return evaluate("window.starcraft.inspect()");}
let address="",socket,attached,serial=0;const pending=new Map();
function send(method,params,attach=true){const id=++serial;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error("Enhanced CDP timeout: "+method));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...attach?{sessionId:attached}:{}}));});}
async function connect(){socket=new WebSocket(JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl);await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});socket.addEventListener("message",event=>{const message=JSON.parse(event.data),wait=pending.get(message.id);if(wait){clearTimeout(wait.timer);pending.delete(message.id);if(message.error)wait.reject(Error(message.error.message));else wait.resolve(message.result);}});const targets=await send("Target.getTargets",{},false),page=targets.targetInfos.find(target=>target.type==="page"&&target.url.startsWith(address));assert(page);attached=(await send("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;}
async function activate(point,touch=false,right=false){if(touch){await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point[0],y:point[1],id:1}]});await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}else for(const type of ["mouseMoved","mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button:type==="mouseMoved"?"none":right?"right":"left",buttons:type==="mousePressed"?(right?2:1):0,clickCount:type==="mouseMoved"?0:1});}
async function reveal(unit,touch){const r=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([r.x+unit.x/(128*tileSize)*r.width,r.y+unit.y/(96*tileSize)*r.height],touch);}
async function select(id,touch){const unit=state().objects.find(unit=>unit.id===id);assert(unit);await reveal(unit,touch);for(const [dx,dy]of [[0,0],[0,-8],[0,-16],[-12,0],[12,0]]){const s=state(),u=s.objects.find(unit=>unit.id===id);await activate([u.screen[0]+dx*s.camera.zoom,u.screen[1]+dy*s.camera.zoom],touch);if(state().selected.includes(id))return;}assert.fail("Unable to select enhanced worker");}
async function source(file){return "data:image/png;base64,"+(await readFile(local+file)).toString("base64");}
async function samplePixels(p){
 const canvas=document.querySelector(".sc-canvas");
 async function image(src){const value=new Image();value.src=src;await value.decode();return value;}
 const refs=await Promise.all([p.nativeBody,p.nativeTeam,p.enhancedBody,p.enhancedTeam].map(image)),current=window.starcraft.inspect(),rect=canvas.getBoundingClientRect(),ratio=canvas.width/rect.width;
 p.unit=current.objects.find(unit=>unit.id===p.unit.id);p.frame=current.renderedSprites[p.unit.id];p.zoom=current.camera.zoom;
 const center=[(p.unit.x/256-current.camera.x)*p.zoom+current.battleWidth/2,(p.unit.y/256-current.camera.y)*p.zoom+current.battleHeight/2];
 function draw(body,mask,scale){
  const tint=document.createElement("canvas");tint.width=mask.width;tint.height=mask.height;const t=tint.getContext("2d",{willReadFrequently:true});t.drawImage(mask,0,0);const rgba=t.getImageData(0,0,tint.width,tint.height);
  for(let at=0;at<rgba.data.length;at+=4){
   if(!rgba.data[at+3])continue;const value=rgba.data[at],shade=Math.max(0,Math.min(7,Math.round((255-value)/24)));let color=p.ramp[shade];
   if(scale===2){if(value<87)color=p.ramp[7].map(channel=>Math.round(channel*value/87));else{const index=Math.min(6,Math.floor((255-value)/24)),weight=255-value-index*24;color=p.ramp[index].map((channel,part)=>Math.round((channel*(24-weight)+p.ramp[index+1][part]*weight)/24));}}
   rgba.data.set(color,at);
  }
  t.putImageData(rgba,0,0);
  const source=document.createElement("canvas");source.width=body.width;source.height=body.height;const texture=source.getContext("2d",{willReadFrequently:true});texture.drawImage(body,0,0);if(p.unit.actor>=0)texture.drawImage(tint,0,0);
  const c=document.createElement("canvas");c.width=canvas.width;c.height=canvas.height;const b=c.getContext("2d");b.setTransform(ratio,0,0,ratio,0,0);b.imageSmoothingEnabled=false;const [x,y]=p.entry.frames[p.frame],width=p.entry.width*p.zoom,height=p.entry.height*p.zoom;b.translate(center[0],center[1]);b.drawImage(body,x*scale,y*scale,p.entry.width*scale,p.entry.height*scale,-width/2,-height/2,width,height);if(p.unit.actor>=0)b.drawImage(tint,x*scale,y*scale,p.entry.width*scale,p.entry.height*scale,-width/2,-height/2,width,height);
  return {pixels:b.getImageData(0,0,c.width,c.height).data,texture:texture.getImageData(0,0,source.width,source.height).data,width:source.width,scale};
 }
 const classic=draw(refs[0],refs[1],1),enhanced=draw(refs[2],refs[3],2),expected=p.mode==="enhanced"?enhanced:classic,other=p.mode==="enhanced"?classic:enhanced,actual=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
 let different=0,matched=0,referenceMatched=0,ambiguous=0,unambiguous=0,unambiguousMatched=0,wrongArtMatched=0;const mismatches=[];
 function nearest(value,limit){const quantized=Math.round(value*4096),boundary=Math.round(value),choices=quantized===boundary*4096?[boundary-1,boundary]:[Math.floor(value)];return choices.filter(index=>index>=0&&index<limit);}
 for(let at=0;at<expected.pixels.length;at+=4){
  if(expected.pixels[at+3]!==255||expected.pixels[at]===other.pixels[at]&&expected.pixels[at+1]===other.pixels[at+1]&&expected.pixels[at+2]===other.pixels[at+2])continue;
  different++;const px=at/4%canvas.width,py=Math.floor(at/4/canvas.width),scale=expected.scale,localX=((px+.5)/ratio-center[0])/p.zoom+p.entry.width/2,localY=((py+.5)/ratio-center[1])/p.zoom+p.entry.height/2,xs=nearest(localX*scale,p.entry.width*scale),ys=nearest(localY*scale,p.entry.height*scale),origin=p.entry.frames[p.frame],colors=[];
  for(const y of ys)for(const x of xs){const index=((origin[1]*scale+y)*expected.width+origin[0]*scale+x)*4;if(expected.texture[index+3]===255)colors.push([expected.texture[index],expected.texture[index+1],expected.texture[index+2]]);}
  const sourceMatch=colors.some(color=>color.every((value,index)=>value===actual[at+index])),direct=[0,1,2].every(index=>expected.pixels[at+index]===actual[at+index]);
  if(sourceMatch)matched++;if(direct)referenceMatched++;if(xs.length>1||ys.length>1)ambiguous++;else{unambiguous++;if(direct)unambiguousMatched++;}
  if(colors.some(color=>color.every((value,index)=>value===other.pixels[at+index])))wrongArtMatched++;
  if(!sourceMatch&&mismatches.length<12)mismatches.push({x:px,y:py,actual:[...actual.slice(at,at+3)],expected:[...expected.pixels.slice(at,at+3)],sourceColors:colors});
 }
 return {different,matched,referenceMatched,ambiguous,unambiguous,unambiguousMatched,wrongArtMatched,sourceSubtexels:4096,mismatches,width:canvas.width,height:canvas.height};
}
async function pixels(id,mode,sprites,enhanced){
 const s=state(),unit=s.objects.find(unit=>unit.id===id),entry=sprites[unit.kind],hd=enhanced.sprites[unit.kind],payload={unit,entry,hd,mode,ramp:JSON.parse(await readFile(local+"maps/team-colors.json")).shades[Math.max(0,unit.actor)],nativeBody:await source("assets/"+entry.image),nativeTeam:await source("assets/"+entry.teamImage),enhancedBody:await source(hd.image),enhancedTeam:await source(hd.teamImage)},result=evaluate('('+samplePixels.toString()+')('+JSON.stringify(payload)+')');
 assert(result.different>40,unit.kind+" requires a visible material change");assert(result.matched*100>=result.different*95,JSON.stringify({kind:unit.kind,actor:unit.actor,id:unit.id,mode,...result}));if(result.unambiguous>40)assert(result.unambiguousMatched*100>=result.unambiguous*95,JSON.stringify(result));assert(result.wrongArtMatched*100<result.different*95,"Wrong artwork passed source-pixel verification");return result;
}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",data=>resolve(data.toString().trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Enhanced server exit "+code)));});const map=JSON.parse(await readFile(local+"assets/map.json")),sprites=JSON.parse(await readFile(local+"assets/sprites.json")),enhanced=JSON.parse(await readFile(local+"enhanced/manifest.json")),fixture=createFormationFixture(map,["scv"]),worker=fixture.units[0];for(const player of fixture.game.players)player.automated=false;worker.heading=0;const mineral=fixture.game.add("mineral",-1,worker.x+96*fixedScale,worker.y,{amount:1500}),base=fixture.game.add("command-center",0,worker.x+224*fixedScale,worker.y+128*fixedScale),blue=fixture.game.add("scv",1,worker.x+96*fixedScale,worker.y+192*fixedScale,{heading:0,order:{type:"hold"}});fixture.game.updateVisibility();const checkpoint=fixture.game.checkpoint(),checksums={};
 for(const mode of ["enhanced","classic"]){
  browser("open",address+"?test=1&art="+mode);browser("wait",'[data-sc-ready="true"]',"--timeout","45000");await connect();assert.equal(state().assets.enhanced.frames,mode==="enhanced"?61:0);evaluate('performance.setResourceTimingBufferSize(10000);performance.clearResourceTimings()');
  for(const [device,width,height,dpr]of [["desktop",1280,800,1],["phone",390,844,1],["narrow-phone",320,740,1],["phone-landscape",844,390,1],["pad",1024,768,1],["retina-desktop",1280,800,2],["retina-phone",390,844,2]].filter(entry=>!process.argv.includes("--retina")||entry[3]===2)){
   const touch=!device.includes("desktop");browser("set","viewport",String(width),String(height));await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});browser("wait","--fn","document.querySelector(\".sc-canvas\").width==="+width,"--timeout","3000");await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:dpr,mobile:false});browser("wait","--fn","document.querySelector(\".sc-canvas\").width==="+(width*dpr),"--timeout","3000");await send("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});evaluate('window.starcraft.restore('+JSON.stringify(checkpoint)+')');browser("wait","--fn","window.starcraft.inspect().targetFeedback===null","--timeout","3000");await select(worker.id,touch);const proof={};
   for(const unit of [worker,mineral,base,blue]){await reveal(unit,touch);proof[unit.kind+(unit.actor===1?"-blue":"")]=await pixels(unit.id,mode,sprites,enhanced);}
   await reveal(worker,touch);const target=state().objects.find(unit=>unit.id===mineral.id);await activate(target.screen,touch,!touch);assert.deepEqual(state().selected,[worker.id]);assert.equal(state().objects.find(unit=>unit.id===worker.id).order.type,"gather");const frames=new Set();let carried=false;for(let step=0;step<90&&!carried;step++){evaluate("window.starcraft.advance(3)");const s=state();frames.add(s.renderedSprites[worker.id]);carried=s.objects.some(unit=>unit.id===worker.id&&unit.cargo===8);}assert(carried);assert(frames.size>=3);assert(state().renderedCargo.some(cargo=>cargo.unit===worker.id));const current=state();if(mode==="enhanced")checksums[device]=current.checksum;else assert.equal(current.checksum,checksums[device]);assert.equal(current.errors.length,0);if(touch)assert(current.trustedTouches>0);browser("screenshot",out+mode+"-"+device+".png");report.cases.push({mode,device,width,height,dpr,fixture:true,proof,animatedFrames:[...frames],cargo:8,checksum:current.checksum});console.log(JSON.stringify(report.cases.at(-1)));
  }
  const downloads=evaluate('performance.getEntriesByType("resource").filter(entry=>entry.name.startsWith(location.origin+"/assets/")).length');assert.equal(downloads,0);socket.close();socket=null;report[mode+"NewDownloads"]=downloads;
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=state();}catch{}}
finally{for(const wait of pending.values())clearTimeout(wait.timer);socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"browser.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed)process.exitCode=1;
