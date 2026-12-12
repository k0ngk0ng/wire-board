import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {abilityRank,spellCommands,spellTarget}from "../shared/ability-commands.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/rubick/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Dynamic auxiliary mapping with the registered Sven and real A190 and A01F data",cases:[]};
const kit=heroKit("sven"),previous=kit.target;
try{
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  const slot={command:6,abilityId:"A1WH",rankSlot:3,cooldownSlot:6,fixedRank:1};
  data.heroes.sven.auxiliaryAbilities=[slot];
  const serialized=JSON.stringify(data.heroes.sven);
  kit.auxiliaryCommands=(match,hero,initial)=>hero.skillState?.mapped??initial;
  kit.target=(command,match,hero)=>command===6&&match?.hero(hero?.actor)===hero?"unit":previous(command);
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key] of ["sven","sniper"].entries()){
    const bytes=encodeOperation({actor,type:"pick",sequence:1,frame:match.frame+1,arg:heroes.indexOf(key)});
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
  }
  const hero=match.hero(0);
  assert.equal(hero.cooldowns.length,7);
  assert.deepEqual(spellCommands(match,hero).at(-1),slot);
  hero.skillState.mapped=[{...slot,abilityId:"A190",fixedRank:3}];
  assert.equal(abilityRank(match,hero,6),3);
  assert.equal(match.rank(hero,6).rank,3);
  assert.equal(spellTarget(match,hero,6),"unit");
  assert.equal(spellTarget(match,hero,0),"unit");
  assert.equal(spellTarget(match,hero,1),"passive");
  report.cases.push("Static command reserve, dynamic rank and unit target from actor context");
  hero.cooldowns[6]=match.frame+40;
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  assert.equal(abilityRank(peer,peer.hero(0),6),3);
  assert.equal(spellTarget(peer,peer.hero(0),6),"unit");
  for(let i=0;i<42;i++){
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum());
  }
  assert.equal(peer.hero(0).cooldowns[6],hero.cooldowns[6]);
  hero.skillState.mapped=[{...slot,abilityId:"A01F",fixedRank:2}];
  assert.equal(spellTarget(match,hero,6),"point");
  assert.equal(abilityRank(match,hero,6),2);
  assert.equal(abilityRank(peer,peer.hero(0),6),3);
  assert.equal(JSON.stringify(data.heroes.sven),serialized);
  report.cases.push("JSON restoration, 42 continued checksums and independent point replacement");
  for(const invalid of [[slot,slot],[{...slot,command:4}],[{...slot,abilityId:"XXXX"}],[{...slot,fixedRank:0}],[{...slot,fixedRank:100}],[{...slot,cooldownSlot:32}],[{...slot,rankSlot:4}]]){
    hero.skillState.mapped=invalid;
    assert.throws(()=>spellCommands(match,hero),/ability|slot|rank|mapping/i);
  }
  hero.skillState.mapped=[];
  assert.equal(spellCommands(match,hero).length,4);
  report.cases.push("Invalid and duplicate dynamic command rejection and removal");
  report.passed=true;
}finally{
  kit.target=previous;
  delete kit.auxiliaryCommands;
  await writeFile(new URL("commands.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
