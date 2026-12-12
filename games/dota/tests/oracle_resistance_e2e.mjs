import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {DotaMatch} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {isMagicImmune,spellDamageTakenBasisPoints} from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/oracle/",base);
await mkdir(out,{recursive:true});
const report={passed:false,nativeRuntimeObserved:false,cases:[],replayFrames:0};
try{
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
  const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key] of ["sven","sniper"].entries()){
    const bytes=encodeOperation({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1});
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
  }
  const [hero,target]=match.players;
  const amount=()=>spellDamageTakenBasisPoints(match,target);
  const lease={source:hero.id,ability:"A2T4",until:match.frame+6,damageTakenBasisPoints:0};
  assert.equal(amount(),10000);
  target.skillState.spellResistances=[lease];
  assert.equal(amount(),10000);
  target.skillState.buffs=["A2T4"];
  assert(!isMagicImmune(match,target));
  assert.equal(amount(),0);
  assert.equal(match.damage(hero,target,10000,"magic"),0);
  assert.equal(match.damage(hero,target,500,"pure"),500);
  report.cases.push("status-bound zero spell damage without magic immunity or pure damage protection");
  target.skillState.spellResistances=[{...lease,damageTakenBasisPoints:5000},{...lease,damageTakenBasisPoints:8000}];
  target.skillState.spellDamageModifiers=[{source:hero.id,ability:"test",until:match.frame+3,damageTakenBasisPoints:13000}];
  assert.equal(amount(),6500);
  const item=Object.values(data.itemCatalog).find(value=>value.passives?.some(entry=>entry.type==="magicResistance"&&entry.damageTakenBasisPoints>0));
  assert(item);
  target.inventory[0]=match.itemRules.newEntry(item.id,0);
  const itemFactor=item.passives.find(entry=>entry.type==="magicResistance").damageTakenBasisPoints;
  assert.equal(amount(),Math.floor(Math.floor(itemFactor/2)*13/10));
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  for(let index=1;index<=6;index++){
    match.advance();
    peer.advance();
    assert.equal(match.checksum(),peer.checksum());
    report.replayFrames++;
    if(index===3)assert.equal(amount(),Math.floor(itemFactor/2));
  }
  assert.equal(amount(),itemFactor);
  report.cases.push("strongest intrinsic, item reduction, amplification, independently expiring timers and replay");
  for(const invalid of [{until:1.5},{until:-1},{ability:""},{damageTakenBasisPoints:-1},{damageTakenBasisPoints:10001},{damageTakenBasisPoints:0.5}]){
    target.skillState.spellResistances=[{...lease,until:match.frame+5,...invalid}];
    assert.throws(amount);
  }
  delete target.skillState.spellResistances;
  assert.equal(amount(),itemFactor);
  report.cases.push("invalid status inputs, removed status and unchanged original damage path");
  report.passed=true;
}finally{
  await writeFile(new URL("resistance.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
