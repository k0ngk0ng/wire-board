import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,tileSize,ruleVersion} from "../shared/catalog.mjs";
import {BrowserHost,restoreHosted,replayInputs,predictHosted,validateOrder,protocolVersion} from "../shared/hosting.mjs";
import hostData from "../shared/host-data.json" with {type:"json"};

const local=new URL("../../../.local/starcraft/",import.meta.url),out=new URL("validation/hosting/",local),map=JSON.parse(await readFile(new URL("assets/map.json",local))),report={passed:false,ruleVersion,protocolVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function initial(automated=[false,false]){return {identity:hostData.identity,protocol:protocolVersion,epoch:"acceptance-room",term:1,control:0,host:0,frame:0,revision:0,serial:0,options:{map:"heartbreak-ridge",races:["terran","zerg"]},seed:1161,automated,initialAutomated:automated,controls:[],sequences:[0,0],queue:[],inputs:[],checksum:"",winner:null};}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
function recovery(view,packets){return {...view,...packets.at(-1),inputs:packets.flatMap(packet=>packet.inputs??[]),revision:packets.reduce((sum,packet)=>sum+(packet.inputs?.length??0),0)};}
await scenario("identity-binds-native-rules-and-server-protocol-source",async()=>{
 assert(hostData.sourceFiles.includes("games/starcraft/server/module.go"));const hash=createHash("sha256");for(const filename of hostData.sourceFiles){hash.update(filename+"\0");hash.update(await readFile(new URL("../../../"+filename,import.meta.url)));}hash.update(protocolVersion);hash.update(map.sourceHash);assert.equal(hash.digest("hex"),hostData.identity);
});
await scenario("canonical-command-shape-and-native-coordinate-boundaries",()=>{
 assert(validateOrder({type:"move",units:[1],x:map.width*tileSize-1,y:map.height*tileSize-1}));assert(validateOrder({type:"surrender"}));
 for(const order of [{type:"move",units:[1],x:map.width*tileSize,y:0},{type:"move",units:[1],x:-1,y:0},{type:"move",units:[1],x:1.5,y:0},{type:"stop",units:[1,1]},{type:"stop",units:Array(13).fill(1)},{type:"stop",units:[0]},{type:"stop",units:[1],actor:1},{type:"stop",units:[1],frame:4},{type:"automation",enabled:true},{type:"restart"},{type:"build",units:[1],kind:"fake",x:0,y:0}])assert(!validateOrder(order),JSON.stringify(order));
});
await scenario("host-rejected-input-consumes-transport-sequence-only",async row=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),own=game.owned(0,"scv")[0],enemy=game.owned(1,"drone")[0];assert(host.order({actor:0,sequence:1,command:{type:"stop",units:[enemy.id]}}));assert(host.order({actor:0,sequence:2,command:{type:"move",units:[own.id],x:own.x+tileSize,y:own.y}}));assert(!host.order({actor:0,sequence:2,command:{type:"stop",units:[own.id]}}));const packet=host.step(4);assert.deepEqual(packet.inputs.map(input=>input.accepted),[false,true]);assert.equal(game.sequences[0],1);assert.deepEqual(packet.sequences,[2,0]);const copy=await restoreHosted(map,recovery(view,[packet]));assert.equal(copy.checksum(),game.checksum());row.requests=2;row.ruleCommands=1;
});
await scenario("two-seat-orders-resource-economy-and-independent-replay",async row=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),packets=[];for(const actor of [0,1])for(const worker of game.owned(actor,actor?"drone":"scv"))assert(host.order({actor,sequence:host.received[actor]+1,command:{type:"gather",units:[worker.id],target:game.nearestMineral(worker).id}}));for(let batch=0;batch<300;batch++)packets.push(host.step(4));const copy=await restoreHosted(map,recovery(view,packets));assert.equal(copy.checksum(),game.checksum());assert(game.players.every(player=>player.minerals>50));for(const packet of packets){assert(!packet.state&&!packet.objects&&!packet.events&&!packet.mapData);assert(JSON.stringify(packet).length<4096);}row.frame=game.frame;row.minerals=game.players.map(player=>player.minerals);row.maxBytes=Math.max(...packets.map(packet=>JSON.stringify(packet).length));
});
await scenario("mixed-resource-order-remains-one-confirmed-and-replayed-input",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),workers=game.owned(1,"drone"),air=game.owned(1,"overlord")[0],target=game.nearestMineral(workers[0]);assert(host.order({actor:1,sequence:1,command:{type:"gather",units:[...workers.map(unit=>unit.id),air.id],target:target.id}}));const packet=host.step(4);assert.equal(packet.inputs.length,1);assert.equal(packet.inputs[0].accepted,true);assert(workers.every(unit=>unit.order.type==="gather"));assert.equal(air.order.type,"move");const replay=await restoreHosted(map,recovery(view,[packet]));assert.equal(replay.checksum(),game.checksum());
});
await scenario("computer-orders-replay-without-network-bot-commands",async row=>{
 const view=initial([false,true]),game=await restoreHosted(map,view),host=new BrowserHost(game,view),packets=[];for(let batch=0;batch<900;batch++)packets.push(host.step(4));assert(game.players[1].minerals>0);assert(game.tape.some(command=>command.actor===1&&command.type==="build"));assert(packets.every(packet=>!packet.inputs?.some(input=>input.actor===1)));const copy=await restoreHosted(map,recovery(view,packets));assert.equal(copy.checksum(),game.checksum());row.botCommands=game.tape.filter(command=>command.actor===1).length;row.networkBotCommands=0;
});
await scenario("control-barrier-applies-at-confirmed-frame-and-survives-recovery",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),first=host.step(16),controlled={...recovery(view,[first]),control:1,automated:[false,true],controls:[{frame:16,automated:[false,true]}]},copy=await restoreHosted(map,controlled);assert.equal(copy.checksum(),first.checksum);assert(!copy.players[1].automated);const owner=new BrowserHost(copy,controlled),next=owner.step(4);assert(copy.players[1].automated);const restored=await restoreHosted(map,recovery(controlled,[first,next]));assert.equal(restored.checksum(),copy.checksum());assert.equal(next.control,1);
});
await scenario("host-handoff-keeps-game-id-orders-resource-and-creep",async()=>{
 const view=initial([false,true]),game=await restoreHosted(map,view),owner=new BrowserHost(game,view),packets=[];for(let step=0;step<100;step++)packets.push(owner.step(4));const changed={...recovery(view,packets),term:2,host:1},copy=await restoreHosted(map,changed),next=new BrowserHost(copy,changed),packet=next.step(4);assert.equal(packet.term,2);replayInputs(game,packet.inputs??[],packet.frame,changed.controls);assert.equal(copy.checksum(),game.checksum());assert.equal(copy.nextId,game.nextId);assert.deepEqual(copy.ecology,game.ecology);
});
await scenario("prediction-is-detached-bounded-and-does-not-consume-authority",async row=>{
 const view=initial(),game=await restoreHosted(map,view),unit=game.owned(0,"scv")[0],checksum=game.checksum(),order={actor:0,sequence:1,command:{type:"move",units:[unit.id],x:unit.x+2*tileSize,y:unit.y}},copy=predictHosted(game,[order],12,[]);assert.notEqual(copy.get(unit.id).x,unit.x);assert.equal(game.checksum(),checksum);assert.equal(copy.frame,12);assert.throws(()=>predictHosted(game,[order],13,[]));assert.throws(()=>predictHosted(game,Array(9).fill(order),1,[]));row.leadFrames=12;
});
await scenario("prediction-replays-control-boundaries-inside-its-horizon",async()=>{
 const view=initial(),game=await restoreHosted(map,view),copy=predictHosted(game,[],12,[{frame:4,automated:[false,true]},{frame:8,automated:[false,false]}]);assert(!copy.players[1].automated);assert.equal(copy.tape.filter(command=>command.type==="automation").length,2);assert.equal(game.tape.length,0);
});
await scenario("new-predicted-input-is-not-applied-before-its-display-frame",async()=>{
 const game=await restoreHosted(map,initial()),unit=game.owned(0,"scv")[0],request={actor:0,sequence:1,frame:4,command:{type:"gather",units:[unit.id],target:game.nearestMineral(unit).id}},before=predictHosted(game,[request],3,[]),after=predictHosted(game,[request],5,[]);assert.equal(before.get(unit.id).order,null);assert.equal(after.get(unit.id).order.type,"gather");
});
await scenario("valid-local-cache-retains-transport-revision-and-fog-memory",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),unit=game.owned(0,"scv")[0];host.order({actor:0,sequence:1,command:{type:"stop",units:[unit.id]}});const first=host.step(3),cache={identity:view.identity,epoch:view.epoch,frame:game.frame,revision:1,checksum:game.checksum(),sequences:first.sequences,state:game.checkpoint()},next=host.step(9),copy=await restoreHosted(map,recovery(view,[first,next]),cache);assert.equal(copy.checksum(),game.checksum());assert.deepEqual(copy.knownCreep,game.knownCreep);assert.deepEqual(copy.relaySequences,game.relaySequences);
});
await scenario("host-constructor-rejects-an-unconfirmed-world",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),packet=host.step(4),snapshot=recovery(view,[packet]),copy=await restoreHosted(map,snapshot);copy.players[0].minerals++;assert.throws(()=>new BrowserHost(copy,snapshot));
});
await scenario("same-frame-surrender-is-confirmed-and-replayed-once",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view);assert(host.order({actor:0,sequence:1,command:{type:"surrender"}}));const packet=host.step(4);assert.equal(packet.winner,1);assert.equal(packet.frame,0);const copy=await restoreHosted(map,recovery(view,[packet]));assert.equal(copy.winner,1);assert.equal(copy.checksum(),game.checksum());assert.throws(()=>replayInputs(copy,packet.inputs,packet.frame,[]));
});
await scenario("terminal-input-stops-later-orders-in-the-same-host-batch",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),worker=game.owned(1,"drone")[0];assert(host.order({actor:0,sequence:1,command:{type:"surrender"}}));assert(host.order({actor:1,sequence:1,command:{type:"stop",units:[worker.id]}}));const packet=host.step(4),copy=await restoreHosted(map,recovery(view,[packet]));assert.equal(packet.inputs.length,1);assert.deepEqual(packet.sequences,[1,0]);assert.equal(copy.checksum(),game.checksum());
});
await scenario("tampered-checksum-identity-map-order-and-cache-are-rejected",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),unit=game.owned(0,"scv")[0];host.order({actor:0,sequence:1,command:{type:"stop",units:[unit.id]}});const packet=host.step(1),valid=recovery(view,[packet]);for(const change of [{checksum:"00000000"},{identity:"wrong"},{options:{...view.options,map:"wrong"}},{protocol:"wrong"}])await assert.rejects(restoreHosted(map,{...valid,...change}));const broken=structuredClone(valid);broken.inputs[0].accepted=false;await assert.rejects(restoreHosted(map,broken));const cached=await restoreHosted(map,valid,{identity:"different",state:game.checkpoint()});assert.equal(cached.checksum(),game.checksum());
});
await scenario("queued-build-uses-same-native-requirements-and-failure-consumption",async()=>{
 const view=initial(),game=await restoreHosted(map,view),host=new BrowserHost(game,view),worker=game.owned(0,"scv")[0],survey=BroodWarMatch.restore(map,game.checkpoint());survey.players[0].minerals=100;const site=survey.findBuildSite(0,"supply-depot");assert(site);assert(host.order({actor:0,sequence:1,command:{type:"build",units:[worker.id],kind:"supply-depot",...site}}));const packet=host.step(4);assert.equal(packet.inputs[0].accepted,false);assert.equal(game.players[0].minerals,50);assert.equal(game.owned(0,"supply-depot").length,0);assert.equal(catalog["supply-depot"].minerals,100);
});
report.passed=report.errors.length===0;await writeFile(new URL("rules.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
