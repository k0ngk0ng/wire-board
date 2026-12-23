import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),output=new URL(".local/starcraft/validation/",root);
await mkdir(output,{recursive:true});
const report={passed:false,ruleVersion,cases:[],failures:[]};
async function scenario(name,run){
 const row={name};
 try{await run(row);row.passed=true;}catch(error){row.passed=false;report.failures.push({name,error:error.stack});console.error(error.stack);}
 report.cases.push(row);
 console.log(JSON.stringify(row));
}
try{
 const {BroodWarMatch}=await import("../shared/match.mjs");
 const map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
 const open=options=>new BroodWarMatch(map,{seed:1161,...options});
 const issue=(game,actor,type,fields={})=>game.command({actor,type,sequence:game.sequences[actor]+1,...fields});
 await scenario("economy-production-and-resource-boundaries",row=>{
  const game=open(),worker=game.owned(0,"scv")[0],base=game.owned(0,"command-center")[0];
  assert.equal(game.players[0].minerals,50);
  assert.equal(game.owned(0,"scv").length,4);
  assert(!issue(game,0,"build",{units:[worker.id],kind:"barracks",x:worker.x,y:worker.y}));
  assert.equal(game.players[0].minerals,50);
  assert(issue(game,0,"train",{units:[base.id],kind:"scv"}));
  assert.equal(game.players[0].minerals,0);
  assert(!issue(game,0,"train",{units:[base.id],kind:"scv"}));
  for(const unit of game.owned(0,"scv"))assert(issue(game,0,"gather",{units:[unit.id],target:game.nearestMineral(unit).id}));
  game.advance(1500);
  assert.equal(game.owned(0,"scv").length,5);
  assert(game.players[0].minerals>100);
  const cell=game.findBuildSite(0,"supply-depot");
  assert(cell);
  assert(issue(game,0,"build",{units:[worker.id],kind:"supply-depot",...cell}));
  const depot=game.owned(0,"supply-depot")[0];
  assert(depot&&depot.remaining>0);
  assert(!issue(game,0,"build",{units:[game.owned(0,"scv")[1].id],kind:"supply-depot",...cell}));
  game.advance(1800);
  assert.equal(depot.remaining,0);
  assert.equal(game.supply(0).capacity,18);
  Object.assign(row,{minerals:game.players[0].minerals,workers:game.owned(0,"scv").length,supply:game.supply(0)});
 });
 await scenario("manual-return-cargo-delivers-once",row=>{
  const game=open(),worker=game.owned(0,"scv")[0];assert(issue(game,0,"gather",{units:[worker.id],target:game.nearestMineral(worker).id}));
  for(let frame=0;frame<1000&&!worker.cargo;frame++)game.advance(1);
  const amount=worker.cargo,before=game.players[0].minerals;assert(amount>0);assert(issue(game,0,"return-cargo",{units:[worker.id]}));game.advance(1000);
  assert.equal(worker.cargo,0);assert.equal(game.players[0].minerals,before+amount);assert.equal(worker.order.type,"stop");game.advance(300);assert.equal(game.players[0].minerals,before+amount);
  row.amount=amount;row.deliveredOnce=true;
 });
 await scenario("ownership-invalid-target-and-replay-sequences",row=>{
  const game=open(),enemy=game.owned(1,"scv")[0],friend=game.owned(0,"scv")[0];
  assert(!issue(game,0,"move",{units:[enemy.id],x:friend.x,y:friend.y}));
  assert(!issue(game,0,"gather",{units:[friend.id],target:999999}));
  const message={actor:0,sequence:game.sequences[0]+1,type:"stop",units:[friend.id]};
  assert(game.command(message));
  assert(!game.command(message));
  assert(!game.command({...message,sequence:message.sequence+2}));
  assert(!issue(game,0,"move",{units:[friend.id],x:-1,y:0}));
  assert(!issue(game,0,"move",{units:[friend.id],x:0.5,y:1}));
  Object.assign(row,{sequence:game.sequences[0],checksum:game.checksum()});
 });
 await scenario("construction-rejects-occupied-ground-unit",row=>{
  const game=open(),worker=game.owned(0,"scv")[0];
  for(const miner of game.owned(0,"scv").slice(1))assert(issue(game,0,"gather",{units:[miner.id],target:game.nearestMineral(miner).id}));
  const point=game.findFree(worker.x+5*8192,worker.y+5*8192);
  assert(issue(game,0,"move",{units:[worker.id],...point}));game.advance(1500);
  const site=game.snapBuild("supply-depot",worker.x,worker.y);
  assert(!game.canBuild(0,"supply-depot",site.x,site.y));
  assert(!issue(game,0,"build",{units:[game.owned(0,"scv")[1].id],kind:"supply-depot",...site}));
  const away=game.findFree(worker.x+3*8192,worker.y);
  assert(issue(game,0,"move",{units:[worker.id],...away}));game.advance(300);
  assert(game.canBuild(0,"supply-depot",site.x,site.y));
  row.rejectedWhileOccupied=true;row.allowedAfterMoving=true;
 });
 await scenario("builder-routes-around-parked-miner",row=>{
  const game=open(),workers=game.owned(0,"scv"),mineral=(x,y)=>game.objects.find(o=>o.kind==="mineral"&&o.x===x&&o.y===y);
  for(const worker of workers)assert(issue(game,0,"gather",{units:[worker.id],target:mineral(24576,331776).id}));
  game.advance(2400);
  assert(issue(game,0,"build",{units:[workers[0].id],kind:"supply-depot",x:53248,y:286720}));game.advance(2200);
  assert(issue(game,0,"stop",{units:[workers[2].id]}));assert.equal(workers[2].order.type,"stop");
  assert(issue(game,0,"gather",{units:[workers[0].id],target:mineral(24576,307200).id}));
  for(const worker of [workers[1],workers[1],workers[3]])assert(issue(game,0,"gather",{units:[worker.id],target:mineral(24576,348160).id}));
  assert(issue(game,0,"build",{units:[workers[0].id],kind:"barracks",x:81920,y:290816}));game.advance(2800);
  const barracks=game.owned(0,"barracks")[0];assert(barracks.started,"Builder remained behind parked miner");assert.equal(barracks.remaining,0);
  row.completed=true;row.parkedWorker=workers[2].id;
 });
 await scenario("attack-move-arrival-advances-queued-orders",row=>{
  const game=open(),worker=game.owned(0,"scv")[0],first=game.findFree(worker.x+4*8192,worker.y+4*8192),second=game.findFree(worker.x+6*8192,worker.y+6*8192);
  assert(issue(game,0,"attack-move",{units:[worker.id],...first}));
  assert(issue(game,0,"move",{units:[worker.id],...second,queue:true}));
  game.advance(1200);
  assert.equal(worker.order.type,"stop");assert.equal(worker.orders.length,0);
  assert((worker.x-second.x)**2+(worker.y-second.y)**2<=1400**2);
  row.queueFinished=true;
 });
 await scenario("cancel-production-and-building-exact-refunds",row=>{
  const game=open(),base=game.owned(0,"command-center")[0],worker=game.owned(0,"scv")[0];
  assert(issue(game,0,"train",{units:[base.id],kind:"scv"}));
  assert.equal(game.players[0].minerals,0);
  assert(issue(game,0,"cancel",{units:[base.id]}));
  assert.equal(game.players[0].minerals,50);
  assert(!issue(game,0,"cancel",{units:[base.id]}));
  for(const unit of game.owned(0,"scv"))assert(issue(game,0,"gather",{units:[unit.id],target:game.nearestMineral(unit).id}));
  game.advance(1500);
  const before=game.players[0].minerals,site=game.findBuildSite(0,"supply-depot");
  assert(issue(game,0,"build",{units:[worker.id],kind:"supply-depot",...site}));
  const building=game.owned(0,"supply-depot")[0];
  assert(issue(game,0,"cancel",{units:[building.id]}));
  assert.equal(game.players[0].minerals,before-25);
  assert(!issue(game,0,"cancel",{units:[building.id]}));
  assert.equal(game.owned(0,"supply-depot").length,0);
  Object.assign(row,{refund:75,minerals:game.players[0].minerals});
 });
 await scenario("same-frame-checkpoint-and-visible-information",row=>{
  const game=open(),unit=game.owned(0,"scv")[0],mineral=game.nearestMineral(unit);
  assert(issue(game,0,"stop",{units:[unit.id]}));
  assert(issue(game,0,"gather",{units:[unit.id],target:mineral.id}));
  assert.equal(game.tape.length,2);
  game.advance(750);
  const restored=BroodWarMatch.restore(map,game.checkpoint());
  assert.equal(restored.checksum(),game.checksum());
  for(let frame=0;frame<750;frame++){game.advance(1);restored.advance(1);if(frame%25===0)assert.equal(restored.checksum(),game.checksum());}
  assert(!game.visible(0).some(object=>object.actor===1));
  const snapshot=game.checkpoint();
  snapshot.objects[0].hp=0;
  assert.notEqual(game.checksum(),BroodWarMatch.restore(map,snapshot).checksum());
  Object.assign(row,{frames:game.frame,tape:game.tape.length,checksum:game.checksum()});
 });
 await scenario("manual-automation-and-return-to-player",row=>{
  const game=open();
  assert(issue(game,0,"automation",{enabled:true}));
  game.advance(240);
  assert(game.players[0].automated&&game.tape.some(command=>command.actor===0&&command.type==="gather"));
  assert(issue(game,0,"automation",{enabled:false}));
  const previous=game.tape.length;
  game.advance(240);
  assert.equal(game.tape.length,previous);
  const worker=game.owned(0,"scv")[0];
  assert(issue(game,0,"stop",{units:[worker.id]}));
  assert.equal(worker.order.type,"stop");
  const restored=BroodWarMatch.restore(map,game.checkpoint());
  assert.equal(restored.players[0].automated,false);
  assert.equal(restored.checksum(),game.checksum());
  Object.assign(row,{frame:game.frame,commands:game.tape.length,manual:true});
 });
 await scenario("complete-computer-match-and-deterministic-recovery",row=>{
  const game=open({automated:[true,true]}),copy=open({automated:[true,true]});
  let restored;
  for(let batch=0;batch<2500&&game.winner===null;batch++){
   game.advance(24);copy.advance(24);
   if(batch===100)restored=BroodWarMatch.restore(map,game.checkpoint());
   else if(restored)restored.advance(24);
   if(batch%25===0){assert.equal(copy.checksum(),game.checksum());if(restored)assert.equal(restored.checksum(),game.checksum());}
  }
  assert.notEqual(game.winner,null);
  assert.equal(game.winner,copy.winner);
  assert.equal(game.checksum(),copy.checksum());
  assert(game.tape.some(command=>command.type==="build"));
  assert(game.tape.some(command=>command.type==="train"&&command.kind==="marine"));
  assert(game.events.some(event=>event.type==="destroyed"));
  const replay=open();
  for(const command of game.tape){replay.advance(command.frame-replay.frame,false);assert(replay.command(command));}
  replay.advance(game.frame-replay.frame,false);
  assert.equal(replay.worldChecksum(),game.worldChecksum());
  Object.assign(row,{frames:game.frame,winner:game.winner,commands:game.tape.length,checksum:game.checksum()});
  awaitWriteTape(game);
 });
 function awaitWriteTape(game){report.tape=game.tape;report.terminal=game.checkpoint();}
}catch(error){report.failures.push({name:"initialization",error:error.stack});}
report.passed=report.failures.length===0;
await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases,failures:report.failures,sha256:createHash("sha256").update(JSON.stringify(report.terminal??{})).digest("hex")}));
if(!report.passed)process.exitCode=1;
