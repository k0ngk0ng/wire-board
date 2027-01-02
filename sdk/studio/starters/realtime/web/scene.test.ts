import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeScene, type NetworkView, type ClientFrame } from "./scene";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function network(frame = 0): NetworkView {
  return { epoch: "race", frame, revision: frame, sequence: 0, applied: 0, canInput: true, finished: false, winners: [], sync: { from: 0, frame, digest: String(frame), events: [] } };
}

class Rules {
  calls: Readonly<Record<string, unknown>>[] = [];
  sequence = 0;
  frame: ClientFrame = { session: 1, frame: 0, revision: 0, needSync: false, view: { epoch: "race", frame: 0, position: [0, 0], buttons: [0, 0], applied: [0, 0], canInput: true, finished: false, winners: [] } };
  request<T>(command: Readonly<Record<string, unknown>>): T {
    this.calls.push(structuredClone(command));
    if (command.op === "sample") assert.equal(command.sequence, ++this.sequence);
    if (command.op === "advance") {
      this.frame = { ...this.frame, frame: Number(command.frame), view: { ...this.frame.view, frame: Number(command.frame), position: [1234, 5678] } };
    }
    if (command.op === "confirm") {
      this.frame.revision = (command.view as NetworkView).frame;
      this.sequence = Math.max(this.sequence, (command.view as NetworkView).sequence);
    }
    return structuredClone(this.frame) as T;
  }
}

function setup(seat = 0) {
  const rules = new Rules();
  const sent: Record<string, unknown>[] = [];
  let loads = 0;
  let resets = 0;
  const scene = new RealtimeScene({
    epoch: "race", seat, rules,
    loadSnapshot: async () => { loads++; return { version: 1, data: { checkpoint: {}, view: network() } }; },
    send: async (input) => { sent.push(input); },
    inputWindow: () => 8,
    onReset: () => { resets++; },
  });
  return { scene, rules, sent, get loads() { return loads; }, get resets() { return resets; } };
}

class RestoredRules extends Rules {
  private restored?: { epoch: string; seat: number };
  request<T>(command: Readonly<Record<string, unknown>>): T {
    if (command.op === "restore") {
      const checkpoint = command.checkpoint as { frame: number; epoch: string; applied: [number, number] };
      const seat = Number(command.seat);
      const floor = command.sequence === undefined ? 0 : Number(command.sequence);
      const sameScope = this.restored?.epoch === checkpoint.epoch && this.restored.seat === seat;
      assert.ok(Number.isSafeInteger(floor) && floor >= 0 && floor < 1 << 30);
      assert.ok(floor === 0 || sameScope);
      this.sequence = Math.max(checkpoint.applied[seat], sameScope ? Math.max(this.sequence, floor) : 0);
      this.restored = { epoch: checkpoint.epoch, seat };
      this.frame = { ...this.frame, frame: checkpoint.frame, revision: checkpoint.frame, needSync: false, view: { ...this.frame.view, epoch: checkpoint.epoch, frame: checkpoint.frame, buttons: [0, 0], applied: [...checkpoint.applied] } };
    }
    if (command.op === "sample") assert.equal(command.sequence, this.sequence + 1);
    return super.request<T>(command);
  }
}

function recoveringScene(options: { epoch?: string; seat?: number; window?: number; sequence?: number; applied?: number; recoveredSequence?: number; recoveredApplied?: number } = {}) {
  const epoch = options.epoch ?? "race";
  const seat = options.seat ?? 0;
  const rules = new RestoredRules();
  const sent: Record<string, unknown>[] = [];
  const pending: { resolve: () => void; reject: (reason: unknown) => void }[] = [];
  const errors: unknown[] = [];
  let loads = 0;
  let clock = 1000;
  const scene = new RealtimeScene({
    epoch, seat, rules,
    now: () => clock,
    loadSnapshot: async () => {
      loads++;
      const applied: [number, number] = [0, 0];
      applied[seat] = loads > 1 ? options.recoveredApplied ?? options.applied ?? 0 : options.applied ?? 0;
      const sequence = loads > 1 ? options.recoveredSequence ?? options.sequence ?? 0 : options.sequence ?? 0;
      return { version: 1, data: { checkpoint: { frame: 0, epoch, applied }, view: { ...network(), epoch, sequence, applied: applied[seat] } } };
    },
    send: (input) => {
      sent.push(input);
      return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
    },
    inputWindow: () => options.window ?? 8,
    onError: (error) => errors.push(error),
  });
  return { scene, rules, sent, pending, errors, get loads() { return loads; }, time(value: number) { clock = value; } };
}

test("same-epoch recovery never reuses an already issued input with a different payload", async () => {
  const state = recoveringScene();
  await state.scene.initialize(1000);
  state.scene.input(1, 1001);
  state.scene.input(0, 1002);
  const original = structuredClone(state.sent);
  assert.deepEqual(original.map(input => input.sequence), [1, 2]);
  state.time(2000);
  await state.scene.initialize(2000);
  state.scene.input(2, 2001);
  assert.deepEqual(state.sent.slice(0, 2), original);
  assert.equal(state.sent.at(-1)?.sequence, 3);
  assert.equal(state.sent.at(-1)?.buttons, 2);
  assert.equal(state.errors.length, 0);
  state.scene.dispose();
});

for (const outcome of ["resolve", "reject"] as const) {
  test(`a previous generation's ${outcome} cannot release the new in-flight window or trigger another recovery`, async () => {
    const state = recoveringScene({ window: 1, sequence: 1, applied: 1, recoveredSequence: 2, recoveredApplied: 2 });
    await state.scene.initialize(1000);
    state.scene.input(1, 1001);
    assert.equal(state.sent.length, 1);
    state.time(2000);
    await state.scene.initialize(2000);
    state.scene.input(2, 2001);
    assert.equal(state.sent.length, 2);
    const currentSamples = state.rules.calls.filter(call => call.op === "sample").length;
    if (outcome === "resolve") state.pending[0].resolve();
    else state.pending[0].reject(Error("old transport failed after recovery"));
    await settle();
    state.scene.input(2, 2002);
    assert.equal(state.rules.calls.filter(call => call.op === "sample").length, currentSamples);
    assert.equal(state.loads, 2);
    state.scene.input(0, 2003);
    state.scene.tick(2017, true);
    assert.equal(state.sent.length, 2);
    state.pending[1].resolve();
    await settle();
    state.scene.tick(2034, true);
    assert.equal(state.sent.length, 3);
    assert.equal(state.sent[2].buttons, 0);
    assert.equal(state.loads, 2);
    state.scene.dispose();
  });
}

test("new epoch and seat scenes initialize only from their new authoritative scope", async () => {
  const previous = recoveringScene();
  await previous.scene.initialize(1000);
  previous.scene.input(1, 1001);
  previous.scene.input(0, 1002);
  previous.scene.dispose();
  const nextEpoch = recoveringScene({ epoch: "another-race" });
  await nextEpoch.scene.initialize(1000);
  nextEpoch.scene.input(1, 1001);
  assert.equal(nextEpoch.sent[0]?.sequence, 1);
  assert.equal(nextEpoch.sent[0]?.epoch, "another-race");
  const nextSeat = recoveringScene({ seat: 1, sequence: 4, applied: 4 });
  await nextSeat.scene.initialize(1000);
  nextSeat.scene.input(2, 1001);
  assert.equal(nextSeat.sent[0]?.sequence, 5);
  previous.pending[0].reject(Error("disposed scene transport"));
  await settle();
  assert.equal(nextEpoch.loads, 1);
  assert.equal(nextSeat.loads, 1);
  nextEpoch.scene.dispose();
  nextSeat.scene.dispose();
});

test("pressing a direction runs shared complete rules before sending and never adds a visual offset", async () => {
  const { scene, rules, sent } = setup();
  await scene.initialize(1000);
  scene.input(1, 1001);
  assert.equal(scene.view?.position[0], 1234);
  assert.deepEqual(rules.calls.slice(-2).map((call) => call.op), ["sample", "advance"]);
  assert.deepEqual(sent, [{ type: "input", epoch: "race", sequence: 1, buttons: 1, frame: 1 }]);
});

test("continuous held directions advance at 60Hz without waiting for new network packets", async () => {
  const { scene, rules } = setup();
  await scene.initialize(1000);
  assert.deepEqual([1000, 1017, 1034, 1050, 1067].map((now) => scene.tick(now, true)?.frame), [0, 1, 2, 3, 4]);
  assert.equal(rules.calls.filter((call) => call.op === "restore").length, 1);
});

test("duplicate confirmations preserve the clock phase and cannot renew stale authority", async () => {
  const { scene } = setup();
  await scene.initialize(1000);
  scene.tick(1034, true);
  scene.update(network(), 2, 1040);
  assert.equal(scene.tick(1050, true)?.frame, 3);
  scene.update(network(), 3, 1249);
  assert.equal(scene.tick(1251, true)?.frame, 3);
});

test("rapid press, opposite and release reserve strictly future ordered input frames", async () => {
  const { scene, rules, sent } = setup();
  await scene.initialize(1000);
  scene.input(1, 1001);
  scene.input(2, 1002);
  scene.input(0, 1003);
  assert.deepEqual(sent.map((input) => [input.sequence, input.buttons, input.frame]), [[1, 1, 1], [2, 2, 2], [3, 0, 3]]);
  assert.deepEqual(rules.calls.filter((call) => call.op === "sample").map((call) => call.frame), [1, 2, 3]);
});

test("prediction is bounded and stale input is refused", async () => {
  const { scene, sent } = setup();
  await scene.initialize(1000);
  assert.equal(scene.tick(1249, true)?.frame, 12);
  scene.input(1, 1251);
  assert.equal(sent.length, 0);
  assert.equal(scene.tick(1251, true)?.frame, 12);
});

test("500ms renewal preserves held input while cancellation releases it", async () => {
  const { scene, sent } = setup();
  await scene.initialize(1000);
  scene.input(1, 1001);
  for (let i = 1; i <= 12; i++) {
    const frame = i * 3;
    scene.update(network(frame), i + 1, 1000 + i * 50);
    scene.tick(1000 + i * 50, true);
  }
  assert.ok(sent.filter((input) => input.buttons === 1).length >= 2);
  scene.release(1601);
  assert.equal(sent.at(-1)?.buttons, 0);
});

test("snapshot loading retains and confirms later authoritative input windows", async () => {
  const rules = new Rules();
  let release!: (value: unknown) => void;
  const scene = new RealtimeScene({ epoch: "race", seat: 0, rules, loadSnapshot: () => new Promise((resolve) => { release = resolve; }), send: async () => {}, inputWindow: () => 8 });
  const initial = scene.initialize(1000);
  scene.update(network(3), 2, 1010);
  scene.update(network(6), 3, 1020);
  release({ version: 1, data: { checkpoint: {}, view: network() } });
  await initial;
  assert.deepEqual(rules.calls.filter((call) => call.op === "confirm").map((call) => (call.view as NetworkView).frame), [0, 3, 6]);
});

test("spectators use public position projection and never request private state", async () => {
  const state = setup(-1);
  state.scene.update({ ...network(9), position: [1000, 2000] }, 1, 1000);
  await state.scene.initialize(1000);
  assert.deepEqual(state.scene.tick(1017, true)?.position, [1000, 2000]);
  state.scene.input(1, 1018);
  assert.equal(state.loads, 0);
  assert.equal(state.rules.calls.length, 0);
});

test("input failure requests a single recovery instead of retaining speculative movement", async () => {
  const rules = new Rules();
  let loads = 0;
  let rejects!: (reason: unknown) => void;
  const scene = new RealtimeScene({ epoch: "race", seat: 0, rules, loadSnapshot: async () => { loads++; return { version: 1, data: { checkpoint: {}, view: network() } }; }, send: () => new Promise((resolve, reject) => { rejects = reject; }), inputWindow: () => 8 });
  await scene.initialize(1000);
  scene.input(1, 1001);
  rejects(Error("disconnected"));
  await Promise.resolve();
  assert.equal(loads, 2);
  assert.equal(scene.ready, false);
});


test("restore synchronizes accepted inputs that have not yet been applied", async () => {
  const rules = new Rules();
  const checkpointView = { ...network(), sequence: 4, applied: 2 };
  const scene = new RealtimeScene({ epoch: "race", seat: 0, rules, loadSnapshot: async () => ({ version: 1, data: { checkpoint: {}, view: checkpointView } }), send: async () => {}, inputWindow: () => 8 });
  await scene.initialize(1000);
  scene.input(1, 1001);
  assert.equal(rules.calls.filter((call) => call.op === "sample")[0]?.sequence, 5);
  assert.equal(rules.calls.filter((call) => call.op === "sample")[0]?.buttons, 0);
  assert.equal(rules.calls.filter((call) => call.op === "sample").at(-1)?.sequence, 6);
  assert.equal(scene.ready, true);
});

test("recovery releases a direction still latched in the restored authoritative world", async () => {
  const state = setup();
  state.rules.frame.view.buttons = [1, 0];
  await state.scene.initialize(1000);
  assert.equal(state.sent[0]?.buttons, 0);
  assert.equal(state.sent[0]?.sequence, 1);
});

test("a rule client recovery signal stops ordinary frame advancement", async () => {
  const state = setup();
  await state.scene.initialize(1000);
  state.rules.frame.needSync = true;
  state.scene.tick(1017, true);
  assert.equal(state.loads, 2);
  assert.equal(state.scene.ready, false);
});

test("a transient missing public view during reconnect preserves the initialized picture", async () => {
  const state = setup();
  await state.scene.initialize(1000);
  state.scene.update(undefined as unknown as NetworkView, 2, 1010);
  assert.equal(state.scene.view?.epoch, "race");
  assert.equal(state.loads, 1);
});

test("a delayed checkpoint starts prediction at its actual completion time", async () => {
  const rules = new Rules();
  const sent: Record<string, unknown>[] = [];
  let clock = 1000;
  let release!: (value: unknown) => void;
  const scene = new RealtimeScene({ epoch: "race", seat: 0, rules, now: () => clock, loadSnapshot: () => new Promise((resolve) => { release = resolve; }), send: async (input) => { sent.push(input); }, inputWindow: () => 8 });
  const pending = scene.initialize(clock);
  clock = 1400;
  release({ version: 1, data: { checkpoint: {}, view: network() } });
  await pending;
  scene.input(1, 1401);
  assert.equal(sent.length, 1);
  assert.equal(scene.view?.frame, 1);
});

test("a failed initial checkpoint retries the same frozen authority after the cooldown", async () => {
  const rules = new Rules();
  const frozen = network();
  const sent: Record<string, unknown>[] = [];
  let loads = 0;
  const scene = new RealtimeScene({
    epoch: frozen.epoch, seat: 0, rules,
    loadSnapshot: async () => {
      loads++;
      if (loads === 1) throw Error("temporary checkpoint failure");
      return { version: 1, data: { checkpoint: {}, view: frozen } };
    },
    send: async (input) => { sent.push(input); },
    inputWindow: () => 8,
  });
  scene.update(frozen, 1, 1000);
  await settle();
  assert.equal(loads, 1);
  assert.equal(scene.ready, false);
  scene.update(frozen, 1, 1999);
  await settle();
  assert.equal(loads, 1);
  scene.update(frozen, 1, 2000);
  await settle();
  assert.equal(loads, 2);
  assert.equal(scene.ready, true);
  scene.input(1, 2001);
  assert.equal(sent.length, 1);
  assert.equal(scene.tick(2017, true)?.frame, 1);
  scene.dispose();
});

test("repeated checkpoint failures keep one retry per second without changing authority", async () => {
  const rules = new Rules();
  const frozen = network();
  const errors: unknown[] = [];
  let loads = 0;
  const scene = new RealtimeScene({
    epoch: frozen.epoch, seat: 0, rules,
    loadSnapshot: async () => { loads++; throw Error("checkpoint unavailable"); },
    send: async () => {}, inputWindow: () => 8,
    onError: (error) => errors.push(error),
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = 1000 + attempt * 1000;
    scene.update(frozen, 1, start);
    await settle();
    assert.equal(loads, attempt + 1);
    for (let offset = 1; offset < 1000; offset += 17) scene.update(frozen, 1, start + offset);
    await settle();
    assert.equal(loads, attempt + 1);
    assert.equal(scene.ready, false);
  }
  assert.equal(errors.length, 3);
  scene.dispose();
  scene.update(frozen, 1, 4000);
  await settle();
  assert.equal(loads, 3);
});

for (const elapsed of [249, 250, 251]) {
  test(`a valid suffix at ${elapsed}ms resumes bounded prediction without restoring`, async () => {
    const state = setup();
    await state.scene.initialize(1000);
    state.scene.input(1, 1001);
    for (let now = 1017; now < 1000 + elapsed; now += 17) state.scene.tick(now, true);
    state.scene.tick(1000 + elapsed, true);
    assert.equal(state.scene.predicting, elapsed <= 250);
    assert.equal(state.scene.view?.frame, 12);
    state.scene.input(2, 1000 + elapsed);
    assert.equal(state.sent.length, elapsed <= 250 ? 2 : 1);
    const confirmations = state.rules.calls.filter((call) => call.op === "confirm").length;
    const view = network(15);
    state.scene.update(view, 2, 1000 + elapsed);
    assert.equal(state.rules.calls.filter((call) => call.op === "confirm").length, confirmations + 1);
    assert.equal(state.loads, 1);
    assert.equal(state.resets, 1);
    assert.equal(state.scene.ready, true);
    assert.equal(state.scene.predicting, true);
    state.scene.tick(1017 + elapsed, true);
    assert.ok(state.scene.view!.frame <= view.frame + 12);
  });

  test(`a duplicate at ${elapsed}ms cannot renew authority freshness`, async () => {
    const state = setup();
    await state.scene.initialize(1000);
    for (let now = 1017; now < 1000 + elapsed; now += 17) state.scene.tick(now, true);
    state.scene.update(network(), 2, 1000 + elapsed);
    state.scene.tick(1000 + elapsed, true);
    assert.equal(state.scene.predicting, elapsed <= 250);
    assert.equal(state.rules.calls.filter((call) => call.op === "confirm").length, 1);
    assert.equal(state.loads, 1);
    assert.equal(state.resets, 1);
  });

  for (const invalid of ["gap", "digest", "missing"] as const) {
    test(`a ${invalid} suffix at ${elapsed}ms still requires rule recovery`, async () => {
      const state = setup();
      await state.scene.initialize(1000);
      for (let now = 1017; now < 1000 + elapsed; now += 17) state.scene.tick(now, true);
      state.rules.frame.needSync = true;
      const view = network(15);
      if (invalid === "gap") view.sync.gap = true;
      if (invalid === "digest") view.sync.digest = "invalid";
      if (invalid === "missing") view.sync.from = 2;
      state.scene.update(view, 2, 1000 + elapsed);
      assert.equal(state.rules.calls.filter((call) => call.op === "confirm").length, 2);
      assert.equal(state.loads, 2);
      assert.equal(state.scene.ready, false);
      assert.equal(state.scene.predicting, false);
    });
  }

  test(`a display gap of ${elapsed}ms retains the existing recovery boundary`, async () => {
    const state = setup();
    await state.scene.initialize(1000);
    state.scene.tick(1001, true);
    state.scene.update(network(6), 2, 1100);
    state.scene.update(network(12), 3, 1001 + elapsed);
    state.scene.tick(1001 + elapsed, true);
    assert.equal(state.loads, elapsed > 250 ? 2 : 1);
    assert.equal(state.scene.ready, elapsed <= 250);
  });
}

for (const code of [1,2,3,4,5,6,7,8]) {
  test(`author rule recovery code ${code} persists across snapshot recovery`, async () => {
    const state = setup();
    assert.equal(state.scene.syncCode, 0);
    await state.scene.initialize(1000);
    const request = state.rules.request.bind(state.rules);
    state.rules.request = <T>(command: Readonly<Record<string, unknown>>): T => command.op === "confirm" ? { ...state.rules.frame, needSync: true, syncCode: code } as T : request<T>(command);
    state.scene.update(network(1), 2, 1001);
    assert.equal(state.scene.syncCode, code);
    await settle();
    assert.equal(state.scene.syncCode, code);
    const descriptor = Object.getOwnPropertyDescriptor(RealtimeScene.prototype, "syncCode");
    assert.equal(descriptor?.set, undefined);
    state.scene.dispose();
  });
}

test("send rejection records the author ACK rejection code without leaking errors", async () => {
  const state = recoveringScene();
  await state.scene.initialize(1000);
  state.scene.input(1,1001);
  state.pending[0].reject(Error("private rejected payload"));
  await settle();
  assert.equal(state.scene.syncCode,9);
  assert.equal(state.loads,2);
  state.scene.dispose();
});

test("input rule exceptions and long RAF gaps retain distinct author codes", async () => {
  const state = setup();
  await state.scene.initialize(1000);
  const request = state.rules.request.bind(state.rules);
  state.rules.request = <T>(command: Readonly<Record<string, unknown>>): T => {if(command.op === "sample") throw Error("private rule exception");return request<T>(command);};
  state.scene.input(1,1001);
  assert.equal(state.scene.syncCode,10);
  const gap = setup();
  await gap.scene.initialize(1000);
  gap.scene.tick(1017,true);
  gap.scene.tick(1300,true);
  assert.equal(gap.scene.syncCode,11);
  state.scene.dispose();
  gap.scene.dispose();
});

test("60Hz rounded display timestamps advance one logical frame per tick without third-frame stalls", async () => {
  for (const sequence of [
    [17, 33, 50, 67, 83, 100],
    [16, 33, 50, 66, 83, 100],
    [17, 34, 50, 67, 84, 100],
  ]) {
    const state = setup();
    await state.scene.initialize(1000);
    assert.equal(state.scene.tick(1000, true)?.frame, 0);
    assert.equal(state.scene.tick(1013, true)?.frame, 0);
    const frames = sequence.map((offset) => state.scene.tick(1000 + offset, true)?.frame);
    assert.deepEqual(frames, [1, 2, 3, 4, 5, 6]);
    state.scene.dispose();
  }
});
