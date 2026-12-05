import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NativeWorld } from '../web/runtime.ts';
import { OriginalAudio } from '../web/audio.ts';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/client-audio');
mkdirSync(output, {recursive:true});
const require = createRequire(resolve(root, 'web/package.json'));
const {unzipSync} = require('fflate');
const manifest = JSON.parse(readFileSync(resolve(root, 'games/redalert/build/runtime-manifest.json'), 'utf8'));
const archive = unzipSync(new Uint8Array(readFileSync(resolve(root, 'games/redalert/assets/public', manifest.files.audio.file))));
const clips = JSON.parse(new TextDecoder().decode(archive['metadata.json'])).clips;
const sounds = new Map(clips.map(clip=>[clip.name,{bytes:archive[clip.file],durationMS:clip.durationMS}]));
const prepared = [], played = [];
let active = 0, maximum = 0, stopped = 0;
const port = {
  async prepare(sources) { assert.equal(sources.length,1);assert.ok(sources[0].startsWith('data:audio/flac;base64,'));active++;maximum=Math.max(maximum,active);const bytes=new Uint8Array(await (await fetch(sources[0])).arrayBuffer());assert.equal(new TextDecoder().decode(bytes.subarray(0,4)),'fLaC');prepared.push(sources[0]);active--;return true; },
  async transient(key,sources,options) { assert.ok(prepared.includes(sources[0]));played.push({key,sources,options});return true; },
  stop() {stopped++;}
};
const audio = await OriginalAudio.create(sounds,port,'fixture',new AbortController().signal);
assert.equal(prepared.length,311);
assert.ok(maximum<=4);
const program = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/world-build/core/world.wasm')));
const files = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(root,'.local/redalert/verification/rules-data/resources/rules.zip'))))));
const initial = new Uint8Array(readFileSync(resolve(root,'.local/redalert/verification/lockstep/initial-browser.bin')));
const world = await NativeWorld.create(program,files,initial);
const reference = JSON.parse(readFileSync(resolve(root,'.local/redalert/verification/lockstep/go-replay.json'),'utf8'));
audio.sync(world.audio(0),world.frame);
let commands = 0, duplicates = 0;
for(let frame=1;frame<=1000;frame++) {
  for(const operation of reference.operations.filter(operation=>operation.frame===frame)) {world.action(operation.actor,operation.action);commands++;}
  world.advance();
  const feed=world.audio(0);
  audio.update(feed,world.frame,true);
  const before=played.length;
  audio.update(feed,world.frame,true);audio.update({...feed,events:feed.events.map(event=>({...event,sequence:event.sequence+1000}))},world.frame,true);
  assert.equal(played.length,before,'duplicate or renumbered rollback events replayed');
  duplicates+=feed.events.length;
}
assert.ok(played.length>0,'original rules produced no playable events');
const beforePause=played.length;
const sound=clips[0].name;
const event={sequence:1,frame:1001,kind:1,player:1,name:sound.toLowerCase(),x:-1,y:-1,priority:20};
audio.update({cursor:1,events:[event]},1001,false);
audio.update({cursor:1,events:[event]},1001,true);
assert.equal(played.length,beforePause,'hidden-page audio was replayed');
audio.update({cursor:2,events:[{...event,frame:1002}]},1002,true);
assert.equal(played.length,beforePause+1,'case-insensitive native source was not found');
audio.update({cursor:2,events:[{...event,frame:1002}]},1010,true);
assert.equal(played.length,beforePause+1,'old voice replayed');
assert.ok(audio.retained<=256*181);
audio.close();
assert.ok(stopped>0);
const closedPlays=played.length;audio.update({cursor:3,events:[{...event,frame:1011}]},1011,true);assert.equal(played.length,closedPlays);assert.equal(audio.retained,0);
await assert.rejects(()=>OriginalAudio.create(sounds,port,'cancelled',AbortSignal.abort()));
const rejected = await OriginalAudio.create(sounds,{...port,prepare:async()=>{throw new Error('decoder unavailable');}},'failed-preparation',new AbortController().signal);
rejected.update({cursor:1,events:[event]},1001,true);rejected.close();
writeFileSync(resolve(output,'result.json'),JSON.stringify({passed:true,prepared:prepared.length,preparationConcurrency:maximum,actualRulesFrames:1000,commands,played:played.length,duplicateEventsSuppressed:duplicates,rollbackRenumbering:true,hiddenEventsSkipped:true,disposedOnClose:true,prepareFailureNonfatal:true},null,2)+'\n');
