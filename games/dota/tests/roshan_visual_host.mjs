import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {deflateRawSync} from "node:zlib";
import path from "node:path";
import {DotaMatch,ruleVersion} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {heroVisuals} from "../shared/hero-kits/registry.mjs";
import {fixed} from "../shared/navigation.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),assets=path.join(root,".local/dota/assets"),out=path.join(root,".local/dota/validation/roshan-visual");
const require=createRequire(path.join(root,"web/package.json"));
const sha=buffer=>createHash("sha256").update(buffer).digest("hex");
const file=name=>readFile(path.join(assets,name));
const [raw,manifestBytes]=await Promise.all(["combat.json","manifest.json"].map(file));
const manifest=JSON.parse(manifestBytes),data=JSON.parse(raw);
const grid=new Uint8Array(await file(manifest.assets["dota-pathing.bin"].file));
const identity=[ruleVersion,sha(grid),sha(raw)].join(":");
const original=data.roshan,combat=original.combat;
assert.equal(original.unit.id,"n00L");
assert.equal(combat.slam.id,"ACtc");
const [x,y]=original.spawn;
const models={body:original.unit.model,slam:combat.slam.effect.model,slow:combat.slam.buff.model,shield:combat.shield.effect.model,bash:combat.bash.buff.model};
const source={ruleVersion,combatSha256:sha(raw),manifestSha256:sha(manifestBytes),gridSha256:sha(grid),models,dependencies:{}};
const Model=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default;
async function verify(name){
 const entry=manifest.assets[name];
 assert(entry,"Unregistered resource "+name);
 const bytes=await file(entry.file);
 assert.equal(sha(bytes),entry.sha256);
 source.dependencies[name]={sha256:entry.sha256,source:entry.source,bytes:bytes.length};
 return bytes;
}
for(const [role,name] of Object.entries(models)){
 const body=await verify(name),mdx=new Model();
 mdx.load(body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength));
 const item=source.dependencies[name];
 item.sequences=Object.fromEntries(mdx.sequences.map(s=>[s.name.toLowerCase(),[...s.interval]]));
 item.textures=[];
 for(const texture of mdx.textures)if(texture.path){
  const path=texture.path.toLowerCase().replaceAll("/","\\");
  await verify(path);
  item.textures.push(path);
 }
 if(role==="body")assert.deepEqual(item.sequences["spell slam"],[17333,18367]);
 else assert(item.sequences.stand);
}
let match,actor,round=0,operations,prepared,companions;
const boss=()=>[...match.units.values()].find(unit=>unit.kind==="roshan"&&unit.hp>0);
const events=()=>match.events.filter(e=>["roshanSlam","spellBlock","bashImpact","impact","rejected"].includes(e.kind));
function input(type,fields={},seat=0){
 const bytes=encodeOperation({type,actor:seat,frame:match.frame+1,sequence:match.sequences[seat]+1,...fields});
 perform(bytes);
}
function perform(bytes){
 const operation=decodeOperation(bytes);
 assert(bytes.byteLength<=20&&operation.frame===match.frame+1&&match.apply(operation),"Unexpected operation "+JSON.stringify(operation));
 match.advance();
 assert(!events().some(e=>e.frame===match.frame&&e.kind==="rejected"),operation.type);
 operations.push({...operation,bytes:bytes.byteLength});
}
function reset(){
 match=new DotaMatch(grid,data,"duel");
 match.round=++round;actor=0;operations=[];prepared="";companions=[];
 input("pick",{arg:heroes.indexOf("sniper")},1);
}
function prepare(caseName){
 const owner=match.hero(0),unit=boss();
 assert(owner?.key==="sven"&&unit&&match.phase==="playing"&&!prepared);
 assert(!match.visibleTo(0,unit));
 const move=(target,dx,dy)=>{
  assert(match.forcePosition(target,(x+dx)*fixed,(y+dy)*fixed));
  match.clearOrder(target);
  target.idleAggro=false;
 };
 prepared=caseName;
 move(owner,caseName==="shield"?-480:-110,0);
 if(caseName==="bash")match.giveExperience(owner,5000);
 if(caseName==="slam"){
  for(const [id,dx,dy] of [["o00F",-180,100],["n00U",-210,-145]]){
   const target=match.spawnSummoned(owner,data.summonedUnits[id],[x+dx,y+dy]);
   move(target,dx,dy);
   companions.push(target.id);
  }
 }
 match.unitBodies.invalidate();match.vision.update(match,true);
 assert(match.visibleTo(0,unit));
 assert(!match.visibleTo(1,unit));
 if(caseName==="shield")assert(match.canCast(owner,0,unit));
}
function details(){
 const owner=match.hero(0),unit=boss(),hero=owner?.skillState?.roshanCombat;
 return {frame:match.frame,round,actor,checksum:match.checksum(),prepared,operations,events:events(),companions,
  hero:owner&&{id:owner.id,hp:owner.hp,stun:owner.stunBuff,stunUntil:owner.stunUntil,slow:hero?.slow},
  boss:unit&&{id:unit.id,hp:unit.hp,maxHp:unit.maxHp,stunUntil:unit.stunUntil,animation:unit.animationOverride,visible:match.visibleTo(actor,unit),shield:unit.skillState.buffs.includes(combat.shield.buff)},
  visuals:heroVisuals(match).filter(v=>v.key.startsWith("roshan:")).map(v=>({key:v.key,target:v.target,model:v.model,begin:v.begin,until:v.until}))};
}
function step(count,event){
 assert(Number.isSafeInteger(count)&&count>=1&&count<=30);
 for(let i=0;i<count;i++){
  match.advance();
  if(event&&events().some(e=>e.kind===event))break;
 }
}
const args=process.argv;
if(args.includes("--check")){
 await mkdir(out,{recursive:true});
 const cases=[];
 for(const key of ["slam","shield","bash"]){
  reset();input("pick",{arg:heroes.indexOf("sven")});
  if(key==="shield")input("learn",{arg:0});
  prepare(key);
  input(key==="shield"?"cast":"attack",{arg:0,target:boss().id});
  const kind={slam:"roshanSlam",shield:"spellBlock",bash:"bashImpact"}[key];
  for(let count=0;count<36&&!events().some(e=>e.kind===kind);count++)step(20,kind);
  cases.push(details());
  assert(events().some(e=>e.kind===kind),key+" did not trigger");
  assert(!match.visibleTo(1,boss()));
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
 }
 await writeFile(path.join(out,"host-check.json"),JSON.stringify({source,cases},null,2)+"\n");
 console.log(JSON.stringify(cases.map(c=>[c.prepared,c.frame,c.checksum,c.events.map(e=>e.kind)])));
}else{
 const bundle=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/roshan_visual_scene.mjs")],bundle:true,write:false,minify:true,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
 source.clientSha256=sha(bundle.outputFiles[0].contents);
 const pages=new Map([["/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]],["/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]],["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]],["/manifest.json",[manifestBytes,"application/json"]],["/combat.json",[raw,"application/json"]],["/scene.json",[await file("scene.json"),"application/json"]],["/scene.w3x",[await file("scene.w3x"),"application/octet-stream"]]]);
 const allowed=new Set(Object.values(manifest.assets).map(entry=>entry.file)),peers=new Set(),failures=[];
 const checkpoint=peer=>peer.send(Buffer.concat([Buffer.from([254]),deflateRawSync(JSON.stringify({identity,actor,mode:"duel",tickMs:50,token:"",state:match.checkpoint()}))]));
 const clock=peer=>peer.send(encodeOperation({type:"clock",actor:255,frame:match.frame,sequence:parseInt(match.checksum(),16)}));
 const fail=error=>{console.error(error);failures.push(String(error.stack??error));};
 reset();
 const server=createServer(async(request,response)=>{
  try{
   const url=new URL(request.url,"http://localhost"),name=url.pathname;
   if(name==="/control"&&request.method==="POST"){
    const action=url.searchParams.get("action"),value=url.searchParams.get("value");
    if(action==="reset")reset();
    else if(action==="prepare")prepare(value);
    else if(action==="view"){actor=Number(value);assert([0,1].includes(actor));}
    else if(action==="step")step(Number(value),url.searchParams.get("event"));
    else assert.equal(action,"state");
    if(action!=="state")for(const peer of peers)(action==="step"?clock:checkpoint)(peer);
    response.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"});
    response.end(JSON.stringify({...details(),failures}));return;
   }
   let row=pages.get(name);
   if(!row&&name.startsWith("/objects/")&&allowed.has(name.slice(9)))row=[await file(name.slice(9)),"application/octet-stream"];
   if(!row){response.writeHead(404);response.end();return;}
   response.writeHead(200,{"Content-Type":row[1],"Content-Length":row[0].length});response.end(row[0]);
  }catch(error){fail(error);response.writeHead(500);response.end(String(error.stack??error));}
 });
 const websocket=new(require("ws").WebSocketServer)({server,path:"/play",maxPayload:256});
 websocket.on("connection",peer=>{
  peers.add(peer);checkpoint(peer);
  peer.on("close",()=>peers.delete(peer));
  peer.on("message",(bytes,binary)=>{
   try{
    if(!binary){assert.equal(bytes.toString(),"checkpoint");checkpoint(peer);return;}
    const input=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    assert.equal(decodeOperation(input).actor,actor);perform(input);
    for(const other of peers){other.send(bytes);clock(other);}
   }catch(error){fail(error);peer.send(JSON.stringify({type:"rejected",reason:error.message,sequence:match.sequences[actor]}));}
  });
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 console.log(JSON.stringify({...source,origin:"http://127.0.0.1:"+server.address().port}));
}
