import assert from 'node:assert/strict';
import { radarGeometry, radarPoint } from '../web/radar.ts';

const normal=radarGeometry(128,64,128,64,1);
assert.deepEqual(normal,{sx:0,sy:0,sw:256,sh:128,x:0,y:28,width:146,height:73});
assert.deepEqual(radarPoint(normal,0,28),{x:0,y:0});
assert.deepEqual(radarPoint(normal,145,100),{x:255,y:127});
assert.deepEqual(radarPoint(normal,73,64),{x:128,y:64});
for(const [x,y] of [[-1,28],[146,28],[0,27],[0,101]])assert.equal(radarPoint(normal,x,y),undefined);
const zoomed=radarGeometry(128,64,128,64,2);
assert.deepEqual(zoomed,{sx:64,sy:32,sw:128,sh:64,x:0,y:28,width:146,height:73});
assert.deepEqual(radarPoint(zoomed,0,28),{x:64,y:32});
assert.deepEqual(radarPoint(zoomed,145,100),{x:191,y:95});
assert.equal(radarGeometry(128,64,-1,-1,2).sx,0);
assert.equal(radarGeometry(128,64,9999,9999,2).sx,128);
const tall=radarGeometry(64,128,64,128,1);
assert.equal(tall.height,130);
assert.ok(tall.width<146);
for(const args of [[0,64,0,0,1],[129,64,0,0,1],[128,0,0,0,1],[128,64,0,0,0],[128,64,0,0,3]])assert.throws(()=>radarGeometry(...args));
