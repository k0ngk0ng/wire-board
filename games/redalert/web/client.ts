import type { NativeWorld, MemorySnapshot, WorldAction, WorldView } from './runtime.ts';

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
  private baseline: MemorySnapshot;
  private cleanPredicted = true;
  private rollbacks = 0;
  private selected: [number, number][] = [];
  private pending: Pending[] = [];
  private operations = new Map<string, Operation>();
  private checksums = new Map<number, number>();
  private sequence = 0;
  private anchorFrame: number;
  private anchorAt: number;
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
    this.anchorAt = Math.floor(now);
    this.authoritativeCRC = world.crc();
    this.authoritativeView = world.view(seat);
    this.current = this.authoritativeView;
    this.baseline = world.saveMemory();
    this.changed = changed;
    this.send = send;
    this.checksums.set(world.frame, this.authoritativeCRC);
  }

  resetClock(now = performance.now()) { this.anchorAt = Math.floor(now); this.anchorFrame = this.confirmedFrame; }

  get pendingCount() { return this.pending.length; }
  get rollbackCount() { return this.rollbacks; }
  getView() { return this.current; }
  get selectedUnits() { return this.selected.map(unit => [...unit] as [number, number]); }

  select(units: [number, number][]) {
    if (units.length > 64) throw new Error('最多选择 64 个单位');
    const owned = this.current.objects.filter(object => object.owner === this.seat + 12 && object.selectable && object.sub === 0);
    if (units.some(([type, id]) => !owned.some(object => object.type === type && object.id === id))) throw new Error('无法选择该单位');
    this.selected = units.map(unit => [...unit] as [number, number]);
    for (let index = 0; index < units.length; index++) this.world.action(this.seat, { kind: index === 0 ? 'select' : 'selectAdd', objectType: units[index][0], id: units[index][1] });
    this.current = { ...this.current, objects: this.current.objects.map(object => ({ ...object, selected: object.owner === this.seat + 12 && this.selected.some(([type, id]) => object.type === type && object.id === id) })) };
    this.changed(this.current);
  }

  submit(action: WorldAction, now = performance.now()) {
    if (this.error) throw this.error;
    if (this.pending.length >= 32 || this.sequence >= Number.MAX_SAFE_INTEGER) throw new Error('操作正在确认，请稍候');
    if (['select', 'selectAdd', 'area'].includes(action.kind)) throw new Error('选择操作仅在本地执行');
    const operation = { ...action };
    if (['command', 'stop', 'guard', 'scatter', 'forceAttack', 'forceMove'].includes(operation.kind) && !operation.units?.length) operation.units = this.selectedUnits;
    if (['command', 'stop', 'guard', 'scatter', 'forceAttack', 'forceMove'].includes(operation.kind) && !operation.units?.length) throw new Error('请先选择单位');
    this.cleanPredicted = false;
    this.world.action(this.seat, operation);
    const input = { epoch: this.epoch, sequence: ++this.sequence, action: operation };
    this.pending.push({ ...input, frame: this.world.frame + 1, applied: true });
    if (this.world.frame < this.confirmedFrame + this.predictionFrames) this.world.advance();
    this.publish();
    void this.send(input).catch(error => { this.error = new ResyncRequired(error instanceof Error ? error.message : '操作发送失败'); });
    this.step(now);
    return input.sequence;
  }

  accept(view: NetworkView, now = performance.now()) {
    if (view.e !== this.epoch || view.a !== this.seat || !Number.isSafeInteger(view.f) || view.f < 0 || view.f > 1296000 || !Number.isSafeInteger(view.r) || !Number.isSafeInteger(view.s) || view.r < 0 || view.s < 0) throw new ResyncRequired('红警对局身份或时钟已变化');
    if (view.b !== undefined && (!Number.isSafeInteger(view.b) || view.b < 0 || view.b > view.f)) throw new ResyncRequired('红警操作历史下界无效');
    if (view.b !== undefined ? view.b > this.confirmedFrame : view.resync && view.f > this.confirmedFrame) throw new ResyncRequired('红警操作窗口已过期');
    this.sequence = Math.max(this.sequence, view.r);
    const tickRate = view.t ?? this.tickRate;
    if (tickRate !== 15 && tickRate !== 60) throw new ResyncRequired('红警规则时钟无效');
    if (tickRate !== this.tickRate) { this.tickRate = tickRate; this.anchorAt = Math.floor(now); this.anchorFrame = this.confirmedFrame; }
    if (view.f < this.confirmedFrame) return;
    if (view.f - this.confirmedFrame > 180) throw new ResyncRequired('红警操作记录需要恢复');
    for (const row of view.c ?? []) {
      const command = decodeOperation(row);
      if (command.frame > view.f) throw new ResyncRequired('红警操作位于未来确认帧');
      if (command.frame > this.confirmedFrame) this.operations.set(`${command.frame}:${command.actor}:${command.sequence}`, command);
    }
    if (this.operations.size > 2048) throw new ResyncRequired('红警操作队列超出范围');
    const accepted = Math.max(view.s, view.x ?? 0);
    const pending = this.pending.filter(input => input.sequence > accepted);
    const changed = pending.length !== this.pending.length;
    this.pending = pending;
    if (view.f > this.confirmedFrame || changed) {
      let hasOperations = false;
      for (const operation of this.operations.values()) {
        if (operation.frame > this.confirmedFrame && operation.frame <= view.f) { hasOperations = true; break; }
      }
      const fastClean = !changed && !hasOperations && !view.h && this.cleanPredicted && this.pending.length === 0 && this.world.frame >= view.f && view.f - this.baseline.frame <= 30 && this.checksums.has(view.f);
      if (fastClean) {
        this.confirmedFrame = view.f;
        this.authoritativeCRC = this.checksums.get(view.f)!;
        this.authoritativeView = this.current;
        for (const frame of this.checksums.keys()) if (frame < view.f - 180) this.checksums.delete(frame);
        const elapsed = Math.max(0, Math.floor(now) - this.anchorAt);
        const phase = this.anchorFrame + Math.floor(elapsed * this.tickRate / 1000);
        if (phase < this.confirmedFrame - 6) { this.anchorAt = Math.floor(now); this.anchorFrame = this.confirmedFrame; }
      } else {
        const displayed = this.world.frame;
        if (this.world.frame !== this.baseline.frame) { this.world.restoreMemory(this.baseline); this.rollbacks++; }
        const operations = [...this.operations.values()].sort((left, right) => left.frame - right.frame || left.actor - right.actor || left.sequence - right.sequence);
        let next = 0;
        for (let frame = this.baseline.frame + 1; frame <= view.f; frame++) {
          while (next < operations.length && operations[next].frame < frame) next++;
          while (next < operations.length && operations[next].frame === frame) {
            const command = operations[next++];
            this.world.action(command.actor, command.action);
          }
          this.world.advance();
          this.checksums.set(frame, this.world.crc());
        }
        this.confirmedFrame = view.f;
        this.authoritativeCRC = this.world.crc();
        this.authoritativeView = this.world.view(this.seat);
        this.baseline = this.world.saveMemory(this.baseline);
        this.cleanPredicted = this.pending.length === 0;
        for (const input of this.pending) { input.applied = false; input.frame = Math.max(input.frame, this.confirmedFrame + 1); }
        for (const [key, operation] of this.operations) if (operation.frame <= view.f) this.operations.delete(key);
        for (const frame of this.checksums.keys()) if (frame < view.f - 180) this.checksums.delete(frame);
        const elapsed = Math.max(0, Math.floor(now) - this.anchorAt);
        const phase = this.anchorFrame + Math.floor(elapsed * this.tickRate / 1000);
        if (phase < this.confirmedFrame - 6) { this.anchorAt = Math.floor(now); this.anchorFrame = this.confirmedFrame; }
        const target = Math.min(this.confirmedFrame + this.predictionFrames, Math.max(this.confirmedFrame, displayed));
        this.predictTo(target);
        this.publish(target === this.confirmedFrame ? this.authoritativeView : undefined);
      }
    }
    if (view.h && view.hf !== undefined) {
      if (!/^[a-f0-9]{8}$/.test(view.h) || !Number.isSafeInteger(view.hf)) throw new ResyncRequired('红警校验摘要无效');
      const crc = this.checksums.get(view.hf);
      if (crc !== undefined && crc !== Number.parseInt(view.h, 16)) throw new ResyncRequired('红警规则失步，需要恢复');
    }
    this.step(now);
  }

  step(now = performance.now()) {
    if (this.error) throw this.error;
    const elapsed = Math.max(0, Math.floor(now) - this.anchorAt);
    const target = Math.min(this.confirmedFrame + this.predictionFrames, Math.max(this.confirmedFrame, this.anchorFrame + Math.floor(elapsed * this.tickRate / 1000)));
    if (this.world.frame < target) { this.predictTo(target); this.publish(); }
  }

  private predictTo(target: number) {
    while (this.world.frame < target) {
      const frame = this.world.frame + 1;
      for (const input of this.pending) {
        if (!input.applied && input.frame <= frame) { this.cleanPredicted = false; this.world.action(this.seat, input.action); input.applied = true; }
      }
      if (!this.world.advance()) break;
      if (this.cleanPredicted) this.checksums.set(this.world.frame, this.world.crc());
    }
  }

  private publish(view?: WorldView) {
    this.current = view ?? this.world.view(this.seat);
    this.selected = this.selected.filter(([type, id]) => this.current.objects.some(object => object.type === type && object.id === id && object.owner === this.seat + 12));
    for (const object of this.current.objects) object.selected = object.owner === this.seat + 12 && this.selected.some(([type, id]) => object.type === type && object.id === id);
    this.changed(this.current);
  }
}
