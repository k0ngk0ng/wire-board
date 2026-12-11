import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {createHash}from "node:crypto";
import {fileURLToPath}from "node:url";
import path from "node:path";
import vm from "node:vm";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),output=path.join(root,".local/dota/validation/bigint"),require=createRequire(path.join(root,"web/package.json")),ts=require("typescript"),esbuild=require("esbuild"),hash=raw=>createHash("sha256").update(raw).digest("hex");await mkdir(output,{recursive:true});
const report={passed:false,scope:"Production server esbuild options execute real Windrunner Powershot and reproduce each unbundled DotaMatch checksum and exact integer retention",cases:[],stage:"source-fixture",nativeRuntimeObserved:false};
try{
 const combatRaw=await readFile(path.join(root,".local/dota/assets/combat.json")),data=JSON.parse(combatRaw),manifest=JSON.parse(await readFile(path.join(root,".local/dota/assets/manifest.json"))),gridRaw=await readFile(path.join(root,".local/dota/assets",manifest.assets["dota-pathing.bin"].file)),grid=new Uint8Array(gridRaw);
 assert(data.heroes.windrunner&&heroes.includes("windrunner"));
 const source=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]}),picks=["sven","windrunner","sniper","lion"];
 for(const [actor,key]of picks.entries()){const bytes=encodeOperation({actor,type:"pick",arg:heroes.indexOf(key),sequence:source.sequences[actor]+1,frame:source.frame+1});assert(source.apply(decodeOperation(bytes)));source.advance();}
 for(const unit of source.units.values())if(unit.kind!=="hero")unit.hp=0;
 for(const hero of source.players){Object.assign(hero,{level:16,skills:[0,0,0,0],points:0,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:100000});source.updateVitals(hero);hero.hp=hero.maxHp=1000000;}
 Object.assign(source.hero(0),worldPoint(-6000,-6000));Object.assign(source.hero(1),worldPoint(-960,832),{skills:[0,1,0,0]});Object.assign(source.hero(2),worldPoint(-660,832));Object.assign(source.hero(3),worldPoint(-310,832));source.unitBodies.invalidate();source.vision.update(source,true);
 const initialState=source.checkpoint(),actor=source.players.findIndex(hero=>hero?.key==="windrunner"),input={command:"groundCast",actor,arg:1,x:1640,y:832,sequence:source.sequences[actor]+1},operation={...input,type:input.command,frame:source.frame+2},bytes=encodeOperation(operation);assert(source.apply(decodeOperation(bytes)));
 const expected=[],sourceHits=[];let seen=source.eventId;
 for(let step=0;step<90;step++){source.advance();const events=source.events.filter(event=>event.n>seen);seen=source.eventId;const hits=events.filter(event=>event.kind==="windrunnerPowerHit");sourceHits.push(...hits);expected.push({frame:source.frame,checksum:source.checksum(),hits});}
 assert.equal(sourceHits.length,2);assert(sourceHits.every(event=>event.proxyOwnerActor===actor&&event.creditHero===source.hero(actor).id));assert.equal(sourceHits[0].rawHundredths,12000);const retention=data.abilities.A12K.unitRetentionBasisPoints;assert.equal(sourceHits[1].rawHundredths,Number((12000n*BigInt(retention)+5000n)/10000n));
 const fixture={scope:"Real four-seat Windrunner Powershot input and90unbundled reference frames; dynamic current hero protocol indices",combatSha256:hash(combatRaw),pathingSha256:hash(gridRaw),actor,input,initialState,expected,hits:sourceHits};
 await writeFile(path.join(output,"combat.json"),combatRaw);await writeFile(path.join(output,"pathing.bin"),gridRaw);await writeFile(path.join(output,"wind-fixture.json"),JSON.stringify(fixture)+"\n");report.reference={actor,frames:expected.length,hits:sourceHits,operationBytes:bytes.byteLength,combatSha256:fixture.combatSha256,pathingSha256:fixture.pathingSha256};report.cases.push("actual-dynamic-roster-four-seat-full-charge-Powershot-two-original-target-hits-and-exact-retention-reference");
 report.stage="production-compiler";const filename=path.join(root,"games/dota/build/platform-engine.mjs"),compilerSource=await readFile(filename,"utf8"),tree=ts.createSourceFile(filename,compilerSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),argumentsFound=[];
 function inspect(node){if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==="build"){assert.equal(node.arguments.length,1);assert(ts.isObjectLiteralExpression(node.arguments[0]));argumentsFound.push(node.arguments[0].getText(tree));}ts.forEachChild(node,inspect);}inspect(tree);assert.equal(argumentsFound.length,1);
 const options=vm.runInNewContext("("+argumentsFound[0]+")",{root,path});assert.equal(options.write,false);assert.equal(options.globalName,"DotaRules");assert.equal(options.entryPoints.length,1);assert.equal(options.entryPoints[0],path.join(root,"games/dota/shared/platform-rules.mjs"));
 report.compiler={sourceSha256:hash(compilerSource),target:options.target,supported:options.supported??{},platform:options.platform,format:options.format};const built=await esbuild.build({...options,logLevel:"silent"}),code=built.outputFiles[0].text.split("\n").filter(line=>!line.trim().startsWith("//")).join("\n");await writeFile(path.join(output,"rules.es2015.js"),code);report.compiler.programSha256=hash(code);report.compiler.warnings=built.warnings.map(value=>({text:value.text,location:value.location}));
 report.stage="compiled-Powershot";const context=vm.createContext({structuredClone:value=>JSON.parse(JSON.stringify(value))});vm.runInContext(code,context,{filename:"actual-server-compiler-product.js"});const api=context.DotaRules;assert(api&&typeof api.initialize==="function"&&typeof api.run==="function");api.initialize(combatRaw.toString(),Array.from(gridRaw));let result=JSON.parse(api.run("input",JSON.stringify(initialState),JSON.stringify(input))),state=result.state;const actualHits=[];
 for(const expectedFrame of expected){report.frame=expectedFrame.frame;result=JSON.parse(api.run("advance",JSON.stringify(state),JSON.stringify({count:1})));state=result.state;assert.equal(result.checksum,expectedFrame.checksum,"Compiled integer simulation must match the unbundled source at frame"+expectedFrame.frame);actualHits.push(...result.events.filter(event=>event.kind==="windrunnerPowerHit"));}
 assert.deepEqual(JSON.parse(JSON.stringify(actualHits)),JSON.parse(JSON.stringify(sourceHits)));report.actual={frames:expected.length,hits:actualHits,checksum:result.checksum};report.cases.push("production-esbuild-product-executes-native-BigInt-retention-in-real-Powershot-and-matches-all90source-checkpoints");report.passed=true;report.stage="complete";
}catch(error){report.error={name:error.name,message:error.message,stack:error.stack};throw error;}finally{await writeFile(path.join(output,"js.json"),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
