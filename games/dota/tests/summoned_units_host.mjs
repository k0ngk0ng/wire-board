import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {createHash}from "node:crypto";
import {deflateRawSync}from "node:zlib";
import path from "node:path";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),base=path.join(root,".local/dota/assets"),out=path.join(root,".local/dota/validation/summoned-units/browser");await mkdir(out,{recursive:true});
const source=await readFile(path.join(base,"combat.json")),data=JSON.parse(source),manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),objects=new Set(Object.values(manifest.assets).map(asset=>asset.file)),grid=new Uint8Array(await readFile(path.join(base,manifest.assets["dota-pathing.bin"].file))),match=new DotaMatch(grid,data,"duel");
for(const [actor,key]of [[0,"shadowShaman"],[1,"sniper"]]){match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1});match.advance();}
for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
const hero=match.hero(0),enemy=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,1,1,1],idleAggro:false,order:{type:"hold"}});Object.assign(enemy,worldPoint(-610,832),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:100000});match.updateVitals(hero);match.updateVitals(enemy);enemy.hp=enemy.maxHp=2000000;hero.mana=hero.maxMana;match.command({actor:0,type:"groundCast",arg:3,x:-810,y:712});while(![...match.units.values()].some(unit=>unit.kind==="summoned"))match.advance();match.clearOrder(hero);hero.idleAggro=false;
if(!match.nav.walkable(-1000,1000))throw Error("Courier fixture must use original walkable terrain");const courier=match.spawnSummoned(hero,data.summonedUnits.n00I,[-1000,1000],{durationMs:0,ability:"courier-fixture",controllable:true});match.vision.update(match,true);
const identity=ruleVersion+":"+manifest.assets["dota-pathing.bin"].sha256+":"+createHash("sha256").update(source).digest("hex"),operations=[],sockets=new Set();
const build=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/web/client.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]],["/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]],["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);for(const name of ["manifest.json","combat.json","scene.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);
const checkpoint=peer=>peer.send(Buffer.concat([Buffer.from([254]),deflateRawSync(JSON.stringify({tickMs:50,actor:0,token:"owned-unit-fixture",mode:"duel",identity,state:match.checkpoint()}))]));
const server=createServer(async(request,response)=>{try{const url=new URL(request.url,"http://127.0.0.1");if(url.pathname==="/fixture"){response.writeHead(200,{"Content-Type":"application/json"});response.end(JSON.stringify({state:match.checkpoint(),operations,courier:courier.id}));return;}if(url.pathname==="/kill-owner"&&request.method==="POST"){match.damage(enemy,hero,hero.hp,"pure");hero.respawn=100000;for(const peer of sockets)checkpoint(peer);response.writeHead(200);response.end("{}");return;}let item=pages.get(url.pathname);if(!item&&url.pathname.startsWith("/objects/")&&objects.has(url.pathname.slice(9)))item=[await readFile(path.join(base,url.pathname.slice(9))),"application/octet-stream"];if(!item){response.writeHead(404);response.end();return;}response.writeHead(200,{"Content-Type":item[1],"Content-Length":item[0].length});response.end(item[0]);}catch(error){response.writeHead(500);response.end(String(error));}});
const websocket=new(require("ws").WebSocketServer)({server,path:"/play",maxPayload:256});
websocket.on("connection",peer=>{sockets.add(peer);checkpoint(peer);peer.on("close",()=>sockets.delete(peer));peer.on("message",(bytes,binary)=>{try{if(!binary){checkpoint(peer);return;}const op=decodeOperation(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));op.frame=match.frame+2;if(op.actor!==0||!match.apply(op))throw Error("Invalid fixture operation");operations.push({...op,bytes:bytes.byteLength});for(const other of sockets)other.send(encodeOperation(op));}catch(error){peer.send(JSON.stringify({type:"rejected",reason:error.message,sequence:match.sequences[0]}));}});});
setInterval(()=>{if(!sockets.size)return;match.advance();for(const peer of sockets)if(peer.readyState===1)peer.send(encodeOperation({type:"clock",actor:255,frame:match.frame,sequence:parseInt(match.checksum(),16)}));void writeFile(path.join(out,"authority.json"),JSON.stringify({frame:match.frame,operations,units:[...match.units.values()].filter(unit=>unit.kind==="summoned")}));},50);
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
