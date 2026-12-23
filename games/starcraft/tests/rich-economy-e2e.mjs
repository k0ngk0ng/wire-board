import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {BroodWarMatch} from "../shared/match.mjs";
import {computerContext} from "../shared/computer-context.mjs";
import {computerOrders} from "../shared/computer.mjs";
import {computerPlans} from "../shared/computer-plan.mjs";
import {catalog,ruleVersion} from "../shared/catalog.mjs";
import regression from "../build/classic-computer-regression.json" with {type:"json"};

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/classic-computer/",local),map=JSON.parse(await readFile(new URL("maps/big-game-hunters.json",local))),body=await readFile(new URL(regression.fixture.path,root)),initial=JSON.parse(body),report={passed:false,ruleVersion,fixture:true,cases:[],errors:[]};await mkdir(out,{recursive:true});assert.equal(body.length,regression.fixture.bytes);assert.equal(createHash("sha256").update(body).digest("hex"),regression.fixture.sha256);
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
function restored(){return BroodWarMatch.restore(map,initial);}
function issue(game,actor,command){return game.command({...command,actor,sequence:game.sequences[actor]+1});}
await scenario("own-known-military-losses-ignore-hidden-opponents-and-civilian-history",row=>{
 const game=new BroodWarMatch(map,{races:["protoss","terran"]}),point=map.starts.at(-1);for(let count=0;count<12;count++)game.add("zealot",0,point.x,point.y,{hp:0});for(let count=0;count<20;count++){game.add("marine",1,point.x,point.y,{hp:0});game.add("probe",0,point.x,point.y,{hp:0});game.add("pylon",0,point.x,point.y,{hp:0});game.add("zealot",0,point.x,point.y,{hp:0,hallucination:true});game.add("zealot",0,point.x,point.y);}assert.equal(computerContext(game,0).armyLosses,12);row.losses=12;
});
await scenario("actual-rich-stalemate-produces-legal-additional-frontline-capacity",row=>{
 const game=restored(),before=JSON.stringify(computerPlans),state=game.checkpoint(),orders=computerOrders(game,1),build=orders.find(command=>command.type==="build"&&command.kind==="gateway");assert(build,"Rich existing two-Gateway base requested no extra frontline production");for(const command of orders)assert(issue(game,1,command),JSON.stringify(command));assert.equal(JSON.stringify(computerPlans),before);assert.equal(game.owned(1,"gateway").length,3);const replay=BroodWarMatch.restore(map,state);for(const command of game.tape.slice(state.tape.length))assert(replay.command(command));assert.deepEqual(replay.checkpoint(),game.checkpoint());row.commands=orders.length;row.additionalProduction=build.kind;
});
await scenario("no-loss-isolation-and-insufficient-wallet-preserve-opening-quotas",row=>{
 const quiet=restored();quiet.objects=quiet.objects.filter(unit=>unit.actor!==1||unit.hp>0);quiet.generation++;quiet.updateVisibility();assert.equal(computerContext(quiet,1).armyLosses,0);assert(!computerOrders(quiet,1).some(command=>command.type==="build"&&command.kind==="gateway"));const poor=restored();poor.players[1].minerals=1999;assert(!computerOrders(poor,1).some(command=>command.type==="build"&&command.kind==="gateway"));row.minimumMinerals=2000;
});
await scenario("rich-six-gateway-economy-can-continue-investing-after-heavy-losses",row=>{
 const game=restored();while(game.owned(1,"gateway").length<6){const point=game.findBuildSite(1,"gateway");assert(point,"Fixture has no legal additional production position");game.add("gateway",1,point.x,point.y);}game.updateVisibility();const orders=computerOrders(game,1),build=orders.find(command=>command.type==="build"&&command.kind==="gateway");assert(build,"Six-Gateway economy with continuing military losses stopped investing its excess minerals");for(const command of orders)assert(issue(game,1,command),JSON.stringify(command));assert.equal(game.owned(1,"gateway").length,7);row.existingGateways=6;row.requestedThroughOrdinaryBuild=true;
});
await scenario("resumed-rich-base-completes-more-production-without-free-units",row=>{
 const game=restored();for(const player of game.players)player.automated=false;const before=game.owned(1,"gateway").filter(unit=>!unit.remaining).length;let commands=0;for(let frame=0;frame<1800;frame++){if(game.frame%24===0)for(const command of computerOrders(game,1)){assert(issue(game,1,command),JSON.stringify(command));commands++;}game.advance(1,false);}const gateways=game.owned(1,"gateway").filter(unit=>!unit.remaining).length;assert(gateways>before,"Completed frontline production did not grow");assert(game.events.some(event=>event.type==="constructed"&&event.actor===1&&event.kind==="gateway"));assert(game.objects.some(unit=>unit.actor===1&&catalog[unit.kind].damage&&unit.id>=initial.nextId));row.frames=1800;row.commands=commands;row.completedGateways=gateways;row.originalGateways=before;
});
report.passed=report.errors.length===0;await writeFile(new URL("rich-economy.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
