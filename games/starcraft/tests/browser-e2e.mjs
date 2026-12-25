import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion} from "../shared/catalog.mjs";
import {researchCost} from "../shared/research.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const local=root+".local/starcraft/",out=local+"validation/";
await mkdir(out,{recursive:true});
for(const folder of ["tmp","config","cache","profile","s"])await mkdir(local+folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
const named=spawnSync("agent-browser",["session","id","--scope","worktree","--prefix","sc-core"],{cwd:root,env,encoding:"utf8"});assert.equal(named.status,0);const session=named.stdout.trim(),report={passed:false,ruleVersion,devices:[],errors:[]};
const selectedTechnology=process.argv.find(arg=>arg.startsWith("--technology-case="))?.slice(18);
if(selectedTechnology)assert(/^(terran|protoss|zerg)-(desktop|phone|phone-landscape|pad)$/.test(selectedTechnology));
let socket,cdpSession,messageId=0;
const waiting=new Map();
function browser(...args){
 const run=spawnSync("agent-browser",["--session",session,"--profile",local+"profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});
 if(run.status)throw Error(JSON.stringify(args)+": "+(run.stderr||run.stdout));
 return run.stdout;
}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
function clickAt(point,button="left"){
 assert(point.every(Number.isFinite),"Invalid screen coordinates "+JSON.stringify(point));
 assert(point.every(value=>value>=0),"Offscreen pointer "+JSON.stringify(point));
 browser("mouse","move",String(Math.ceil(point[0])),String(Math.ceil(point[1])));
 browser("mouse","down",button);browser("mouse","up",button);
}
async function connectInput(){
 const url=JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl;
 socket=new WebSocket(url);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",event=>{
  const message=JSON.parse(event.data),pending=waiting.get(message.id);
  if(pending){waiting.delete(message.id);if(message.error)pending.reject(Error(message.error.message));else pending.resolve(message.result);}
 });
 const targets=await cdp("Target.getTargets",{},false),page=targets.targetInfos.find(t=>t.type==="page"&&t.url.startsWith(address));
 assert(page);
 cdpSession=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;
}
function cdp(method,params,attached=true){
 const id=++messageId;
 return new Promise((resolve,reject)=>{waiting.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...attached?{sessionId:cdpSession}:{}}));});
}
async function touch(points,type){await cdp("Input.dispatchTouchEvent",{type,touchPoints:points.map(([x,y,id])=>({x,y,id,radiusX:5,radiusY:5,force:1}))});}
async function tap(point){await touch([[point[0],point[1],1]],"touchStart");await touch([],"touchEnd");}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
let address="";
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",b=>resolve(b.toString().trim()));server.once("error",reject);server.once("exit",n=>reject(Error("Server exit "+n)));});
 assert(address.startsWith("http://127.0.0.1:"));
 browser("open",address+"?test=1");
 browser("wait",'[data-sc-ready="true"]',"--timeout","30000");
 await connectInput();
 const original=evaluate("window.starcraft.inspect()");
 assert(original.assets.spriteFrames>100&&original.assets.terrainTiles>1000);
 assert.equal(original.phase,"playing");
 for(const [name,width,height]of [["desktop",1280,800],["phone",390,844],["phone-landscape",844,390],["pad",1024,768]]){
  if(selectedTechnology)continue;
  browser("set","viewport",String(width),String(height));
  await cdp("Emulation.setTouchEmulationEnabled",{enabled:name!=="desktop",maxTouchPoints:5});
  browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");evaluate("window.starcraft.reset();window.starcraft.center()");
  const snapshot=evaluate("window.starcraft.inspect()");
  const worker=snapshot.objects.find(o=>o.kind==="scv"&&o.actor===0);
  console.log(JSON.stringify({name,worker:worker.screen,width:snapshot.battleWidth,height:snapshot.battleHeight}));
  if(name==="desktop")clickAt(worker.screen);else await tap(worker.screen);
  assert.equal(evaluate("window.starcraft.inspect().selected[0]"),worker.id);
  const mineral=snapshot.objects.find(o=>o.kind==="mineral"&&o.screen[0]>0&&o.screen[1]>0&&o.screen[0]<innerLimit(snapshot)&&o.screen[1]<snapshot.battleHeight);
  assert(mineral);
  if(name==="desktop")clickAt(mineral.screen,"right");else await tap(mineral.screen);
  for(const worker of snapshot.objects.filter(o=>o.kind==="scv"&&o.actor===0).slice(1)){
   if(name==="desktop"){clickAt(worker.screen);clickAt(mineral.screen,"right");}
   else{await tap(worker.screen);await tap(mineral.screen);}
  }
  evaluate("window.starcraft.advance(1800)");
  assert(evaluate("window.starcraft.inspect().minerals")>50);
  browser("click",'[data-sc-command="basic-build"]');browser("click",'[data-sc-command="build-supply-depot"]');
  const preview=evaluate("window.starcraft.inspect()");
  assert.equal(preview.mode,"build:supply-depot");
  browser("press","Escape");
  assert.equal(evaluate("window.starcraft.inspect().mode"),"select");
  if(name==="phone-landscape")for(let count=0;count<2;count++)await tap(evaluate('(()=>{const r=document.querySelector("[data-sc-action=zoom-out]").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'));
  browser("click",'[data-sc-command="basic-build"]');browser("click",'[data-sc-command="build-supply-depot"]');
  const candidate=evaluate("window.starcraft.inspect().placement");assert(candidate);
  const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()'),mapPoint=[mini.x+candidate.x/(128*8192)*mini.width,mini.y+candidate.y/(96*8192)*mini.height];
  if(name==="desktop")clickAt(mapPoint);else await tap(mapPoint);
  const placed=evaluate("window.starcraft.inspect()"),site=placed.placement;
  assert(site&&site.screen[0]>=placed.canvasLeft&&site.screen[0]<placed.canvasLeft+placed.battleWidth&&site.screen[1]>=placed.canvasTop&&site.screen[1]<placed.canvasTop+placed.battleHeight);
  if(name==="desktop")clickAt(site.screen);else await tap(site.screen);
  assert.equal(evaluate("window.starcraft.inspect().counts['supply-depot']"),1);
  evaluate("window.starcraft.advance(1800)");
  assert.equal(evaluate("window.starcraft.inspect().supply.capacity"),18);
  const centerState=evaluate("window.starcraft.inspect()"),centerBase=centerState.objects.find(unit=>unit.kind==="command-center"&&unit.actor===0),centerMap=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()'),centerPoint=[centerMap.x+centerBase.x/(centerState.map.width*8192)*centerMap.width,centerMap.y+centerBase.y/(centerState.map.height*8192)*centerMap.height];if(name==="desktop")clickAt(centerPoint);else await tap(centerPoint);
  const base=evaluate("window.starcraft.inspect().objects.find(o=>o.kind==='command-center'&&o.actor===0)");
  if(name==="desktop")clickAt(base.screen);else await tap(base.screen);
  browser("click",'[data-sc-command="train-scv"]');
  evaluate("window.starcraft.advance(360)");
  assert.equal(evaluate("window.starcraft.inspect().counts.scv"),5);
  assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));
  const current=evaluate("window.starcraft.inspect()");
  assert(current.events.some(e=>e.type==="harvest"));
  if(name!=="desktop"){
   assert(current.trustedTouches>=4);
   const x=width/2,y=current.canvasTop+current.battleHeight/2,zoom=current.camera.zoom;
   await touch([[x-35,y,1],[x+35,y,2]],"touchStart");
   await touch([[x-60,y,1],[x+60,y,2]],"touchMove");
   await touch([],"touchEnd");
   assert(evaluate("window.starcraft.inspect().camera.zoom")>zoom);
   evaluate("window.starcraft.center()");
   const before=evaluate("window.starcraft.inspect()");
   await touch([[x,y,1]],"touchStart");
   await touch([[x,y-45,1]],"touchMove");
   await touch([],"touchEnd");
   assert.notEqual(evaluate("window.starcraft.inspect().camera.y"),before.camera.y);
   assert.equal(evaluate("window.starcraft.inspect().events.length"),before.events.length);
   evaluate("window.starcraft.center()");
  }
  browser("screenshot",out+name+".png");
  report.devices.push({name,width,height,frame:current.frame,minerals:current.minerals,selection:current.selected,events:current.events.length,trustedTouches:current.trustedTouches,touchGestures:name!=="desktop"});
 }
 if(process.argv.includes("--races")){
  browser("set","viewport","1280","800");
  await cdp("Emulation.setTouchEmulationEnabled",{enabled:false,maxTouchPoints:5});
  for(const [race,workerKind,baseKind,supplyKind,productionKind,soldierKind]of [["protoss","probe","nexus","pylon","gateway","zealot"],["zerg","drone","hatchery","overlord","spawning-pool","zergling"]]){
   browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");evaluate('window.starcraft.reset({races:["'+race+'","terran"],automated:[false,false]})');
   const start=evaluate("window.starcraft.inspect()");
   assert.equal(start.players[0].race,race);
   const workers=start.objects.filter(o=>o.kind===workerKind&&o.actor===0),mineral=start.objects.find(o=>o.kind==="mineral"&&o.screen[0]>0&&o.screen[1]>start.canvasTop);
   assert.equal(workers.length,4);
   for(const unit of workers){clickAt(unit.screen);clickAt(mineral.screen,"right");}
   evaluate("window.starcraft.advance(2400)");
   const worker=evaluate('window.starcraft.inspect().objects.find(o=>o.kind==="'+workerKind+'"&&o.actor===0)');
   clickAt(worker.screen);
   if(race==="protoss"){
    browser("click",'[data-sc-command="basic-build"]');browser("click",'[data-sc-command="build-pylon"]');
    clickAt(evaluate("window.starcraft.inspect().placement.screen"));
    evaluate("window.starcraft.advance(1200)");
    assert.equal(evaluate("window.starcraft.inspect().counts.pylon"),1);
    clickAt(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+worker.id+').screen'));
   }
   browser("click",'[data-sc-command="basic-build"]');browser("click",'[data-sc-command="build-'+productionKind+'"]');
   clickAt(evaluate("window.starcraft.inspect().placement.screen"));
   evaluate("window.starcraft.advance(2000)");
   const producer=evaluate(race==="zerg"?'window.starcraft.inspect().objects.find(o=>o.kind==="larva"&&o.actor===0)':'window.starcraft.inspect().objects.find(o=>o.kind==="gateway"&&o.actor===0)');
   clickAt(producer.screen);
   browser("click",'[data-sc-command="train-'+soldierKind+'"]');
   evaluate("window.starcraft.advance(700)");
   assert.equal(evaluate('window.starcraft.inspect().counts["'+soldierKind+'"]'),race==="zerg"?2:1);
   if(race==="zerg"){
    const hatch=evaluate('window.starcraft.inspect().objects.find(o=>o.kind==="hatchery"&&o.actor===0)');
    clickAt(hatch.screen);browser("click",'[data-sc-command="select-larvae"]');
    assert.equal(evaluate("window.starcraft.inspect().selected.length"),3);
    browser("click",'[data-sc-command="train-overlord"]');evaluate("window.starcraft.advance(650)");
    assert.equal(evaluate("window.starcraft.inspect().counts.overlord"),4);
   }
   assert.deepEqual(evaluate("window.starcraft.inspect().errors"),[]);
   browser("screenshot",out+race+".png");
   report.devices.push({name:race,race,width:1280,height:800,frame:evaluate("window.starcraft.inspect().frame"),troops:race==="zerg"?2:1});
  }
 }
 if(process.argv.includes("--technology")||selectedTechnology){
  for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["phone-landscape",844,390],["pad",1024,768]])for(const race of ["terran","protoss","zerg"]){
   if(selectedTechnology&&selectedTechnology!==race+"-"+device)continue;
   const touchDevice=device!=="desktop",workerKind={terran:"scv",protoss:"probe",zerg:"drone"}[race];
   browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touchDevice,maxTouchPoints:5});
   browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");evaluate('window.starcraft.reset({races:["'+race+'","terran"],automated:[false,false]})');
   async function activate(point,secondary=false){
    assert(point.every(Number.isFinite));
    if(touchDevice)await tap(point);
    else{
     const button=secondary?"right":"left";
     await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:point[0],y:point[1]});
     await cdp("Input.dispatchMouseEvent",{type:"mousePressed",x:point[0],y:point[1],button,buttons:secondary?2:1,clickCount:1});
     await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",x:point[0],y:point[1],button,buttons:0,clickCount:1});
    }
   }
   async function command(name){
    const selector='[data-sc-command="'+name+'"]',box=evaluate('(()=>{const b=document.querySelector('+JSON.stringify(selector)+');if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');
    assert(box,"Missing command "+name);await activate(box);
   }
   async function reveal(object){
    const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');
    await activate([mini.x+object.x/(128*8192)*mini.width,mini.y+object.y/(96*8192)*mini.height]);
   }
   async function select(kind){
    const unit=evaluate('window.starcraft.inspect().objects.find(o=>o.actor===0&&o.kind==='+JSON.stringify(kind)+')');assert(unit,"Missing selectable "+kind);
    await reveal(unit);const current=evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+unit.id+')'),zoom=evaluate("window.starcraft.inspect().camera.zoom"),spec=catalog[kind],offsets=spec.building?[[0,0],[-(spec.w*16-8)*zoom,0],[(spec.w*16-8)*zoom,0],[0,-(spec.h*16-8)*zoom],[0,(spec.h*16-8)*zoom]]:[[0,0]];
    for(const [x,y]of offsets){
     await activate([current.screen[0]+x,current.screen[1]+y]);
     const selected=evaluate('(()=>{const s=window.starcraft.inspect();return s.objects.find(o=>s.selected.includes(o.id)&&o.actor===0&&o.kind==='+JSON.stringify(kind)+')})()');if(selected)return selected;
    }
    assert.fail("Could not select "+kind);
   }
   async function gatherIdle(){
    const workers=evaluate('window.starcraft.inspect().objects.filter(o=>o.actor===0&&o.kind==='+JSON.stringify(workerKind)+'&&(!o.order||o.order.type==="stop"))');
    for(const worker of workers){
     await reveal(worker);await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+worker.id+').screen'));
     const mineral=evaluate('window.starcraft.inspect().objects.filter(o=>o.kind==="mineral").sort((a,b)=>(a.x-'+worker.x+')**2+(a.y-'+worker.y+')**2-(b.x-'+worker.x+')**2-(b.y-'+worker.y+')**2)[0]');assert(mineral);
     await reveal(mineral);await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+mineral.id+').screen'),true);
    }
   }
   async function fund(kind){
    const price=typeof kind==="string"?catalog[kind]:kind;assert(price);
    for(let i=0;i<20;i++){
     const state=evaluate("window.starcraft.inspect()");if(state.minerals>=price.minerals&&state.gas>=price.gas)return;
     await gatherIdle();evaluate("window.starcraft.advance(1000)");
    }
    assert.fail("Cannot fund "+kind);
   }
   async function build(kind){
    await fund(kind);await select(workerKind);await command(catalog[kind].advanced?"advanced-build":"basic-build");await command("build-"+kind);
    const site=evaluate("window.starcraft.inspect().placement");assert(site,"Missing placement "+kind);await reveal(site);
    const destination=evaluate("window.starcraft.inspect().placement.screen");await activate(destination);
    evaluate("window.starcraft.advance("+(catalog[kind].time+1600)+")");
    const building=evaluate('window.starcraft.inspect().objects.find(o=>o.actor===0&&o.kind==='+JSON.stringify(kind)+')');assert(building&&building.remaining===0,"Incomplete "+kind);await gatherIdle();return building;
   }
   async function train(producer,kind){
    await fund(kind);await select(producer);if(producer==="hatchery"||producer==="lair")await command("select-larvae");
    await command("train-"+kind);evaluate("window.starcraft.advance("+(catalog[kind].time+24)+")");
    assert(evaluate('window.starcraft.inspect().counts['+JSON.stringify(kind)+']')>0,"No trained "+kind);
   }
   async function research(producer,kind){
    const price=researchCost(kind,0);await fund(price);await select(producer);await command("research-"+kind);
    assert(evaluate('window.starcraft.inspect().objects.some(o=>o.actor===0&&o.research?.kind==='+JSON.stringify(kind)+')'));
    evaluate("window.starcraft.advance("+(price.time+1)+")");assert.equal(evaluate('window.starcraft.inspect().players[0].upgrades['+JSON.stringify(kind)+']'),1);
   }
   await gatherIdle();evaluate("window.starcraft.advance(2400)");
   if(race==="zerg"){await train("hatchery","drone");await gatherIdle();}
   if(race==="terran"){await build("supply-depot");await build("barracks");}
   if(race==="protoss"){await build("pylon");await build("gateway");}
   if(race==="zerg")await build("spawning-pool");
   const gasKind={terran:"refinery",protoss:"assimilator",zerg:"extractor"}[race],gasBuilding=await build(gasKind),miner=evaluate('window.starcraft.inspect().objects.filter(o=>o.actor===0&&o.kind==='+JSON.stringify(workerKind)+').at(-1)');
   await reveal(miner);await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+miner.id+').screen'));
   await reveal(gasBuilding);await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+gasBuilding.id+').screen'),true);
   const gasOrder=evaluate('window.starcraft.inspect().objects.find(o=>o.actor===0&&o.order?.type==="gather"&&o.order.target==='+gasBuilding.id+')');
   assert(gasOrder,"Pointer did not order gas gathering");assert(evaluate('window.starcraft.inspect().selected.includes('+gasOrder.id+')'));
   evaluate("window.starcraft.advance(3000)");
   let advancedUnit,project;
   if(race==="terran"){
    const factory=await build("factory");await fund("machine-shop");await select("factory");
    let attached=false;
    for(let i=0;i<20&&!attached;i++){await command("addon-machine-shop");attached=Boolean(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+factory.id+').addon'));if(!attached)evaluate("window.starcraft.advance(24)");}
    assert(attached);evaluate("window.starcraft.advance(700)");await train("factory","siege-tank");await build("starport");await train("starport","wraith");
    await research("machine-shop","siege-mode");await select("siege-tank");await command("siege");evaluate("window.starcraft.advance(37)");assert(evaluate('window.starcraft.checkpoint().objects.some(unit=>unit.tankTransform)'));evaluate('(()=>{for(let frame=0;frame<160&&window.starcraft.checkpoint().objects.some(unit=>unit.tankTransform);frame++)window.starcraft.advance(1)})()');assert.equal(evaluate('window.starcraft.inspect().counts["siege-tank-deployed"]'),1);
    await command("siege");evaluate("window.starcraft.advance(37)");assert(evaluate('window.starcraft.checkpoint().objects.some(unit=>unit.tankTransform)'));evaluate('(()=>{for(let frame=0;frame<160&&window.starcraft.checkpoint().objects.some(unit=>unit.tankTransform);frame++)window.starcraft.advance(1)})()');assert.equal(evaluate('window.starcraft.inspect().counts["siege-tank"]'),1);
    await build("engineering-bay");await research("engineering-bay","infantry-weapons");advancedUnit="wraith";project="infantry-weapons";
   }
   if(race==="protoss"){await build("cybernetics-core");await train("gateway","dragoon");await build("stargate");await train("stargate","scout");await build("forge");await research("forge","ground-weapons");advancedUnit="scout";project="ground-weapons";}
   if(race==="zerg"){
    await fund("lair");await select("hatchery");await command("morph-lair");evaluate("window.starcraft.advance("+(catalog.lair.time+24)+")");
    await build("hydralisk-den");await train("lair","hydralisk");await build("spire");await train("lair","mutalisk");await build("evolution-chamber");await research("evolution-chamber","melee-attacks");advancedUnit="mutalisk";project="melee-attacks";
   }
   let transportKind=null;
   if(process.argv.includes("--transport")){
    if(race==="terran"){
     await fund(catalog["control-tower"]);const starport=await select("starport");let attached=false;
     for(let i=0;i<30&&!attached;i++){await command("addon-control-tower");attached=Boolean(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+starport.id+').addon'));if(!attached)evaluate("window.starcraft.advance(24)");}
     assert(attached);evaluate("window.starcraft.advance("+(catalog["control-tower"].time+24)+")");await train("starport","dropship");transportKind="dropship";
    }
    if(race==="protoss"){await build("robotics-facility");await train("robotics-facility","shuttle");transportKind="shuttle";}
    if(race==="zerg"){await research("lair","ventral-sacs");transportKind="overlord";}
    const soldierKind={terran:"marine",protoss:"zealot",zerg:"zergling"}[race];
    if(!evaluate('window.starcraft.inspect().counts['+JSON.stringify(soldierKind)+']'))await train({terran:"barracks",protoss:"gateway",zerg:"lair"}[race],soldierKind);
    const passenger=evaluate('window.starcraft.inspect().objects.find(o=>o.actor===0&&o.kind==='+JSON.stringify(soldierKind)+')');assert(passenger);
    const carrier=await select(transportKind);await command("load");await reveal(passenger);await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+passenger.id+').screen'));evaluate("window.starcraft.advance(1800)");
    assert(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+carrier.id+').passengers.some(o=>o.id==='+passenger.id+')'));
    assert(!evaluate('window.starcraft.inspect().objects.some(o=>o.id==='+passenger.id+')'));
    browser("screenshot",out+"transport-"+race+"-"+device+".png");
    const destination={x:passenger.x+2*8192,y:passenger.y+2*8192};await reveal(destination);await command("unload");assert.equal(evaluate("window.starcraft.inspect().mode"),"unload");
    const screen=evaluate('(()=>{const s=window.starcraft.inspect();return [('+destination.x+'/256-s.camera.x)*s.camera.zoom+s.battleWidth/2+s.canvasLeft,('+destination.y+'/256-s.camera.y)*s.camera.zoom+s.battleHeight/2+s.canvasTop]})()');
    await activate(screen);evaluate("window.starcraft.advance(1800)");assert(evaluate('window.starcraft.inspect().objects.some(o=>o.id==='+passenger.id+')'));
    await command("load");await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+passenger.id+').screen'));evaluate("window.starcraft.advance(1200)");
    assert(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+carrier.id+').passengers.some(o=>o.id==='+passenger.id+')'));
    const cargoSelector='[data-sc-passenger="'+passenger.id+'"]',icon=evaluate('(()=>{const r=document.querySelector('+JSON.stringify(cargoSelector)+').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await activate(icon);evaluate("window.starcraft.advance(120)");
    assert(evaluate('window.starcraft.inspect().objects.some(o=>o.id==='+passenger.id+')'));
   }
   await select(advancedUnit);const current=evaluate("window.starcraft.inspect()");
   assert.deepEqual(current.errors,[]);assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));
   if(touchDevice)assert(current.trustedTouches>20);
   browser("screenshot",out+"technology-"+race+"-"+device+".png");
   const row={name:"technology-"+race+"-"+device,race,width,height,frame:current.frame,unit:advancedUnit,research:project,level:current.players[0].upgrades[project],transport:transportKind,trustedTouches:current.trustedTouches};report.devices.push(row);console.log(JSON.stringify(row));
  }
 }
 if(!selectedTechnology){
  evaluate('window.starcraft.reset({races:["terran","terran"],automated:[true,true]})');
  for(let batch=0;batch<12&&evaluate("window.starcraft.inspect().winner")===null;batch++)evaluate("window.starcraft.advance(5000)");
  assert.notEqual(evaluate("window.starcraft.inspect().winner"),null);
  browser("screenshot",out+"battle-ended.png");
  report.terminal=evaluate("window.starcraft.inspect()");
 }
 report.passed=true;
}catch(error){
 report.errors.push(error.stack);
 try{browser("screenshot",out+"browser-failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}
}
finally{
 if(socket)socket.close();
 try{browser("close");}catch{}
 server.kill("SIGTERM");
 await writeFile(out+(selectedTechnology?"browser-"+selectedTechnology+".json":"browser.json"),JSON.stringify(report,null,2)+"\n");
}
function innerLimit(snapshot){return snapshot.battleWidth;}
console.log(JSON.stringify({passed:report.passed,devices:report.devices,errors:report.errors}));
if(!report.passed)process.exitCode=1;
