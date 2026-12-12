import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {DotaMatch} from "../shared/match.mjs";
import {heroes} from "../shared/combat-rules.mjs";
import {worldPoint} from "../shared/simulation-units.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/disruptor/", base);
await mkdir(out, {recursive:true});
const report = {passed:false, scope:"Active item command admission under the shared item-mute field, separate from Static Storm delivery", cases:[]};
try {
  const data = JSON.parse(await readFile(new URL("assets/combat.json",base)));
  const manifest = JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid = new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  for (const [type, item, args] of [["use","I0B1",{}],["useTarget","I09M",{target:2}],["usePoint","I04H",{x:-750,y:832}]]) {
    const match = new DotaMatch(grid,data,"duel");
    for (const [actor,key] of [[0,"sven"],[1,"sniper"]]) {
      assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));
      match.advance();
    }
    const hero = match.hero(0), victim = match.hero(1);
    Object.assign(hero,worldPoint(-960,832),{level:16,order:{type:"hold"},idleAggro:false});
    Object.assign(victim,worldPoint(-760,832),{order:{type:"hold"},idleAggro:false});
    match.updateVitals(hero);
    hero.hp = hero.maxHp - 200;
    hero.mana = hero.maxMana;
    hero.inventory[0] = match.itemRules.newEntry(item,0);
    match.syncInventory(hero);
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    const op = decodeOperation(encodeOperation({type,actor:0,sequence:2,frame:match.frame+1,arg:0,...args}));
    const peer = new DotaMatch(grid,data,"duel");
    peer.restore(match.checkpoint());
    assert(peer.command(op), type + " should be accepted unmuted");
    hero.skillState.itemMuteUntil = match.frame + 3;
    assert.equal(match.command(op),false,type + " must fail when itemMuteUntil is active");
    assert(match.command({...op, queue:true}));
    match.advance();
    assert(match.events.some(event => event.kind === "queuedOrderRejected" && event.type === type));
    assert.equal(hero.inventory[0]?.id,item);
    match.advance();
    assert.equal(match.command(op),false);
    match.advance();
    assert(match.command(op),type + " must be accepted on expiry");
    report.cases.push(type);
  }
  report.passed = true;
} finally {
  await writeFile(new URL("mute.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
