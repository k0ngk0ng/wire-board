import assert from "node:assert/strict";
import {readFileSync}from "node:fs";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {inflateSync}from "node:zlib";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";

const {build}=createRequire(new URL("../../../web/package.json",import.meta.url))("esbuild");
const bundle=await build({entryPoints:[fileURLToPath(new URL("native_sight_codec_probe.mjs",import.meta.url))],bundle:true,format:"iife",globalName:"SightCodec",target:"es2015",supported:{"exponent-operator":true},platform:"neutral",write:false,legalComments:"none"});
const input=JSON.parse(readFileSync(0,"utf8"));
const decode=key=>inflateSync(Buffer.from(input[key],"base64"));
const data=JSON.parse(decode("rules")),grid=new Uint8Array(decode("grid"));
const samples=[];
function capture(name,match){
 const state=match.checkpoint();
 const checksum=match.checksum();
 match.advance(4);
 samples.push({name,state,checksum,advanced:match.checksum()});
}
capture("draft",DotaMatch.open(grid,data,"duel",{selection:"ap"}));
for(const players of [2,10]){
 const playerTeams=Array.from({length:players},(_,index)=>index%2);
 const match=new DotaMatch(grid,data,"duel",{playerTeams});
 const roster=["sven","sniper","lina","kunkka","clockwerk","axe","trollWarlord","mirana","luna","pudge"];
 for(const [actor,key]of roster.slice(0,players).entries()){
  assert(match.apply({actor,sequence:1,frame:1,type:"pick",arg:heroes.indexOf(key)}));
 }
 match.advance(4);
 assert.equal(match.players.filter(Boolean).length,players);
 assert.equal(match.wave,1);
 capture("wave-"+players,match);
 if(players===10){
  for(const hero of match.players){
   assert(match.apply({actor:hero.actor,sequence:2,frame:match.frame+1,type:"move",x:hero.team?3800:-3800,y:hero.team?4100:-4100}));
  }
  match.advance(80);
  capture("moving-10",match);
 }
}
process.stdout.write(JSON.stringify({script:bundle.outputFiles[0].text,vision:data.vision,samples}));
