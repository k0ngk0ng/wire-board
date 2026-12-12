import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {DotaMatch} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {worldPoint} from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {applyBlind,blindMissBasisPoints} from "../shared/blind.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/keeper-of-the-light/",base);
await mkdir(out,{recursive:true});
const report={passed:false,nativeRuntimeObserved:false,scope:"Real Sven attack with supplied A10W status and forced native random words",boundaries:[],replayFrames:0};
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
function send(match,actor,type,fields){
  const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  assert(match.apply(decodeOperation(packet)));
}
function installWord(match){
  const original=match.random;
  match.random=function(min,max){
    const word=original.call(this,min,max);
    if(min!==0||max!==4294967295)return word;
    const fixture=this.hero(0).skillState.blindWord;
    fixture.draws++;
    return fixture.draw;
  };
}
try {
  for(const draw of [6702497,6702498,6702499]){
    const match=new DotaMatch(grid,data,"duel");
    for(const [actor,key] of ["sven","sniper"].entries()){
      send(match,actor,"pick",{arg:heroes.indexOf(key)});
      match.advance();
    }
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const [hero,target]=match.players;
    for(const unit of [hero,target])Object.assign(unit,worldPoint(-960+unit.actor*80,832),{level:16,points:0,gold:0,idleAggro:false,order:{type:"hold"}});
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    const hp=target.hp;
    const options={ability:"A10W",source:target.id,missBasisPoints:8000};
    assert(!applyBlind(match,hero,4000,"B09K",{...options,missBasisPoints:7999}));
    assert(applyBlind(match,hero,4000,"B09K",options),"A10W 0.8 must be accepted");
    assert.equal(blindMissBasisPoints(match,hero),8000);
    hero.skillState.blindWord={draw,draws:0};
    send(match,0,"attack",{target:target.id});
    const peer=new DotaMatch(grid,data,"duel");
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    for(const game of [match,peer])installWord(game);
    for(let n=0;n<35&&hero.skillState.blindWord.draws===0;n++){
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum());
      report.replayFrames++;
    }
    assert.equal(hero.skillState.blindWord.draws,1);
    const miss=match.events.some(e=>e.kind==="miss"&&e.source===hero.id&&e.reason==="blind");
    assert.equal(miss,draw<6702498);
    assert.equal(target.hp===hp,miss);
    report.boundaries.push({draw,miss,draws:hero.skillState.blindWord.draws,amount:hp-target.hp});
  }
  report.passed=true;
}finally{
  await writeFile(new URL("blind-match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
