import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const temporary = path.join(root, ".local/yuyuhakusho/effect-mixer/unit-temporary");
await mkdir(temporary, { recursive: true });
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
await require("esbuild").build({ entryPoints: [path.join(root, "games/yuyuhakusho/web/audio.ts")], outfile: path.join(temporary, "adapter.mjs"), bundle: true, format: "esm", legalComments: "none" });
const { MatchAudio } = await import(pathToFileURL(path.join(temporary, "adapter.mjs")));
await rm(temporary, { recursive: true, force: true });

function setup(t) {
  const previous = new Map(["document", "window"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const document = new EventTarget();
  document.hidden = false;
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  const calls = [];
  const port = {
    transient: (lane, sources, options) => { calls.push({ lane, sources, options }); return Promise.resolve(true); },
    music: () => Promise.resolve(true),
    stop() {},
  };
  const audio = new MatchAudio(port, "/fixture", "epoch", 0);
  audio.sync({ phase: "playing", options: { arena: 0 } }, undefined, true, true, false);
  t.after(() => {
    audio.dispose();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return { audio, calls };
}

test("combat requests bounded transient lanes with unique event identities", t => {
  const { audio, calls } = setup(t);
  for (let frame = 1; frame <= 80; frame++) audio.consume({ frame: String(frame), paused: false }, [0x77, 0x7b]);
  assert.equal(calls.length, 160);
  assert.equal(new Set(calls.map(call => call.lane)).size, 8);
  assert.equal(new Set(calls.map(call => call.options.playbackID)).size, 160);
  assert.match(calls[0].sources[0], /\/77\.flac$/);
});

test("corrections, mute and recovery do not replay old combat sounds", t => {
  const { audio, calls } = setup(t);
  audio.consume({ frame: "10", paused: false }, [0x77]);
  audio.consume({ frame: "10", paused: false }, [0x77]);
  audio.consume({ frame: "9", paused: false }, [0x77]);
  audio.suspend();
  audio.consume({ frame: "11", paused: false }, [0x77]);
  audio.discardThrough("20");
  audio.sync({ phase: "playing", options: { arena: 0 } }, undefined, true, true, false);
  audio.consume({ frame: "20", paused: false }, [0x77]);
  audio.consume({ frame: "21", paused: false }, [0x77]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.options.playbackID), ["epoch:10:0:119", "epoch:21:0:119"]);
});

test("live confirmation delivers missing cries once and keeps simultaneous hits", t => {
  const { audio, calls } = setup(t);
  audio.consume({ frame: "9", paused: false }, []);
  audio.consume({ frame: "10", paused: false }, [0x77]);
  audio.consume({ frame: "12", paused: false }, []);
  const confirm = (frame, codes) => audio.consume({ frame, paused: false, confirmed: true }, codes);
  confirm("9", [0x37]);
  confirm("10", [0x37, 0x77, 0x77]);
  confirm("10", [0x37, 0x77, 0x77]);
  assert.deepEqual(calls.map(c => c.sources[0].split("/").at(-1)), ["77.flac", "37.flac", "37.flac", "77.flac"]);
  audio.suspend();
  audio.consume({ frame: "13", paused: false }, []);
  audio.sync({ phase: "playing", options: { arena: 0 } }, undefined, true, true, false);
  confirm("12", [0x37]);
  confirm("13", [0x37]);
  audio.discardThrough("19");
  confirm("18", [0x37]);
  confirm("20", [0x37]);
  assert.equal(calls.length, 5);
  assert.equal(calls.at(-1).options.playbackID, "epoch:20:0:55");
});

test("Yomi calls and effects keep their own resident clips even next to Sensui", t => {
  const {audio,calls}=setup(t);
  const skills=["name","victory","strike","hurt","defeat","listen","counter","ring","seal","detonate","eclipse","fall","wall","absorb","sweep","light"];
  const requests=[...skills.map((_,index)=>256+index),0x71];
  audio.consume({frame:"31",paused:false},requests);
  audio.consume({frame:"31",paused:false,confirmed:true},requests);
  assert.equal(calls.length,requests.length);
  for (const [i,name] of skills.entries())
    assert.deepEqual(calls[i].sources,["/fixture/yuyuhakusho/yomi/"+name+".flac"]);
  assert.match(calls.at(-1).sources[0],/71\.flac$/);
});
