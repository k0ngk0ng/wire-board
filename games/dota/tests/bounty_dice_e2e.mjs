import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";

const root = new URL("../../../", import.meta.url);
const out = new URL(".local/dota/validation/faction-rewards/dice/", root);
const temp = fileURLToPath(new URL("tmp/", out));
await mkdir(temp, {recursive: true});
const env = {...process.env, HOME:temp, TMPDIR:temp, XDG_CACHE_HOME:temp, XDG_CONFIG_HOME:temp};
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const report = {passed:false, cases:[]};
try {
  const source = String.raw`
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path.cwd()/'games/dota/build'))
from bounty_table import build_bounty_table
combat = SimpleNamespace(store=SimpleNamespace(root=Path.cwd()))
data = build_bounty_table(combat)
assert type(data) is list and len(data)==256
assert all(type(v) is int for v in data) and sorted(data)==list(range(256))
with patch.object(Path,'read_bytes',return_value=b'unknown'):
    try:
        build_bounty_table(combat)
    except ValueError:
        pass
    else:
        raise AssertionError('Unknown engine version accepted')
print(json.dumps(data))
`;
  const table = JSON.parse(execFileSync("python3", ["-B","-c",source], {cwd:root, env, encoding:"utf8"}));
  const engine = await readFile(new URL(".local/dota/source/Game.dll", root));
  report.engineSha256 = sha(engine);
  assert.equal(report.engineSha256, "6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c");
  for (const site of [0x113de,0x113f1,0x11407,0x1141c]) assert.equal(engine.readUInt32LE(site),0x6f953650);
  assert.deepEqual(table,[...engine.subarray(0x953650,0x953750)]);
  report.tableSha256 = sha(Buffer.from(table));
  assert.equal(report.tableSha256, "ab809fa11d38d2f59a23157edec2c1cea21e74e2ae53b2f1fc0b76c9aaba129f");
  Object.freeze(table);
  report.cases.push("verified-engine-identity-four-table-references-and-unique-permutation");
  const {newBountyState,rollBounty} = await import("../shared/bounty-dice.mjs");
  const seeds = [0,1,2,46,47,48,52,53,54,58,59,60,61,62,0x77617233,0x7fffffff,0x80000000,0xfffffffe,0xffffffff,0x12345678];
  const actions = [
    [37,1,11],[42,1,11],[65,1,15],[17,1,9],[148,2,51],[99,1,51],[100,2,10],[300,2,10],[250,2,10],
    [0,0,0],[100,0,10],[42,1,0],[8,1,1],[150,14,6],[100,11,100],[0,16,63],[0,1,0xffffffff],
  ].map(([base,count,sides]) => Object.freeze({base,count,sides}));
  function words(state) {
    const pair = [state.value,state.offsets];
    assert.deepEqual(Object.keys(state).sort(),["offsets","value"]);
    assert(pair.every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff));
    return pair;
  }
  function play(state, dice) {
    const before = words(state);
    const gold = rollBounty(state,dice,table);
    if (!dice.count || !dice.sides) {
      assert.deepEqual(before,words(state));
      assert.equal(gold,dice.base);
    } else {
      assert(Number.isSafeInteger(gold) && gold >= dice.base+dice.count && gold <= dice.base+dice.count*dice.sides);
      assert.notDeepEqual(before,words(state));
    }
    return [gold,...words(state)];
  }
  const runs = seeds.map(seed => {
    const state = newBountyState(seed,table);
    const start = words(state);
    const untouched = newBountyState(seed,table);
    const log = [];
    let resumed;
    for (const [index,dice] of actions.entries()) {
      if (index === 4) resumed = JSON.parse(JSON.stringify(state));
      const result = play(state,dice);
      log.push(result);
      if (resumed) assert.deepEqual(play(resumed,dice),result);
    }
    assert.deepEqual(words(untouched),start);
    return {seed,start,log};
  });
  report.runsSha256 = sha(JSON.stringify(runs));
  assert.equal(report.runsSha256,"9d4b6c589b51fc8e7c6bd30d050b85ea46594433c1495bb3f4e8bb31d30ef2b3");
  report.vectors = runs.length * actions.length;
  report.cases.push("native-channel-zero-initialization-two-word-state-and-rolls-match-emulated-dll");
  report.cases.push("independent-streams-json-replay-zero-count-zero-sides-and-one-sided-advancement");
  const original = newBountyState(0,table);
  const next = {...original};
  rollBounty(next,{base:0,count:1,sides:1},table);
  const delta = (next.value - original.value) >>> 0;
  for (const draw of [0,1,0x7fffffff,0x80000000,0x80000001,0xfffffffe,0xffffffff]) {
    for (const sides of [1,9,10,11,15,51,100,0x7fffffff,0xffffffff]) {
      const state = {...original,value:(draw-delta)>>>0};
      const gold = rollBounty(state,{base:0,count:1,sides},table);
      assert.equal(state.value,draw);
      assert.equal(gold,1 + Number((BigInt(draw)*BigInt(sides)) >> 32n));
    }
  }
  report.cases.push("unsigned-high-product-with-53-bit-rounding-trap");
  const tower = {base:148,count:2,sides:51};
  const combined = newBountyState(77,table);
  const sequential = {...combined};
  let low = Infinity, high = -Infinity;
  for (let turn = 0; turn < 32768; turn++) {
    const amount = rollBounty(combined,tower,table);
    const first = rollBounty(sequential,{base:0,count:1,sides:51},table);
    const second = rollBounty(sequential,{base:0,count:1,sides:51},table);
    assert.equal(amount,148 + first + second);
    low = Math.min(low,amount);
    high = Math.max(high,amount);
  }
  assert.deepEqual(combined,sequential);
  assert.deepEqual([low,high],[150,250]);
  report.cases.push("two-independent-tower-dice-and-cycle-wraps");
  const unchanged = {...combined};
  for (const dice of [{base:0,count:17,sides:2},{base:0,count:-1,sides:10},{base:0,count:1.5,sides:3},{base:0,count:1,sides:-1}]) {
    assert.throws(()=>rollBounty(combined,dice,table),RangeError);
    assert.deepEqual(combined,unchanged);
  }
  assert.throws(()=>newBountyState(1,table.slice(1)),RangeError);
  assert.throws(()=>rollBounty(combined,tower,[]),RangeError);
  assert.deepEqual(combined,unchanged);
  report.cases.push("unsupported-count-and-invalid-input-fail-before-mutating-state");
  report.passed = true;
} finally {
  await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
