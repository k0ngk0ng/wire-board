import assert from "node:assert/strict";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";

for(const [milliseconds,frames]of [[0,0],[1,1],[49,1],[50,1],[51,2],[2000,40]])assert.equal(ticks(milliseconds),frames);
assert.deepEqual(worldPoint(0,0),{x:0,y:0});
assert.deepEqual(worldPoint(-1.5,1.25),{x:-384,y:320});
assert.deepEqual(worldPoint(8191,-8192),{x:2096896,y:-2097152});
console.log(JSON.stringify({passed:true,cases:9,frameMs:50,coordinateScale:256}));
