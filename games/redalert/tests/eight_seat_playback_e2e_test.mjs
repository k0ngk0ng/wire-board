import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { LocalClient, mergeStreamData, ResyncRequired } from '../web/client.ts';
import { NativeWorld } from '../web/runtime.ts';

const root = resolve(import.meta.dirname, '../../..');
const directory = resolve(root, '.local/redalert/verification');
const output = resolve(directory, 'eight-seat-playback');
mkdirSync(output, { recursive: true });
const { unzipSync } = createRequire(resolve(root, 'web/package.json'))('fflate');
const program = new Uint8Array(readFileSync(resolve(directory, 'world-build/core/world.wasm')));
const files = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(directory, 'rules-data/resources/rules.zip'))))));
const initial = new Uint8Array(readFileSync(resolve(directory, 'lockstep/initial-browser.bin')));
const open = () => NativeWorld.create(program, files, initial);
const epoch = '0123456789abcdef';
const first = { e: epoch, a: 0, f: 0, r: 0, s: 0, l: 255, t: 60 };
const authority = await open();
const units = Array.from({ length: 8 }, (item, seat) => authority.view(seat).objects.find(o => o.owner === seat + 12 && o.name === 'MCV'));
assert.ok(units.every(Boolean));
const events = [];
const tape = [];
let last = 0, sequence = 0, applied = 0, rejected = 0;
let commands = [], acknowledgeAt = 0;
const digests = new Map();
const local = units[0];
const identity = object => [[object.type, object.id]];
for (let f = 1; f <= 840; f++) {
  const issue = f >= 121 && f < 761 && (f - 121) % 32 === 0;
  if (issue) {
    sequence++;
    acknowledgeAt = f + 3;
    const action = { kind: 'command', units: identity(local), x: local.centerX + (sequence % 2 ? 120 : -120), y: local.centerY + 48 };
    const us = Math.round((f - 1) * 1000000 / 60) + 22000;
    events.push({ us, action });
    events.push({ us, packet: { ...first, f: f - 1, r: sequence, s: applied, x: rejected, c: commands } });
    last = f - 1;
    commands = [];
    if (sequence === 9) rejected = sequence;
    else {
      applied = sequence;
      authority.action(0, action);
      commands.push([f, 0, sequence, 1, 0, 0, action.x, action.y, 0, 0, 1, local.type, local.id]);
    }
  }
  for (let seat = 1; seat < 8; seat++) {
    if ((f + seat * 3) % 30 !== 0 && !(seat === 1 && f === 3)) continue;
    const unit = units[seat];
    authority.action(seat, { kind: 'guard', units: identity(unit) });
    commands.push([f, seat, f, 11, 0, 0, 0, 0, 0, 0, 1, unit.type, unit.id]);
  }
  assert.ok(authority.advance());
  if (f % 60 === 0) digests.set(f, authority.crc().toString(16).padStart(8, '0'));
  const object = authority.view(0, true).objects.find(o => o.owner === 12 && o.id === local.id && o.type === local.type);
  tape[f] = [object.centerX, object.centerY];
  if (f % 4 !== 0 || f - last < 12 && f !== acknowledgeAt) continue;
  const hf = Math.floor((f - 12) / 60) * 60;
  events.push({ us: Math.ceil(f * 1000000 / 60), packet: { ...first, f, r: sequence, s: applied, x: rejected, c: commands, ...(digests.has(hf) ? { hf, h: digests.get(hf) } : {}) } });
  commands = [];
  last = f;
}
events.push({ us: 14001000, packet: { ...first, f: 840, r: sequence, s: applied, x: rejected, c: commands, hf: 840, h: digests.get(840) } });
const run = async (rate, early) => {
  const packets = structuredClone(events);
  if (early) {
    const c = packets[0].packet.c.filter(row => row[0] <= 4);
    packets[0].packet.c = packets[0].packet.c.filter(row => row[0] > 4);
    packets.unshift({ us: 67000, packet: { ...first, f: 4, c } });
  }
  if (early) {
    for (const event of packets) {
      event.us += 42000;
      if (event.us >= 6600000) event.us += 38000;
    }
  }
  const world = await open();
  const sent = [];
  let changes = 0;
  const client = new LocalClient(world, 0, epoch, () => { changes++; }, async input => { sent.push(input); }, 0);
  let stream = first;
  client.accept(stream, 0);
  client.resetClock(0);
  client.select(identity(local));
  const intervals = [];
  let next = 0, previous = 0, changedAt = 0, maxJump = 0, backwards = 0, updates = 0, moved = 0;
  let position;
  const trajectory = [];
  let started = false;
  for (let tick = 1; tick <= 15 * rate; tick++) {
    const us = Math.round(tick * 1000000 / rate);
    while (next < packets.length && packets[next].us <= us) {
      const { us: at, packet, action } = packets[next++];
      if (action) {
        const before = changes;
        client.submit(action, at / 1000);
        assert.ok(changes > before && client.pendingCount > 0);
        assert.ok(world.frame > client.confirmedFrame && world.frame <= client.confirmedFrame + 12);
      } else {
        stream = mergeStreamData(stream, packet);
        const before = client.rollbackCount;
        client.accept(stream, at / 1000);
        client.accept(stream, at / 1000);
        if (packet.r > Math.max(packet.s, packet.x ?? 0)) assert.equal(client.rollbackCount, before);
      }
    }
    client.step(us / 1000);
    const view = client.getView();
    const unit = view.objects.find(o => o.owner === 12 && o.type === local.type && o.id === local.id && o.sub === 0);
    assert.ok(unit?.selected);
    if (started && us < 12667000) {
      assert.ok(view.frame >= previous && view.frame - previous <= 3);
      assert.ok(us - changedAt < 100000, 'first batch caused a pause during playback at ' + us);
    }
    if (view.frame !== previous) started = true;
    if (us >= 2000000 && us < 12667000) {
      if (view.frame !== previous) {
        intervals.push(us - changedAt);
        updates++;
      }
      backwards += Number(view.frame < previous);
      maxJump = Math.max(maxJump, view.frame - previous);
      if (position && (position[0] !== unit.centerX || position[1] !== unit.centerY)) moved++;
    }
    if (view.frame > 0 && view.frame <= 840) trajectory.push([view.frame, unit.centerX, unit.centerY]);
    if (previous !== view.frame) changedAt = us;
    previous = view.frame;
    position = [unit.centerX, unit.centerY];
  }
  assert.equal(sent.length, 20);
  assert.equal(client.pendingCount, 0);
  assert.equal(previous, 840);
  assert.deepEqual(position, tape[840]);
  const sorted = intervals.slice().sort((a,b) => a - b);
  const result = { rate, early, updates, backwards, maxJump, moved, maxGapUS: sorted.at(-1), p95US: sorted[Math.ceil(sorted.length * 95 / 100) - 1], rollbacks: client.rollbackCount, intervals };
  writeFileSync(resolve(output, 'playback-' + rate + (early ? '-early' : '') + '.json'), JSON.stringify(result) + '\n');
  assert.ok(updates >= 587 && result.maxGapUS < 100000 && result.p95US <= 34000 && backwards === 0 && maxJump <= 3, JSON.stringify({ ...result, intervals: undefined }));
  assert.ok(moved >= 60);
  assert.ok(trajectory.filter(([frame,x,y]) => tape[frame][0] === x && tape[frame][1] === y).length > Math.floor(trajectory.length / 2));
  assert.ok(result.rollbacks <= 21);
  assert.equal(client.authoritativeCRC, authority.crc());
  assert.throws(() => client.accept({ ...stream, h: ((authority.crc() ^ 1) >>> 0).toString(16).padStart(8, '0') }, 15001), ResyncRequired);
};
for (const rate of [60, 90, 120]) await run(rate, false);
await run(60, true);

const original = await open();
const copy = original.fork();
const startCRC = original.crc();
assert.ok(copy.advance());
assert.equal(original.frame, 0);
assert.equal(original.crc(), startCRC);
copy.copyFrom(original);
assert.equal(copy.frame, 0);
assert.equal(copy.crc(), startCRC);
assert.throws(() => copy.copyFrom(authority));
assert.throws(() => copy.restoreMemory(original.saveMemory()));
