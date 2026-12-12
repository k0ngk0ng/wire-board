export type WorldAction = { kind: string; units?: [number, number][]; objectType?: number; id?: number; x?: number; y?: number; x2?: number; y2?: number };
export type WorldObject = { id: number; type: number; name: string; asset: string; owner: number; color: number; x: number; y: number; centerX: number; centerY: number; cellX: number; cellY: number; width: number; height: number; frame: number; flags: number; strength: number; maxStrength: number; sort: number; selected: boolean; selectable: boolean; deployable: boolean; sub: number };
export type WorldBuildable = { name: string; buildableType: number; id: number; type: number; cost: number; power: number; progress: number; completed: boolean; constructing: boolean; hold: boolean; busy: boolean; cells: number[] };
export type WorldView = { chronoTarget: boolean; faction: number; frame: number; starts: [number, number][]; credits: number; power: number; demand: number; allies: number; map: { x: number; y: number; width: number; height: number }; fog: string; objects: WorldObject[]; buildables: WorldBuildable[]; placement: string };

type NativeExports = WebAssembly.Exports & { memory: WebAssembly.Memory; raWorldAdvance: () => number; raWorldCRC: () => number; raWorldView: (seat: number) => number; raWorldControlView: (seat: number) => number; raWorldAudio: (seat: number, after: number) => number; raWorldAction: (...values: number[]) => number };
export type AudioEvent = { sequence: number; frame: number; kind: number; player: number; name: string; x: number; y: number; priority: number };
export type AudioFeed = { cursor: number; events: AudioEvent[] };

export type MemorySnapshot = { owner: object; frame: number; memory: Uint8Array; descriptors: [number, OpenFile][]; nextDescriptor: number };

type OpenFile = { name: string; data: Uint8Array; offset: number };

const actionKinds = ['select', 'command', 'build', 'hold', 'cancel', 'placement', 'place', 'stop', 'area', 'sell', 'repair', 'guard', 'scatter', 'selectAdd', 'dismiss', 'forceAttack', 'forceMove', 'special'];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', data.slice().buffer));
const equalBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((value, index) => value === right[index]);

class MemoryWasi {
  memory!: WebAssembly.Memory;
  frame = 0;
  files: Map<string, Uint8Array>;
  descriptors = new Map<number, OpenFile>();
  nextDescriptor = 4;

  constructor(files: Map<string, Uint8Array>) {
    this.files = files;
  }

  bytes() { return new Uint8Array(this.memory.buffer); }
  data() { return new DataView(this.memory.buffer); }
  path(pointer: number, length: number) {
    const value = decoder.decode(this.bytes().subarray(pointer, pointer + length)).replace(/^\/game\//, '').replace(/^\.\//, '');
    return /^[A-Z0-9_-]{1,16}\.[A-Z0-9]{1,3}$/.test(value) ? value : '';
  }

  imports = {
    clock_time_get: (clock: number, precision: bigint, output: number) => {
      const nanos = BigInt(this.frame) * 1000000000n / 15n;
      this.data().setBigUint64(output, (clock === 0 ? 1700000000000000000n : 0n) + nanos, true);
      return 0;
    },
    fd_close: (descriptor: number) => this.descriptors.delete(descriptor) ? 0 : descriptor <= 3 ? 0 : 8,
    fd_fdstat_get: (descriptor: number, output: number) => {
      if (descriptor > 3 && !this.descriptors.has(descriptor)) return 8;
      this.bytes().fill(0, output, output + 24);
      this.data().setUint8(output, descriptor === 3 ? 3 : descriptor < 3 ? 2 : 4);
      this.data().setBigUint64(output + 8, 0x1fffffn, true);
      this.data().setBigUint64(output + 16, 0x1fffffn, true);
      return 0;
    },
    fd_fdstat_set_flags: (descriptor: number, flags: number) => flags === 0 && (descriptor <= 3 || this.descriptors.has(descriptor)) ? 0 : 69,
    fd_prestat_get: (descriptor: number, output: number) => {
      if (descriptor !== 3) return 8;
      this.bytes().fill(0, output, output + 8);
      this.data().setUint32(output + 4, 5, true);
      return 0;
    },
    fd_prestat_dir_name: (descriptor: number, output: number, length: number) => {
      if (descriptor !== 3) return 8;
      if (length < 5) return 28;
      this.bytes().set(encoder.encode('/game'), output);
      return 0;
    },
    fd_read: (descriptor: number, vectors: number, count: number, output: number) => {
      const file = this.descriptors.get(descriptor);
      if (!file || count > 4096) return 8;
      let read = 0;
      for (let index = 0; index < count; index++) {
        const pointer = this.data().getUint32(vectors + index * 8, true);
        const length = this.data().getUint32(vectors + index * 8 + 4, true);
        const size = Math.min(length, Math.max(0, file.data.length - file.offset));
        this.bytes().set(file.data.subarray(file.offset, file.offset + size), pointer);
        file.offset += size;
        read += size;
      }
      this.data().setUint32(output, read, true);
      return 0;
    },
    fd_seek: (descriptor: number, delta: bigint, whence: number, output: number) => {
      const file = this.descriptors.get(descriptor);
      if (!file) return 8;
      const offset = delta + (whence === 1 ? BigInt(file.offset) : whence === 2 ? BigInt(file.data.length) : 0n);
      if (whence > 2 || offset < 0n || offset > 33554432n) return 28;
      file.offset = Number(offset);
      this.data().setBigUint64(output, offset, true);
      return 0;
    },
    fd_write: (descriptor: number, vectors: number, count: number, output: number) => {
      if (descriptor !== 1 && descriptor !== 2) return 69;
      if (count > 4096) return 28;
      let written = 0;
      for (let index = 0; index < count; index++) written += this.data().getUint32(vectors + index * 8 + 4, true);
      this.data().setUint32(output, written, true);
      return 0;
    },
    fd_readdir: (descriptor: number, output: number, length: number, cookie: bigint, used: number) => {
      if (descriptor !== 3 || cookie < 0n || cookie > 65535n) return 8;
      const names = [...this.files.keys()].sort();
      let offset = 0;
      for (let index = Number(cookie); index < names.length; index++) {
        const name = encoder.encode(names[index]);
        const record = new Uint8Array(24 + name.length);
        const view = new DataView(record.buffer);
        view.setBigUint64(0, BigInt(index + 1), true);
        view.setBigUint64(8, BigInt(index + 1), true);
        view.setUint32(16, name.length, true);
        view.setUint8(20, 4);
        record.set(name, 24);
        const size = Math.min(record.length, length - offset);
        this.bytes().set(record.subarray(0, size), output + offset);
        offset += size;
        if (size < record.length) break;
      }
      this.data().setUint32(used, offset, true);
      return 0;
    },
    path_filestat_get: (descriptor: number, flags: number, pointer: number, length: number, output: number) => {
      if (descriptor !== 3) return 8;
      const name = this.path(pointer, length);
      const file = this.files.get(name);
      if (!file) return 44;
      this.bytes().fill(0, output, output + 64);
      this.data().setUint8(output + 16, 4);
      this.data().setBigUint64(output + 24, 1n, true);
      this.data().setBigUint64(output + 32, BigInt(file.length), true);
      return 0;
    },
    path_open: (descriptor: number, flags: number, pointer: number, length: number, openFlags: number, rights: bigint, inherited: bigint, fdFlags: number, output: number) => {
      if (descriptor !== 3) return 8;
      if ((openFlags & 9) !== 0 || (rights & 64n) !== 0n || fdFlags !== 0) return 69;
      const name = this.path(pointer, length);
      const data = this.files.get(name);
      if (!data) return 44;
      const handle = this.nextDescriptor++;
      if (this.descriptors.size >= 64) return 33;
      this.descriptors.set(handle, { name, data, offset: 0 });
      this.data().setUint32(output, handle, true);
      return 0;
    },
    path_unlink_file: () => 69,
    poll_oneoff: () => 52,
    proc_exit: (code: number) => { throw new Error(`红警运行时退出：${code}`); },
  };
}

export class NativeWorld {
  api: NativeExports;
  wasi: MemoryWasi;
  frame: number;
  private memoryOwner = {};
  private module: WebAssembly.Module;

  private constructor(api: NativeExports, wasi: MemoryWasi, frame: number, module: WebAssembly.Module) {
    this.module = module;
    this.api = api;
    this.wasi = wasi;
    this.frame = frame;
    this.wasi.frame = frame;
  }

  static async create(program: Uint8Array, resources: Map<string, Uint8Array>, checkpoint: Uint8Array) {
    if (checkpoint.length < 113 || checkpoint.length > 33554432 || decoder.decode(checkpoint.subarray(0, 8)) !== 'RAWC0001') throw new Error('红警恢复数据格式无效');
    const header = new DataView(checkpoint.buffer, checkpoint.byteOffset, 80);
    const frame = header.getUint32(72, true);
    const length = header.getUint32(76, true);
    if (frame > 1296000 || length < 67108864 || length > 134217728 || length % 65536 !== 0) throw new Error('红警恢复数据超出范围');
    if (!equalBytes(await sha256(program), checkpoint.subarray(8, 40))) throw new Error('红警规则版本不一致');
    if (!equalBytes(await sha256(checkpoint.subarray(0, -32)), checkpoint.subarray(-32))) throw new Error('红警恢复数据校验失败');
    const files = new Map<string, Uint8Array>();
    const identities: Uint8Array[] = [];
    let total = 0;
    for (const name of [...resources.keys()].sort()) {
      if (!/^[A-Z0-9_-]{1,16}\.[A-Z0-9]{1,3}$/.test(name)) throw new Error('红警规则资源名称无效');
      const data = resources.get(name)!.slice();
      total += data.length;
      if (data.length > 33554432 || total > 67108864) throw new Error('红警规则资源超出范围');
      files.set(name, data);
      identities.push(encoder.encode(name + '\0'), await sha256(data));
    }
    const identity = new Uint8Array(identities.reduce((sum, bytes) => sum + bytes.length, 0));
    let identityOffset = 0;
    for (const bytes of identities) { identity.set(bytes, identityOffset); identityOffset += bytes.length; }
    if (!equalBytes(await sha256(identity), checkpoint.subarray(40, 72))) throw new Error('红警规则资源版本不一致');
    const compressed = checkpoint.subarray(80, -32).slice().buffer;
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const restored = new Uint8Array(length);
    let offset = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      if (offset + result.value.length > length) { await reader.cancel(); throw new Error('红警恢复数据解压超出范围'); }
      restored.set(result.value, offset);
      offset += result.value.length;
    }
    if (offset !== length) throw new Error('红警恢复数据不完整');
    const wasi = new MemoryWasi(files);
    const module = await WebAssembly.compile(program.slice().buffer);
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.imports });
    const api = instance.exports as NativeExports;
    if (!(api.memory instanceof WebAssembly.Memory) || typeof api.raWorldCRC !== 'function') throw new Error('红警规则接口不完整');
    if (length > api.memory.buffer.byteLength) api.memory.grow((length - api.memory.buffer.byteLength) / 65536);
    new Uint8Array(api.memory.buffer).set(restored);
    wasi.memory = api.memory;
    return new NativeWorld(api, wasi, frame, module);
  }

  fork() {
    const wasi = new MemoryWasi(this.wasi.files);
    const instance = new WebAssembly.Instance(this.module, { wasi_snapshot_preview1: wasi.imports });
    const api = instance.exports as NativeExports;
    wasi.memory = api.memory;
    const replica = new NativeWorld(api, wasi, this.frame, this.module);
    replica.copyFrom(this);
    return replica;
  }

  copyFrom(source: NativeWorld) {
    if (this.module !== source.module || this.wasi.files !== source.wasi.files || this === source) throw new Error('红警预测实例不匹配');
    this.restoreMemory({
      owner: this.memoryOwner, frame: source.frame, memory: source.wasi.bytes(),
      descriptors: [...source.wasi.descriptors], nextDescriptor: source.wasi.nextDescriptor,
    });
  }

  saveMemory(reuse?: MemorySnapshot): MemorySnapshot {
    const bytes = new Uint8Array(this.api.memory.buffer);
    const snapshot = reuse?.owner === this.memoryOwner && reuse.memory.length === bytes.length ? reuse : { owner: this.memoryOwner, frame: this.frame, memory: new Uint8Array(bytes.length), descriptors: [] as [number, OpenFile][], nextDescriptor: 4 };
    snapshot.memory.set(bytes);
    snapshot.frame = this.frame;
    snapshot.descriptors = [...this.wasi.descriptors].map(([id, file]) => [id, { ...file }]);
    snapshot.nextDescriptor = this.wasi.nextDescriptor;
    return snapshot;
  }

  restoreMemory(snapshot: MemorySnapshot) {
    if (snapshot.owner !== this.memoryOwner || snapshot.memory.length < 67108864 || snapshot.memory.length > 134217728 || snapshot.memory.length % 65536 !== 0 || !Number.isInteger(snapshot.frame) || snapshot.frame < 0 || snapshot.frame > 1296000) throw new Error('红警本地检查点无效');
    if (snapshot.memory.length > this.api.memory.buffer.byteLength) this.api.memory.grow((snapshot.memory.length - this.api.memory.buffer.byteLength) / 65536);
    const bytes = new Uint8Array(this.api.memory.buffer);
    bytes.set(snapshot.memory);
    if (bytes.length > snapshot.memory.length) bytes.fill(0, snapshot.memory.length);
    this.frame = snapshot.frame;
    this.wasi.frame = snapshot.frame;
    this.wasi.descriptors = new Map(snapshot.descriptors.map(([id, file]) => [id, { ...file }]));
    this.wasi.nextDescriptor = snapshot.nextDescriptor;
  }

  advance() {
    this.wasi.frame = this.frame + 1;
    if (this.api.raWorldAdvance() !== 0) { this.frame++; return true; }
    this.wasi.frame = this.frame;
    return false;
  }

  crc() { return this.api.raWorldCRC() >>> 0; }

  view(seat: number, controls = false): WorldView {
    if (!Number.isInteger(seat) || seat < 0 || seat > 7) throw new Error('无效的红警席位');
    const pointer = controls ? this.api.raWorldControlView(seat) : this.api.raWorldView(seat);
    if (pointer === 0) throw new Error('红警画面投影失败');
    const bytes = new Uint8Array(this.api.memory.buffer);
    let end = pointer;
    const limit = Math.min(pointer + 2097152, bytes.length);
    while (end < limit && bytes[end] !== 0) end++;
    if (end === limit) throw new Error('红警画面投影超出范围');
    return JSON.parse(decoder.decode(bytes.subarray(pointer, end))) as WorldView;
  }

  audio(seat: number, after = 0): AudioFeed {
    if (!Number.isInteger(seat) || seat < 0 || seat > 7 || !Number.isInteger(after) || after < 0) throw new Error('无效的红警听众席位');
    const pointer = this.api.raWorldAudio(seat, after);
    if (!pointer) throw new Error('无法读取红警音效事件');
    const bytes = new Uint8Array(this.api.memory.buffer);
    let end = pointer;
    const limit = Math.min(bytes.length, pointer + 2097152);
    while (end < limit && bytes[end] !== 0) end++;
    if (end === limit) throw new Error('红警音效事件超出范围');
    return JSON.parse(decoder.decode(bytes.subarray(pointer, end))) as AudioFeed;
  }

  action(seat: number, action: WorldAction) {
    const kind = actionKinds.indexOf(action.kind);
    if (!Number.isInteger(seat) || seat < 0 || seat > 7 || kind < 0) throw new Error('无效的红警操作');
    const values = [seat, kind, action.objectType ?? 0, action.id ?? 0, action.x ?? 0, action.y ?? 0, action.x2 ?? 0, action.y2 ?? 0];
    if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 65535) || values[2] > 40) throw new Error('无效的红警操作');
    if (action.units?.length) {
      if (action.units.length > 64 || ![1, 7, 11, 12, 15, 16].includes(kind)) throw new Error('红警单位集合无效');
      for (let index = 0; index < action.units.length; index++) {
        const [type, id] = action.units[index];
        if (!Number.isInteger(type) || !Number.isInteger(id) || type < 0 || type > 40 || id < 0 || id > 65535 || this.api.raWorldAction(seat, index === 0 ? 0 : 13, type, id, 0, 0, 0, 0) !== 1) throw new Error('红警规则拒绝单位选择');
      }
    }
    if ([1, 15, 16].includes(kind) && values[2] > 0) {
      const target = this.view(seat).objects.find(object => object.type === values[2] - 1 && object.id === values[3] && object.sub === 0 && object.selectable && object.centerX >= 0 && object.centerX <= 3072 && object.centerY >= 0 && object.centerY <= 3072);
      if (!target) return;
      values[4] = target.centerX; values[5] = target.centerY;
    }
    if (this.api.raWorldAction(...values) !== 1) throw new Error('红警规则拒绝操作');
  }
}
