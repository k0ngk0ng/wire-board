import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch}from "../shared/match.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/summoned-units/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Recorded actual classic-map accelerated match crowd recovery with both hero orders and static original terrain",nativeRuntimeObserved:false};
try{
 const raw=await readFile(new URL("validation/shadow-shaman/midgame-detour-checkpoint.json",base)),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),match=new DotaMatch(grid,data,"solo");match.restore(JSON.parse(raw));
 report.fixtureSha256=createHash("sha256").update(raw).digest("hex");report.startFrame=match.frame;report.startPositions=match.players.map(unit=>[unit.x,unit.y]);report.startStuck=[...match.units.values()].filter(unit=>unit.hp>0&&(unit.skillState?.bodyMotion?.blockedFrames??0)>=6).length;
 const begin=performance.now();for(let count=0;count<100;count++)match.advance();report.elapsedUs=Math.round((performance.now()-begin)*1000);report.endPositions=match.players.map(unit=>[unit.x,unit.y]);report.endStuck=[...match.units.values()].filter(unit=>unit.hp>0&&(unit.skillState?.bodyMotion?.blockedFrames??0)>=6).length;await writeFile(new URL("crowd-recovered-checkpoint.json",out),JSON.stringify(match.checkpoint()));
 assert(report.endStuck<report.startStuck);for(let actor=0;actor<2;actor++){const [x,y]=report.startPositions[actor],unit=match.hero(actor);assert(Math.round(Math.hypot(unit.x-x,unit.y-y))>64*256,"Both heroes must leave their original blocked waypoint");}report.checksum=match.checksum();report.passed=true;
}finally{await writeFile(new URL("crowd-recovery.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
