import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {createTurretDensityFixture} from "./turret-density-fixture.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/turrets/",local),map=JSON.parse(await readFile(new URL("maps/big-game-hunters.json",local))),report={passed:false,ruleVersion,scope:"every complete state and terrain block byte against pre-optimization stage27",cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const manifest=JSON.parse(await readFile(new URL("baseline/manifest.json",out)));for(const record of manifest.files){const bytes=await readFile(new URL("baseline/shared/"+record.path,out));assert.equal(bytes.length,record.bytes);assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256);}
 const {BroodWarMatch:Reference}=await import(new URL("baseline/shared/match.mjs",out)),{game}=createTurretDensityFixture(map),{game:reference}=createTurretDensityFixture(map,Reference);assert.deepEqual(game.checkpoint(),reference.checkpoint());for(let frame=0;frame<192;frame++){game.advance(1);reference.advance(1);assert.deepEqual(game.checkpoint(),reference.checkpoint(),"Complete state differs at frame "+game.frame);assert.deepEqual(game.blockedTiles(),reference.blockedTiles());}assert(game.events.some(event=>event.type==="transformed"));report.cases.push({name:"same-frame-mode-burst-keeps-every-world-state",passed:true,frames:192,initialObjects:1000,finalObjects:game.objects.length,transformed:game.events.filter(event=>event.type==="transformed").length,checksum:game.checksum()});report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("density.json",out),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
