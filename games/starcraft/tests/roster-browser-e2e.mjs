import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {BroodWarMatch} from "../shared/match.mjs";
import {researchCost} from "../shared/research.mjs";
import {createRosterFixture} from "./roster-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/roster/",session="sc-roster",report={passed:false,ruleVersion,cases:[],errors:[]};
const caseFilter=process.argv.find(argument=>argument.startsWith("--case="))?.slice(7);if(caseFilter)assert(/^(terran|protoss|zerg)-(desktop|phone|narrow-phone|phone-landscape|pad)$/.test(caseFilter));
for(const folder of [out,local+"roster-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"roster-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"roster-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
let address="",socket,cdpSession,messageId=0;const waiting=new Map();
function cdp(method,params,attached=true){const id=++messageId;return new Promise((resolve,reject)=>{waiting.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...attached?{sessionId:cdpSession}:{}}));});}
async function connect(){
 socket=new WebSocket(JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl);await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",event=>{const message=JSON.parse(event.data),pending=waiting.get(message.id);if(pending){waiting.delete(message.id);if(message.error)pending.reject(Error(message.error.message));else pending.resolve(message.result);}});
 const targets=await cdp("Target.getTargets",{},false),page=targets.targetInfos.find(target=>target.type==="page"&&target.url.startsWith(address));assert(page);cdpSession=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;
}
async function activate(point,touch){
 if(touch){await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point[0],y:point[1],id:1,radiusX:5,radiusY:5,force:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}
 else for(const type of ["mouseMoved","mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});
}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",data=>resolve(data.toString().trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Server exit "+code)));});
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");await connect();const map=JSON.parse(await readFile(local+"assets/map.json"));
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])for(const race of ["terran","protoss","zerg"]){
  if(caseFilter&&caseFilter!==race+"-"+device)continue;
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const {game,sources,parking,enemies}=createRosterFixture(map,race);evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');const produced=[];
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){
   const unit=inspect().objects.find(unit=>unit.id===id);assert(unit,"Missing selectable "+id);await reveal(unit);const current=inspect(),now=current.objects.find(unit=>unit.id===id),spec=catalog[unit.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0]];
   for(const [dx,dy]of offsets){await activate([now.screen[0]+dx*current.camera.zoom,now.screen[1]+dy*current.camera.zoom],touch);if(inspect().selected.includes(id))return inspect().objects.find(unit=>unit.id===id);}assert.fail("Cannot select "+unit.kind+" "+id);
  }
  async function command(name){const point=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');assert(point,"Missing command "+name);await activate(point,touch);}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function park(unit){await select(unit.id);await command("move");const copy=BroodWarMatch.restore(map,evaluate("window.starcraft.checkpoint()")),point=catalog[unit.kind].flying?{x:unit.x+4*tileSize,y:unit.y+3*tileSize}:copy.findFree(unit.x+3*tileSize,unit.y+3*tileSize);await field(point);advance(120);}
  async function train(producer,kind){
   const id=producer==="larva"?inspect().objects.find(unit=>unit.actor===0&&unit.kind==="larva").id:sources[producer];await select(id);const before=inspect();await command("train-"+kind);const after=inspect();assert.equal(after.minerals,before.minerals-catalog[kind].minerals);assert.equal(after.gas,before.gas-catalog[kind].gas);if(producer==="larva")assert.equal(after.renderedSprites?.[id],0,"Egg uses a hatch frame while morphing");advance(catalog[kind].time+24);const unit=inspect().objects.filter(unit=>unit.actor===0&&unit.kind===kind).at(-1);assert(unit,"No produced "+kind);produced.push(kind);await park(unit);return unit;
  }
  async function research(producer,kind){await select(sources[producer]);await command("research-"+kind);advance(researchCost(kind,0).time+24);assert.equal(inspect().players[0].upgrades[kind],1);}
  async function morph(unit,kind){await select(unit.id);await command("morph-"+kind);assert.equal(inspect().objects.find(object=>object.id===unit.id).kind,catalog[kind].morphContainer);advance(catalog[kind].time+24);const result=inspect().objects.find(object=>object.id===unit.id);assert.equal(result.kind,kind);produced.push(kind);return result;}
  let fighter;
  if(race==="terran"){
   await train("starport","battlecruiser");fighter=await train("starport","valkyrie");const ghost=await train("barracks","ghost");await research("covert-ops","personnel-cloaking");await select(ghost.id);const before=inspect().objects.find(unit=>unit.id===ghost.id).energy;await command("cloak");const cloaked=inspect().objects.find(unit=>unit.id===ghost.id);assert(cloaked.cloaked);assert.equal(cloaked.energy,before-25*fixedScale);assert(evaluate('document.querySelector(".sc-energy").textContent.length>0'));browser("screenshot",out+race+"-"+device+"-cloak.png");await command("cloak");assert.equal(inspect().objects.find(unit=>unit.id===ghost.id).cloaked,false);
  }else if(race==="protoss"){
   await train("gateway","dark-templar");fighter=await train("stargate","corsair");const observer=await train("robotics-facility","observer");await select(observer.id);assert(!evaluate('Boolean(document.querySelector("[data-sc-command=attack]"))'),"Observer exposed a fake attack command");await select(fighter.id);
   assert(evaluate('document.querySelector(".sc-energy").textContent.length>0'));assert(evaluate('(()=>{const wire=document.querySelector(".sc-wireframe").getBoundingClientRect(),health=document.querySelector(".sc-unit-health").getBoundingClientRect();return Math.round(wire.bottom)<=Math.round(health.top)})()'),"Energy and shields overlap the wireframe");
  }else{
   await research("hydralisk-den","lurker-aspect");const hydra=await train("larva","hydralisk");fighter=await morph(hydra,"lurker");await train("larva","ultralisk");const muta=await train("larva","mutalisk");await select(muta.id);const before=inspect();await command("morph-guardian");const cocoon=inspect();assert.equal(cocoon.objects.find(unit=>unit.id===muta.id).kind,"cocoon");assert.equal(cocoon.renderedSprites?.[muta.id],0,"Cocoon uses a hatch frame while morphing");browser("screenshot",out+race+"-"+device+"-cocoon.png");if(touch)await command("cancel");else browser("press","Escape");assert.equal(inspect().objects.find(unit=>unit.id===muta.id).kind,"mutalisk");assert.equal(inspect().minerals,before.minerals);assert.equal(inspect().gas,before.gas);await morph(muta,"guardian");await morph(await train("larva","mutalisk"),"devourer");
  }
  await select(fighter.id);await command("move");await field(parking);
  for(let step=0;step<90;step++){const unit=inspect().objects.find(unit=>unit.id===fighter.id);if(unit.order?.type==="stop")break;advance(20);}
  const arrived=inspect().objects.find(unit=>unit.id===fighter.id);assert((arrived.x-parking.x)**2+(arrived.y-parking.y)**2<=(2*tileSize)**2,"Advanced unit did not reach the battle field");
  if(race==="zerg"){await command("burrow");const state=inspect();advance(state.objects.find(unit=>unit.id===fighter.id).stance.until-state.frame);const burrowed=inspect();assert(burrowed.objects.find(unit=>unit.id===fighter.id).burrowed);assert(burrowed.renderedSprites[fighter.id]>=catalog.lurker.burrow.frame&&burrowed.renderedSprites[fighter.id]<catalog.lurker.burrow.frame+17);browser("screenshot",out+race+"-"+device+"-burrow.png");}
  await command("attack");await reveal(enemies[0]);const state=inspect(),target=state.objects.find(unit=>unit.id===enemies[0].id);assert(target,"Enemy left the visible test field");await activate(target.screen,touch);advance(1500);const fought=inspect();assert(enemies.every(enemy=>fought.events.some(event=>event.type==="hit"&&event.source===fighter.id&&event.target===enemy.id)),"Advanced attack failed to reach both targets");
  if(race==="zerg"){await command("burrow");advance(60);assert(!inspect().objects.find(unit=>unit.id===fighter.id).burrowed);}
  assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));assert.deepEqual(inspect().errors,[]);if(touch)assert(inspect().trustedTouches>0);browser("screenshot",out+race+"-"+device+".png");const row={device,race,width,height,fixture:true,produced,ability:race==="terran"?"cloak":race==="zerg"?"burrow":"permanent-cloak-and-detection",combatTargets:2,trustedTouches:inspect().trustedTouches};report.cases.push(row);console.log(JSON.stringify(row));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+(caseFilter?caseFilter+".json":"result.json"),JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
