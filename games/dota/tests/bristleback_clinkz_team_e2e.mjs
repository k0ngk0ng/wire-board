import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {DotaMatch,ruleVersion} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {heroKit} from "../shared/hero-kits/registry.mjs";
import {fixed} from "../shared/navigation.mjs";
import {isInvisible} from "../shared/detection.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {loadCandidate,parseCandidate} from "./bristleback_clinkz_candidate.mjs";

const out=new URL("../../../.local/dota/validation/bristleback/registered/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,nativeRuntimeObserved:false,cases:[],replayedFrames:0,maxOperationBytes:0,operations:[]};
try{
 const options=parseCandidate();
 assert(!options.isolated,"Team verification requires registered heroes");
 const {data,grid,input}=await loadCandidate(options,["bristleback","clinkz"],heroes);
 report.inputs=input;
 const playerTeams=[0,1,0,1,0,1,0,1,0,1];
 const roster=["sven","sniper","bristleback","lich","zeus","axe","lina","clinkz","lion","juggernaut"];
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams});
 const match=create();
 let peer;
 function send(actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  assert(bytes.byteLength<=20);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  report.operations.push({actor,type,bytes:bytes.byteLength,frame:match.frame+1});
  for(const side of peer?[match,peer]:[match])assert(side.apply(decodeOperation(bytes)));
 }
 function advance(frames=1){
  for(let i=0;i<frames;i++){
   match.advance();
   if(peer){
    peer.advance();
    assert.equal(match.checksum(),peer.checksum(),"diverged at frame "+match.frame);
    report.replayedFrames++;
   }
  }
 }
 function until(test){
  for(let i=0;i<100&&!test();i++)advance();
  assert(test(),"missing transition at frame "+match.frame);
 }
 function restore(){
  peer=create();
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
 }
 for(const [actor,key] of roster.entries())send(actor,"pick",{arg:heroes.indexOf(key)});
 advance();
 assert.equal(match.phase,"playing");
 assert.deepEqual(match.players.map(unit=>unit.key),roster);
 const back=match.hero(2),archer=match.hero(7);
 assert.deepEqual([back.team,archer.team,back.playerColor,archer.playerColor],[0,1,2,10]);
 for(const hero of [back,archer]){
  match.giveExperience(hero,data.rules.heroExperienceThresholds[14]);
  assert.equal(hero.level,16);
  assert(!match.canCast(hero,0,hero===back?archer:null));
 }
 for(const slots of [4,4,4,3].entries()){
  const [arg,count]=slots;
  for(let n=0;n<count;n++){
   send(back.actor,"learn",{arg});
   send(archer.actor,"learn",{arg});
   advance();
  }
 }
 for(const hero of [back,archer])assert.deepEqual(hero.skills,[4,4,4,3]);
 assert.equal(match.units.get(back.skillState.bristleback.warProxy).ownerActor,2);
 assert(!match.canCast(back,2));
 assert(!match.canCast(back,3));
 report.cases.push("ten real picks, independent players, both complete learned skill sets and passive slots");
 function position(){
  assert(match.transport(back,-960*fixed,832*fixed));
  assert(match.transport(archer,-650*fixed,832*fixed));
  for(const hero of [back,archer])hero.idleAggro=false;
  match.unitBodies.invalidate();
  match.vision.update(match,true);
 }
 position();
 assert(match.canCast(back,0,archer));
 send(back.actor,"cast",{arg:0,target:archer.id});
 until(()=>back.skillState.bristleback.gooShots.length===1);
 const shot=back.skillState.bristleback.gooShots[0];
 assert.equal(match.units.get(shot.source).ownerActor,archer.actor);
 restore();
 until(()=>archer.skillState?.bristlebackGoo?.rank===13);
 assert.equal(archer.skillState.bristlebackGoo.sourcePlayer,7);
 assert.equal(back.skillState.bristleback.warCount,1);
 assert(!match.hero(0).skillState?.buffs?.includes("B04M"));
 report.cases.push("Goo projectile restore, target-owner carrier, Warpath stays on its owner");
 send(archer.actor,"cast",{arg:2});
 until(()=>Boolean(archer.skillState.clinkz?.wind));
 const deadline=archer.skillState.clinkz.wind.fadeAt;
 advance(deadline-match.frame-1);
 assert(!isInvisible(match,archer));
 restore();
 advance();
 assert(isInvisible(match,archer));
 assert(!match.visibleTo(back.team,archer));
 assert(match.visibleTo(archer.team,archer));
 assert(match.unitBodies.standable(back,archer.x,archer.y));
 until(()=>match.frame>=back.cooldowns[0]);
 assert(!match.canCast(back,0,archer));
 const tower=match.structures.find(unit=>unit.team===back.team&&unit.role==="tower"&&match.blueprint(unit).trueSightRadius===900);
 assert(tower);
 peer=null;
 assert(match.transport(archer,tower.x+300*fixed,tower.y));
 match.vision.update(match,true);
 assert(match.visibleTo(back.team,archer));
 assert(isInvisible(match,archer));
 position();
 assert(!match.visibleTo(back.team,archer));
 report.cases.push("Wind Walk between factions, exact fade, tower detection, collision and hidden target rejection");
 back.facing=Math.round(Math.PI*1000);
 back.idleAggro=false;
 restore();
 send(archer.actor,"autocastOn",{arg:1});
 advance();
 assert(archer.skillState.clinkz.autocast);
 send(archer.actor,"attack",{target:back.id});
 until(()=>match.effects.some(hit=>hit.source===archer.id&&hit.clinkzArrow));
 assert(!isInvisible(match,archer));
 assert(match.visibleTo(back.team,archer));
 send(archer.actor,"stop");
 restore();
 until(()=>back.skillState.bristleback.rearAccumulationBits>0);
 assert.equal(match.units.get(shot.source).ownerActor,7);
 assert(!match.unitBodies.standable(back,archer.x,archer.y));
 assert.equal(heroKit("bristleback").aiOrder(match,back,archer).actor,back.actor);
 report.cases.push("automatic Searing Arrows break concealment, hit rear armor and restore mid-flight");
 report.finalChecksum=match.checksum();
 report.passed=true;
}catch(error){report.failure=error.message;throw error;}
finally{await writeFile(new URL("team.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify({passed:report.passed,cases:report.cases,replayedFrames:report.replayedFrames}));
