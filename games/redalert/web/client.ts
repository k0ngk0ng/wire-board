import type { NativeWorld, WorldAction, WorldView } from './runtime.ts';

export type NetworkView = { t?: number; m?: string; e: string; a: number; f: number; r: number; s: number; x?: number; l: number; c?: number[][]; h?: string; hf?: number; resync?: boolean; v?: string; p?: number; b?: number };
export type ClientInput = { epoch: string; sequence: number; action: WorldAction };
type Operation = { frame: number; actor: number; sequence: number; action: WorldAction };
type Pending = ClientInput & { frame: number; applied: boolean };
const kinds = ['select', 'command', 'build', 'hold', 'cancel', 'placement', 'place', 'stop', 'area', 'sell', 'repair', 'guard', 'scatter', 'selectAdd', 'dismiss', 'forceAttack', 'forceMove', 'special'];

export class ResyncRequired extends Error {}

export async function readObservation(packet: NetworkView): Promise<WorldView | undefined> {
  if (packet.a >= 0 || !packet.v) return;
  if (packet.v.length < 24 || packet.v.length > 2800000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(packet.v)) throw new ResyncRequired('观战数据无效');
  const encoded = Uint8Array.from(atob(packet.v), value => value.charCodeAt(0));
  if (encoded.length < 20) throw new ResyncRequired('观战数据不完整');
  const size = new DataView(encoded.buffer).getUint32(encoded.length - 4, true);
  if (size < 2 || size > 2097152) throw new ResyncRequired('观战数据超出范围');
  const body = await new Response(new Blob([encoded]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if (body.byteLength !== size) throw new ResyncRequired('观战数据大小不符');
  const view = JSON.parse(new TextDecoder().decode(body)) as WorldView;
  if (view.frame !== packet.f || !Array.isArray(view.objects) || !Array.isArray(view.buildables) || view.buildables.length !== 0 || view.credits !== 0 || view.power !== 0 || view.demand !== 0 || view.placement !== '' || !Number.isInteger(view.map.width) || !Number.isInteger(view.map.height) || view.map.width < 1 || view.map.width > 128 || view.map.height < 1 || view.map.height > 128 || view.fog.length !== view.map.width * view.map.height) throw new ResyncRequired('观战画面不完整');
  return view;
}

export function decodeOperation(row: number[]): Operation {
  if (row.length < 4 || row.length > 139 || row.some(value => !Number.isSafeInteger(value) || value < 0) || row[0] > 1296000 || row[1] > 7 || row[3] >= kinds.length || [0, 8, 13].includes(row[3])) throw new ResyncRequired('红警操作记录无效');
  const values = row.slice(0, 10);
  while (values.length < 10) values.push(0);
  if (values.slice(4).some(value => value > 65535)) throw new ResyncRequired('红警操作记录超出范围');
  const action: WorldAction = { kind: kinds[values[3]], objectType: values[4], id: values[5], x: values[6], y: values[7], x2: values[8], y2: values[9] };
  if (row.length > 10) {
    const count = row[10];
    if (count < 1 || count > 64 || row.length !== 11 + count * 2) throw new ResyncRequired('红警单位集合无效');
    action.units = [];
    for (let index = 0; index < count; index++) {
      const type = row[11 + index * 2], id = row[12 + index * 2];
      if (type > 40 || id > 65535) throw new ResyncRequired('红警单位编号无效');
      action.units.push([type, id]);
    }
  }
  return { frame: values[0], actor: values[1], sequence: values[2], action };
}

export function mergeStreamData(previous: unknown, incoming: unknown): NetworkView {
  const next = incoming as NetworkView;
  const before = previous as NetworkView | undefined;
  if (!next || typeof next.e !== 'string' || !Number.isSafeInteger(next.f)) throw new ResyncRequired('红警实时消息无效');
  if (next.a < 0) return { ...next, m: next.m ?? (before?.e === next.e ? before.m : undefined) };
  if (!before || before.e !== next.e || before.a !== next.a || next.resync) return { ...next, m: next.m ?? (before?.e === next.e ? before.m : undefined), c: next.c?.slice() };
  if (next.f < before.f) return before;
  const entries = new Map<string, number[]>();
  for (const row of [...(before.c ?? []), ...(next.c ?? [])]) {
    const command = decodeOperation(row);
    if (command.frame > next.f - 180 && command.frame <= next.f) entries.set(`${command.frame}:${command.actor}:${command.sequence}`, row);
  }
  const commands = [...entries.values()].sort((left, right) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2]);
  if (commands.length > 2048) throw new ResyncRequired('红警操作记录积压，需要恢复');
  return { ...next, m: next.m ?? before.m, c: commands, h: next.h ?? before.h, hf: next.hf ?? before.hf };
}

export class LocalClient {
  world: NativeWorld;
  seat: number;
  epoch: string;
  confirmedFrame: number;
  private tickRate = 15;
  private get predictionFrames() { return this.tickRate / 5; }
  authoritativeCRC: number;
  authoritativeView: WorldView;
  error?: Error;
  private baseline?: NativeWorld;
  private playback?: NativeWorld;
  private baseView?: WorldView;
  private preview?: WorldView;
  private previewUnits = new Set<number>();
  private predictionStart = 0;
  private predictionReceipt = 0;
  private previewStart = 0;
  private previewEnd = 0;
  private predictionAt = 0;
  private get buffered() { return this.remoteBuffered && this.tickRate === 60; }
  get displayWorld() { return this.playback ?? this.world; }
  private baselineSaved = false;
  private cleanPredicted = true;
  private remoteBuffered = false;
  private rollbacks = 0;
  private selected: [number, number][] = [];
  private pending: Pending[] = [];
  private operations = new Map<string, Operation>();
  private checksums = new Map<number, number>();
  private sequence = 0;
  private anchorFrame: number;
  private anchorAt: number;
  private clockPrimed = false;
  private current: WorldView;
  private changed: (view: WorldView) => void;
  private send: (input: ClientInput) => Promise<void>;

  constructor(world: NativeWorld, seat: number, epoch: string, changed: (view: WorldView) => void, send: (input: ClientInput) => Promise<void>, now = performance.now()) {
    if (!Number.isInteger(seat) || seat < 0 || seat > 7 || !/^[a-f0-9]{16}$/.test(epoch)) throw new ResyncRequired('红警客户端身份无效');
    this.world = world;
    this.seat = seat;
    this.epoch = epoch;
    this.confirmedFrame = world.frame;
    this.anchorFrame = world.frame;
    this.anchorAt = Math.round(now * 1000);
    this.authoritativeCRC = world.crc();
    this.authoritativeView = world.view(seat);
    this.current = this.authoritativeView;
    this.changed = changed;
    this.send = send;
    this.checksums.set(world.frame, this.authoritativeCRC);
  }

  resetClock(now = performance.now()) {
    if (this.tickRate === 60 && !this.pending.length && this.world.frame === this.confirmedFrame) this.remoteBuffered = true;
    this.clockPrimed = false;
    this.anchorAt = Math.round(now * 1000);
    this.anchorFrame = this.buffered ? this.confirmedFrame - this.predictionFrames : Math.min(this.world.frame, this.confirmedFrame);
  }

  get pendingCount() { return this.pending.length; }
  get rollbackCount() { return this.rollbacks; }
  getView() { return this.current; }
  get selectedUnits() { return this.selected.map(unit => [...unit] as [number, number]); }

  select(units: [number, number][]) {
    if (units.length > 64) throw new Error('最多选择 64 个单位');
    const owned = new Set<number>();
    for (const object of this.current.objects) {
      if (object.owner === this.seat + 12 && object.selectable && object.sub === 0) owned.add(object.type * 65536 + object.id);
    }
    if (units.some(([type, id]) => !owned.has(type * 65536 + id))) throw new Error('无法选择该单位');
    this.selected = units.map(unit => [...unit] as [number, number]);
    const picked = new Set(units.map(([type, id]) => type * 65536 + id));
    for (let index = 0; index < units.length; index++) this.displayWorld.action(this.seat, { kind: index === 0 ? 'select' : 'selectAdd', objectType: units[index][0], id: units[index][1] });
    this.current = { ...this.current, objects: this.current.objects.map(object => ({ ...object, selected: object.owner === this.seat + 12 && picked.has(object.type * 65536 + object.id) })) };
    this.changed(this.current);
  }

  private ensureBaseline() {
    if (!this.baselineSaved || !this.baseline || this.baseline.frame !== this.world.frame) {
      if (this.baseline) this.baseline.copyFrom(this.world);
      else this.baseline = this.world.fork();
      this.baselineSaved = true;
    }
  }

  private pruneOperationsAndChecksums(floorFrame: number) {
    for (const [key, operation] of this.operations) if (operation.frame <= floorFrame) this.operations.delete(key);
    for (const frame of this.checksums.keys()) if (frame < this.confirmedFrame - 180) this.checksums.delete(frame);
  }

  private advanceConfirmedTo(target: number, digestFrame = -1, world = this.world) {
    if (world.frame >= target) return;
    const queued: Operation[] = [];
    for (const operation of this.operations.values()) {
      if (operation.frame > world.frame && operation.frame <= target) queued.push(operation);
    }
    if (queued.length > 1) queued.sort((left, right) => left.frame - right.frame || left.actor - right.actor || left.sequence - right.sequence);
    let next = 0;
    for (let frame = world.frame + 1; frame <= target; frame++) {
      while (next < queued.length && queued[next].frame < frame) next++;
      while (next < queued.length && queued[next].frame === frame) {
        const command = queued[next++];
        world.action(command.actor, command.action);
      }
      if (!world.advance()) break;
      if (frame % this.tickRate === 0 || frame === digestFrame) {
        const crc = world.crc();
        this.checksums.set(frame, crc);
        if (frame === digestFrame) this.authoritativeCRC = crc;
      }
    }
    this.pruneOperationsAndChecksums(Math.min(this.displayWorld.frame, this.world.frame));
  }

  private startPlayback() {
    if (this.playback) return;
    this.ensureBaseline();
    this.playback = this.baseline;
    this.baseView = this.current;
  }

  private submitBuffered(input: ClientInput, now: number) {
    this.startPlayback();
    if (this.pending.some(pending => pending.frame <= this.confirmedFrame)) this.replayPending(-1);
    this.advanceConfirmedTo(this.confirmedFrame);
    this.previewStart = this.displayWorld.frame;
    this.previewEnd = 0;
    this.world.action(this.seat, input.action);
    this.pending.push({ ...input, frame: this.world.frame + 1, applied: true });
    for (const [type, id] of input.action.units ?? []) this.previewUnits.add(type * 65536 + id);
    if (this.world.frame < this.confirmedFrame + this.predictionFrames) this.world.advance();
    this.predictionAt = Math.round(now * 1000);
    this.predictionStart = this.world.frame;
    this.preview = this.world.view(this.seat, true);
    this.publishBuffered();
  }

  private replayPending(digestFrame: number) {
    this.world.copyFrom(this.displayWorld);
    this.rollbacks++;
    this.advanceConfirmedTo(this.confirmedFrame, digestFrame);
    this.authoritativeView = this.world.view(this.seat, true);
    if (!this.pending.length) return;
    for (const input of this.pending) {
      input.applied = false;
      input.frame = Math.max(input.frame, this.confirmedFrame + 1);
    }
    const target = this.pending.reduce((max, input) => Math.max(max, input.frame), this.confirmedFrame + 1);
    this.predictTo(Math.min(this.confirmedFrame + this.predictionFrames, target));
  }

  private acceptBuffered(view: NetworkView, now: number, previous: number, prior: Pending[], digestFrame: number) {
    const changed = prior.length !== this.pending.length;
    this.confirmedFrame = view.f;
    const receipt = !changed && view.r > this.predictionReceipt && prior.some(input => input.sequence === view.r);
    this.predictionReceipt = Math.max(view.r, this.predictionReceipt);
    if (prior.length && (changed || view.f > previous && !receipt)) {
      if (this.matchesPrediction(prior, view, previous, digestFrame)) {
        this.advanceConfirmedTo(view.f, digestFrame);
        this.authoritativeView = this.world.view(this.seat, true);
      } else {
        this.replayPending(digestFrame);
      }
      this.preview = this.pending.length ? this.world.view(this.seat, true) : this.authoritativeView;
      if (!this.pending.length) this.previewEnd = view.f;
      if (view.x && prior.some(input => input.sequence === view.x)) this.previewUnits.clear();
    }
    if (digestFrame >= 0 && !this.checksums.has(digestFrame) && digestFrame > this.displayWorld.frame) {
      this.advanceConfirmedTo(digestFrame, digestFrame, this.displayWorld);
    }
    if (digestFrame >= 0) this.authoritativeCRC = this.checksums.get(digestFrame) ?? this.authoritativeCRC;
    if (view.f > previous) {
      const phase = this.playbackFrame(now);
      const floor = view.f - this.predictionFrames;
      if (!this.clockPrimed || phase < floor - this.predictionFrames || phase > view.f + this.predictionFrames) {
        this.anchorAt = Math.round(now * 1000);
        this.anchorFrame = floor;
        this.clockPrimed = true;
      } else if (phase > previous && view.f - previous >= this.predictionFrames) {
        this.anchorFrame--;
      } else if (phase < floor - 2) {
        this.anchorFrame++;
      }
    }
    this.stepBuffered(now, changed);
  }

  private matchesPrediction(prior: Pending[], view: NetworkView, previous: number, digestFrame: number) {
    if (this.pending.length || this.world.frame > view.f || prior.some(input => !input.applied || input.frame <= previous || input.frame > this.world.frame)) return false;
    if (digestFrame > previous && digestFrame <= this.world.frame || Math.floor(previous / this.tickRate) !== Math.floor(this.world.frame / this.tickRate)) return false;
    const actions = [...this.operations.values()].filter(op => op.frame > previous && op.frame <= this.world.frame);
    return actions.length === prior.length && actions.every((op, index) => {
      const input = prior[index], action = input.action, record = op.action;
      return op.actor === this.seat && op.sequence === input.sequence && op.frame === input.frame && input.sequence <= view.s &&
        action.kind === record.kind && (action.objectType ?? 0) === record.objectType && (action.id ?? 0) === record.id &&
        (action.x ?? 0) === record.x && (action.y ?? 0) === record.y && (action.x2 ?? 0) === record.x2 && (action.y2 ?? 0) === record.y2 &&
        (action.units?.length ?? 0) === (record.units?.length ?? 0) &&
        (!action.units || action.units.every(([type, id], i) => record.units?.[i][0] === type && record.units[i][1] === id));
    });
  }

  private playbackFrame(now: number) {
    const elapsed = Math.max(0, Math.round(now * 1000) - this.anchorAt);
    return this.anchorFrame + Math.floor((elapsed + 1000) * this.tickRate / 1000000);
  }

  private stepBuffered(now: number, refresh = false) {
    const display = this.displayWorld;
    const target = Math.min(this.confirmedFrame, Math.max(this.current.frame, this.playbackFrame(now)));
    this.advanceConfirmedTo(target, -1, display);
    if (this.pending.length) {
      const elapsed = Math.max(0, Math.round(now * 1000) - this.predictionAt);
      const ahead = this.predictionStart + Math.floor(elapsed * this.tickRate / 1000000);
      const end = Math.min(this.confirmedFrame + this.predictionFrames, ahead);
      if (end > this.world.frame) {
        this.predictTo(end);
        this.preview = this.world.view(this.seat, true);
        refresh = true;
      }
    }
    if (this.playback && !this.pending.length && display.frame >= this.world.frame) {
      this.advanceConfirmedTo(display.frame);
      this.playback = undefined;
      this.baselineSaved = false;
      this.preview = undefined;
      this.previewUnits.clear();
      this.baseView = undefined;
      refresh = true;
    }
    if (this.current.frame === this.displayWorld.frame && !refresh) return;
    this.publishBuffered();
  }

  private publishBuffered() {
    const display = this.displayWorld;
    if (this.baseView?.frame !== display.frame) this.baseView = display.view(this.seat);
    const base = this.baseView;
    if (!this.preview || !this.playback) {
      this.publish(base);
      return;
    }
    const controls = this.preview;
    const own = this.seat + 12;
    const offsets = new Map<number, [number, number]>();
    for (const object of controls.objects) {
      const key = object.type * 65536 + object.id;
      if (object.owner === own && object.sub === 0 && this.previewUnits.has(key)) offsets.set(key, [object.centerX, object.centerY]);
    }
    const elapsed = Math.max(1, base.frame - this.previewStart + 1);
    const remaining = this.previewEnd ? Math.max(0, this.previewEnd - base.frame) : this.predictionFrames;
    const weight = Math.min(this.predictionFrames, elapsed, remaining);
    const objects = base.objects.map(object => {
      const center = object.owner === own && offsets.get(object.type * 65536 + object.id);
      if (!center) return object;
      const dx = Math.round((center[0] - object.centerX) * weight / this.predictionFrames);
      const dy = Math.round((center[1] - object.centerY) * weight / this.predictionFrames);
      if (!dx && !dy) return object;
      return { ...object, x: object.x + dx, y: object.y + dy, centerX: object.centerX + dx, centerY: object.centerY + dy };
    });
    this.publish({ ...base, objects, placement: controls.placement, buildables: controls.buildables, chronoTarget: controls.chronoTarget });
  }

  submit(action: WorldAction, now = performance.now()) {
    if (this.error) throw this.error;
    if (this.pending.length >= 32 || this.sequence >= Number.MAX_SAFE_INTEGER) throw new Error('操作正在确认，请稍候');
    if (['select', 'selectAdd', 'area'].includes(action.kind)) throw new Error('选择操作仅在本地执行');
    const operation = { ...action };
    if (['command', 'stop', 'guard', 'scatter', 'forceAttack', 'forceMove'].includes(operation.kind) && !operation.units?.length) operation.units = this.selectedUnits;
    if (['command', 'stop', 'guard', 'scatter', 'forceAttack', 'forceMove'].includes(operation.kind) && !operation.units?.length) throw new Error('请先选择单位');
    const input = { epoch: this.epoch, sequence: this.sequence + 1, action: operation };
    if (this.buffered) {
      this.submitBuffered(input, now);
    } else {
      if (this.world.frame < this.confirmedFrame) this.advanceConfirmedTo(this.confirmedFrame);
      if (this.world.frame === this.confirmedFrame) this.ensureBaseline();
      this.cleanPredicted = false;
      this.world.action(this.seat, operation);
      this.pending.push({ ...input, frame: this.world.frame + 1, applied: true });
      if (this.world.frame < this.confirmedFrame + this.predictionFrames) this.world.advance();
      this.anchorAt = Math.round(now * 1000);
      this.anchorFrame = this.world.frame;
      this.publish();
    }
    this.sequence = input.sequence;
    void this.send(input).catch(error => { this.error = new ResyncRequired(error instanceof Error ? error.message : '操作发送失败'); });
    if (!this.buffered) this.step(now);
    return input.sequence;
  }

  accept(view: NetworkView, now = performance.now()) {
    if (view.e !== this.epoch || view.a !== this.seat || !Number.isSafeInteger(view.f) || view.f < 0 || view.f > 1296000 || !Number.isSafeInteger(view.r) || !Number.isSafeInteger(view.s) || view.r < 0 || view.s < 0) throw new ResyncRequired('红警对局身份或时钟已变化');
    if (view.b !== undefined && (!Number.isSafeInteger(view.b) || view.b < 0 || view.b > view.f)) throw new ResyncRequired('红警操作历史下界无效');
    if (view.b !== undefined ? view.b > this.confirmedFrame : view.resync && view.f > this.confirmedFrame) throw new ResyncRequired('红警操作窗口已过期');
    this.sequence = Math.max(this.sequence, view.r);
    const tickRate = view.t ?? this.tickRate;
    if (tickRate !== 15 && tickRate !== 60) throw new ResyncRequired('红警规则时钟无效');
    if (tickRate !== this.tickRate) { this.tickRate = tickRate; this.anchorAt = Math.round(now * 1000); this.anchorFrame = Math.min(this.displayWorld.frame, this.confirmedFrame); }
    if (view.f < this.confirmedFrame) return;
    if (view.f - this.confirmedFrame > 180) throw new ResyncRequired('红警操作记录需要恢复');
    if (view.h && (view.hf === undefined || view.hf < 0 || view.hf > view.f || !/^[a-f0-9]{8}$/.test(view.h) || !Number.isSafeInteger(view.hf))) throw new ResyncRequired('红警校验摘要无效');
    const previousConfirmed = this.confirmedFrame;
    const wasBuffered = this.buffered;
    let firstNewOp = Number.MAX_SAFE_INTEGER;
    for (const row of view.c ?? []) {
      const command = decodeOperation(row);
      if (command.frame > view.f) throw new ResyncRequired('红警操作位于未来确认帧');
      if (command.actor !== this.seat) this.remoteBuffered = true;
      if (command.frame > previousConfirmed) {
        this.operations.set(`${command.frame}:${command.actor}:${command.sequence}`, command);
        if (command.frame < firstNewOp) firstNewOp = command.frame;
      }
    }
    if (this.operations.size > 2048) throw new ResyncRequired('红警操作队列超出范围');
    const accepted = Math.max(view.s, view.x ?? 0);
    const prior = this.pending;
    const pending = this.pending.filter(input => input.sequence > accepted);
    const changed = pending.length !== this.pending.length;
    this.pending = pending;
    const digestTarget = view.h && view.hf !== undefined ? view.hf : -1;
    if (this.buffered) {
      if (!wasBuffered) {
        this.clockPrimed = false;
        if (this.baselineSaved && this.baseline) {
          if (prior.length) this.playback = this.baseline;
          else {
            this.world.copyFrom(this.baseline);
            this.rollbacks++;
            this.baselineSaved = false;
          }
        }
      }
      this.acceptBuffered(view, now, previousConfirmed, prior, digestTarget);
    } else if (view.f > previousConfirmed || changed) {
      const hasOperations = firstNewOp <= view.f;
      const speculated = this.world.frame > previousConfirmed;
      if (!speculated && !changed && this.pending.length === 0) {
        this.confirmedFrame = view.f;
        this.cleanPredicted = true;
        this.baselineSaved = false;
        if (digestTarget >= 0) {
          if (this.world.frame < digestTarget) this.advanceConfirmedTo(digestTarget, digestTarget);
          this.authoritativeCRC = this.checksums.get(digestTarget) ?? this.world.crc();
          this.authoritativeView = this.world.view(this.seat);
          this.publish(this.authoritativeView);
        } else if (this.world.frame < this.confirmedFrame - this.predictionFrames * 2) {
          this.advanceConfirmedTo(this.confirmedFrame - this.predictionFrames);
          this.publish();
        }
        const elapsed = Math.max(0, Math.round(now * 1000) - this.anchorAt);
        const phase = this.anchorFrame + Math.floor((elapsed * this.tickRate + 500000) / 1000000);
        const floor = Math.max(0, this.confirmedFrame - this.predictionFrames);
        if (phase < floor - 6 || phase > this.confirmedFrame) {
          this.anchorAt = Math.round(now * 1000);
          this.anchorFrame = floor;
        }
      } else {
        const fastClean = !changed && !hasOperations && !view.h && this.cleanPredicted && this.pending.length === 0 && this.world.frame >= view.f && this.baselineSaved && this.baseline !== undefined && view.f - this.baseline.frame <= 30;
        if (fastClean) {
          this.confirmedFrame = view.f;
          if (this.checksums.has(view.f)) this.authoritativeCRC = this.checksums.get(view.f)!;
          this.authoritativeView = this.current;
          this.pruneOperationsAndChecksums(view.f);
          const elapsed = Math.max(0, Math.round(now * 1000) - this.anchorAt);
          const phase = this.anchorFrame + Math.floor((elapsed * this.tickRate + 500000) / 1000000);
          if (phase < this.confirmedFrame - 6) { this.anchorAt = Math.round(now * 1000); this.anchorFrame = this.confirmedFrame; }
        } else {
          const displayed = this.world.frame;
          if (speculated && this.baselineSaved && this.baseline && this.world.frame !== this.baseline.frame) {
            this.world.copyFrom(this.baseline);
            this.rollbacks++;
          }
          this.confirmedFrame = view.f;
          this.advanceConfirmedTo(view.f, digestTarget);
          if (digestTarget >= 0) this.authoritativeCRC = this.checksums.get(digestTarget) ?? this.world.crc();
          else if (view.f % this.tickRate === 0) this.authoritativeCRC = this.checksums.get(view.f) ?? this.world.crc();
          this.authoritativeView = this.world.view(this.seat);
          this.cleanPredicted = this.pending.length === 0;
          this.baselineSaved = false;
          for (const input of this.pending) { input.applied = false; input.frame = Math.max(input.frame, this.confirmedFrame + 1); }
          const elapsed = Math.max(0, Math.round(now * 1000) - this.anchorAt);
          const phase = this.anchorFrame + Math.floor((elapsed * this.tickRate + 500000) / 1000000);
          if (this.pending.length === 0 && this.remoteBuffered) {
            this.anchorAt = Math.round(now * 1000);
            this.anchorFrame = Math.max(0, this.confirmedFrame - this.predictionFrames);
            this.publish(this.authoritativeView);
          } else {
            if (phase < this.confirmedFrame - 6) { this.anchorAt = Math.round(now * 1000); this.anchorFrame = this.confirmedFrame; }
            const minSpeculative = this.pending.length > 0 ? this.confirmedFrame + 1 : this.confirmedFrame;
            const target = Math.min(this.confirmedFrame + this.predictionFrames, Math.max(minSpeculative, displayed));
            if (target > this.confirmedFrame) this.predictTo(target);
            this.publish(target === this.confirmedFrame ? this.authoritativeView : undefined);
          }
        }
      }
    }
    if (view.h && view.hf !== undefined) {
      const crc = this.checksums.get(view.hf);
      if (crc !== undefined && crc !== Number.parseInt(view.h, 16)) throw new ResyncRequired('红警规则失步，需要恢复');
    }
    if (!this.buffered) this.step(now);
  }

  step(now = performance.now()) {
    if (this.error) throw this.error;
    if (this.buffered) return this.stepBuffered(now);
    const elapsed = Math.max(0, Math.round(now * 1000) - this.anchorAt);
    const phase = this.anchorFrame + Math.floor((elapsed * this.tickRate + 500000) / 1000000);
    const maxTarget = this.pending.length === 0 && this.remoteBuffered ? this.confirmedFrame : this.confirmedFrame + this.predictionFrames;
    const minTarget = this.pending.length > 0 ? this.confirmedFrame + 1 : this.remoteBuffered ? Math.max(this.world.frame, this.confirmedFrame - this.predictionFrames) : this.confirmedFrame;
    const target = Math.min(maxTarget, Math.max(minTarget, phase));
    if (this.world.frame >= target) return;
    if (target <= this.confirmedFrame) {
      this.advanceConfirmedTo(target);
      this.publish();
      return;
    }
    if (this.world.frame < this.confirmedFrame) this.advanceConfirmedTo(this.confirmedFrame);
    this.predictTo(target);
    this.publish();
  }

  private predictTo(target: number) {
    if (!this.playback && target > this.confirmedFrame && this.world.frame === this.confirmedFrame) this.ensureBaseline();
    while (this.world.frame < target) {
      const frame = this.world.frame + 1;
      for (const input of this.pending) {
        if (!input.applied && input.frame <= frame) { this.cleanPredicted = false; this.world.action(this.seat, input.action); input.applied = true; }
      }
      if (!this.world.advance()) break;
      if (!this.playback && this.cleanPredicted && this.world.frame % this.tickRate === 0) this.checksums.set(this.world.frame, this.world.crc());
    }
  }

  private publish(view?: WorldView) {
    this.current = view ?? this.world.view(this.seat);
    if (!this.playback && this.world.frame <= this.confirmedFrame) this.authoritativeView = this.current;
    if (this.selected.length) {
      const own = new Set<number>();
      for (const object of this.current.objects) {
        if (object.owner === this.seat + 12 && object.sub === 0) own.add(object.type * 65536 + object.id);
      }
      this.selected = this.selected.filter(([type, id]) => own.has(type * 65536 + id));
    }
    const picked = this.selected.length > 0 ? new Set(this.selected.map(([type, id]) => type * 65536 + id)) : undefined;
    for (const object of this.current.objects) {
      object.selected = picked !== undefined && object.owner === this.seat + 12 && picked.has(object.type * 65536 + object.id);
    }
    this.changed(this.current);
  }
}
