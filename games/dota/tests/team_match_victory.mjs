import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/team-seats/full-match/",base);await mkdir(out,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),playerTeams=[0,0,0,0,0,1,1,1,1,1],keys=["sven","crystalMaiden","juggernaut","dazzle","warlock","sniper","lion","shadowShaman","lina","axe"],match=new DotaMatch(grid,data,"duel",{playerTeams}),operations=[],counts={},buildings=[],report={passed:false,scope:"Real original-map five-versus-five ordinary AI commands to Ancient victory, sampled peer replay and restart",accelerated:true,ruleVersion,maxOperationBytes:0,replayedFrames:0};
await writeFile(new URL("victory.json",out),JSON.stringify(report));
let peer=null,last=0;
function send(op){const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});assert(match.apply(decodeOperation(bytes)));if(peer)assert(peer.apply(decodeOperation(bytes)));report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);operations.push(Buffer.from(bytes));}
try{
 for(const [actor,key]of keys.entries()){send({actor,type:"pick",arg:heroes.indexOf(key)});match.advance();}
 while(match.phase!=="ended"&&match.frame<108000){
  if(match.frame%6000===0&&report.replayedFrames<600){peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());}
  if(match.frame%10===0)for(let actor=0;actor<10;actor++){const op=computerOrder(match,actor);if(op)send(op);}
  match.advance();if(peer){peer.advance();assert.equal(peer.checksum(),match.checksum());report.replayedFrames++;if(report.replayedFrames%200===0)peer=null;}
  for(const event of match.events)if(event.n>last){last=event.n;counts[event.kind]=(counts[event.kind]??0)+1;if(event.kind==="death"&&match.units.get(event.target)?.kind==="structure")buildings.push({frame:match.frame,id:match.units.get(event.target).key});}
  if(match.frame%6000===0){const progress={minutes:Math.floor(match.frame/1200),units:match.units.size,buildings:buildings.length,heroes:match.players.map(hero=>({actor:hero.actor,team:hero.team,key:hero.key,level:hero.level,kills:hero.kills,deaths:hero.deaths,x:Math.round(hero.x/256),y:Math.round(hero.y/256)}))};await writeFile(new URL("last-checkpoint.json",out),JSON.stringify(match.checkpoint()));console.log(JSON.stringify(progress));}
 }
 assert.equal(match.phase,"ended","Five-versus-five must reach a destroyed Ancient through ordinary operations");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));assert(counts.cast>10&&counts.level>10&&buildings.length>=6);assert(report.replayedFrames>=200);assert(report.maxOperationBytes<=20);
 Object.assign(report,{winnerFaction:match.winner,winningActors:match.players.filter(hero=>hero.team===match.winner).map(hero=>hero.actor),gameSeconds:match.frame/20,waves:match.wave,heroes:match.players.map(hero=>({actor:hero.actor,team:hero.team,key:hero.key,level:hero.level,kills:hero.kills,deaths:hero.deaths,lastHits:hero.lastHits})),buildings,counts,operations:operations.length,inputBytes:operations.reduce((sum,body)=>sum+body.length,0),checksum:match.checksum()});
 await writeFile(new URL("winning-checkpoint.json",out),JSON.stringify(match.checkpoint()));await writeFile(new URL("winning-operations.bin",out),Buffer.concat(operations));peer=null;send({actor:0,type:"restart"});match.advance();assert.equal(match.phase,"picking");assert.deepEqual(match.playerTeams,playerTeams);for(const [actor,key]of keys.entries()){send({actor,type:"pick",arg:heroes.indexOf(key)});match.advance();}assert.equal(match.phase,"playing");assert.equal(match.players.length,10);assert.equal(match.wave,1);report.restarted=true;report.passed=true;
}finally{await writeFile(new URL("victory.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
