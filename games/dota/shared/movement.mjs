const SCALE = 256;
const CELL = 32;
const ORIGIN = -8192;
const STEP = (295 * SCALE) / 20;
export const ownedAbilityTypes=new Set(["unitAbilityOrder","unitAbilityTarget","unitAbilityPoint"]);
const queuedInventoryOrders = ["unitDropItem", "unitGiveItem", "unitSellItem"];
export const inventoryOperationTypes = new Set(["unitSwapItem", ...queuedInventoryOrders]);
const ownedPoints = new Set(["unitMove", "unitAbilityPoint", "unitDropItem"]);
const ownedTargets = new Set(["unitAttack", "unitAbilityTarget", "unitPickup", "unitGiveItem", "unitSellItem"]);
export const queuedOperationTypes = new Set([
  "move", "attack", "stop", "hold", "patrol", "attackMove",
  "pickup", "cast", "groundCast", "use", "useTarget", "usePoint",
  "unitMove", "unitAttack", "unitStop", "unitHold", "abilityOrder",
  ...ownedAbilityTypes, "unitPickup", ...queuedInventoryOrders,
]);
const CODES = {
  pick: 1,
  move: 2,
  stop: 3,
  clock: 4,
  attack: 5,
  learn: 6,
  buy: 7,
  use: 8,
  cast: 9,
  groundCast: 10,
  attackMove: 11,
  hold: 12,
  restart: 13,
  sell: 14,
  patrol: 15,
  pickup:16,
  useTarget:17,
  usePoint:18,
  unitMove:19,
  unitAttack:20,
  unitStop:21,
  unitHold:22,
  autocastOn:23,
  autocastOff:24,
  abilityOrder:25,
  unitAbilityOrder:26,
  unitAbilityTarget:27,
  unitAbilityPoint:28,
  unitPickup:29,
  buyback:30,
  fortify:31,
  unitSwapItem: 32,
  unitDropItem: 33,
  unitGiveItem: 34,
  unitSellItem: 35,
};
const NAMES = Object.fromEntries(
  Object.entries(CODES).map(([name, code]) => [code, name]),
);
const lengths = {
  move: 20,
  attackMove: 20,
  patrol: 20,
  groundCast: 20,
  buy:16,
  cast: 16,
  pickup:16,
  useTarget:16,
  usePoint:20,
  attack: 16,
  unitMove:20,
  unitAttack:20,
  unitStop:16,
  unitHold:16,
  unitAbilityOrder:16,
  unitAbilityTarget:20,
  unitAbilityPoint:20,
  unitPickup:20,
  unitSwapItem: 16,
  unitDropItem: 20,
  unitGiveItem: 20,
  unitSellItem: 20,
};

function validateUnitOperation({ type, unit, arg, target, x, y }) {
  if (!Number.isSafeInteger(unit) || unit < 1 || unit > 0xffffffff)
    throw Error("单位编号无效");
  if (ownedPoints.has(type) && ![x, y].every(value => Number.isSafeInteger(value) && value >= -8192 && value <= 8191))
    throw Error("单位位置无效");
  if (ownedTargets.has(type) && (!Number.isSafeInteger(target) || target < (type === "unitAttack" ? 0 : 1) || target > 0xffffffff))
    throw Error("目标编号无效");
  if (!inventoryOperationTypes.has(type)) return;
  if (!Number.isSafeInteger(arg) || arg < 64 || arg > 65535)
    throw Error("物品编号无效");
  const source = (arg >> 3) & 7, destination = arg & 7;
  if (source > 5 || destination > 5 || (type === "unitSwapItem" ? source === destination : destination !== 0))
    throw Error("物品格位无效");
}

export function encodeOperation(operation) {
  if (!Object.hasOwn(CODES, operation.type)) throw Error("未知操作");
  if(operation.queue!==undefined&&typeof operation.queue!=="boolean"||operation.queue===true&&!queuedOperationTypes.has(operation.type))throw Error("排队操作无效");
  if(["autocastOn","autocastOff","abilityOrder",...ownedAbilityTypes].includes(operation.type)&&(!Number.isSafeInteger(operation.arg)||operation.arg<0||operation.arg>65535))throw Error("技能命令无效");
  if((operation.type==="buyback"||operation.type==="fortify")&&(operation.arg??0)!==0)throw Error("能量环命令无效");
  const owned=operation.type.startsWith("unit");
  if (owned) validateUnitOperation(operation);
  const length = lengths[operation.type] ?? 12;
  const data = new ArrayBuffer(length);
  const view = new DataView(data);
  view.setUint8(0, CODES[operation.type]|(operation.queue===true?0x80:0));
  view.setUint8(1, operation.actor ?? 0);
  view.setUint16(2, operation.arg ?? 0, true);
  view.setUint32(4, operation.sequence, true);
  view.setUint32(8, operation.frame, true);
  if(owned){view.setUint32(12,operation.unit,true);if(ownedPoints.has(operation.type)){view.setInt16(16,operation.x,true);view.setInt16(18,operation.y,true);}if(ownedTargets.has(operation.type))view.setUint32(16,operation.target,true);return data;}
  if (length === 16) view.setUint32(12, operation.target ?? 0, true);
  if (length === 20) {
    view.setInt32(12, operation.x, true);
    view.setInt32(16, operation.y, true);
  }
  return data;
}

export function decodeOperation(data) {
  if (!(data instanceof ArrayBuffer) || ![12, 16, 20].includes(data.byteLength))
    throw Error("操作包长度无效");
  const view = new DataView(data);
  const opcode=view.getUint8(0),type=NAMES[opcode&0x7f],queue=Boolean(opcode&0x80);
  if (!type || data.byteLength !== (lengths[type] ?? 12))
    throw Error("操作类型无效");
  if(queue&&!queuedOperationTypes.has(type))throw Error("排队操作无效");
  if (type.startsWith("unit")) {
    const operation = {
      type,
      actor: view.getUint8(1),
      arg: view.getUint16(2, true),
      sequence: view.getUint32(4, true),
      frame: view.getUint32(8, true),
      unit: view.getUint32(12, true),
      target: ownedTargets.has(type) ? view.getUint32(16, true) : 0,
      x: ownedPoints.has(type) ? view.getInt16(16, true) : 0,
      y: ownedPoints.has(type) ? view.getInt16(18, true) : 0,
      ...(queue ? { queue: true } : {}),
    };
    validateUnitOperation(operation);
    return operation;
  }
  return {
    type,
    actor: view.getUint8(1),
    arg: view.getUint16(2, true),
    sequence: view.getUint32(4, true),
    frame: view.getUint32(8, true),
    target: data.byteLength === 16 ? view.getUint32(12, true) : 0,
    x: data.byteLength === 20 ? view.getInt32(12, true) : 0,
    y: data.byteLength === 20 ? view.getInt32(16, true) : 0,
    ...(queue?{queue:true}:{}),
  };
}

export function decodeOperations(bytes){
  const result=[];let offset=0;
  while(offset<bytes.byteLength){
    const type=NAMES[bytes[offset]&0x7f];
    if(!type)throw Error("操作类型无效");
    const length=lengths[type]??12;
    if(offset+length>bytes.byteLength)throw Error("操作包长度无效");
    result.push(decodeOperation(bytes.buffer.slice(bytes.byteOffset+offset,bytes.byteOffset+offset+length)));
    offset+=length;
  }
  return result;
}

export class OpenCells {
  constructor() {
    this.items = [];
  }
  push(cell, score) {
    const item = [cell, score];
    let index = this.items.length;
    this.items.push(item);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent][1] <= score) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    const first = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      let index = 0;
      while (index * 2 + 1 < this.items.length) {
        let child = index * 2 + 1;
        if (
          child + 1 < this.items.length &&
          this.items[child + 1][1] < this.items[child][1]
        )
          child++;
        if (last[1] <= this.items[child][1]) break;
        this.items[index] = this.items[child];
        index = child;
      }
      this.items[index] = last;
    }
    return first[0];
  }
}

export class DotaMovement {
  constructor(pathing) {
    const view = new DataView(
      pathing.buffer,
      pathing.byteOffset,
      pathing.byteLength,
    );
    if (
      view.getUint32(0, true) !== 0x5733504d ||
      view.getUint32(8, true) !== 512 ||
      view.getUint32(12, true) !== 512 ||
      pathing.length !== 262160
    )
      throw Error("DotA 通行地图不匹配");
    this.cells = pathing.subarray(16);
    this.clearance = new Uint8Array(512 * 512);
    this.frame = 0;
    this.sequence = 0;
    this.picked = false;
    this.x = -6864 * SCALE;
    this.y = -6784 * SCALE;
    this.route = [];
    this.cursor = 0;
    this.pending = [];
  }

  walkable(x, y) {
    const px = Math.round(x * SCALE);
    const py = Math.round(y * SCALE);
    if(DotaMovement.nativeWalkable)return DotaMovement.nativeWalkable(this.cells,px,py);
    const radius = 24 * SCALE;
    const firstColumn = Math.floor(
      (px - radius - ORIGIN * SCALE) / (CELL * SCALE),
    );
    const firstRow = Math.floor(
      (py - radius - ORIGIN * SCALE) / (CELL * SCALE),
    );
    const lastColumn = Math.floor(
      (px + radius - ORIGIN * SCALE) / (CELL * SCALE),
    );
    const lastRow = Math.floor((py + radius - ORIGIN * SCALE) / (CELL * SCALE));
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        if (column < 0 || row < 0 || column >= 512 || row >= 512) return false;
        if (!(this.cells[row * 512 + column] & 2)) continue;
        const left = (column * CELL + ORIGIN) * SCALE;
        const bottom = (row * CELL + ORIGIN) * SCALE;
        const dx = Math.max(left - px, 0, px - left - CELL * SCALE);
        const dy = Math.max(bottom - py, 0, py - bottom - CELL * SCALE);
        if (dx * dx + dy * dy < radius * radius) return false;
      }
    }
    return true;
  }

  freeCell(column, row) {
    if (column < 0 || column >= 512 || row < 0 || row >= 512) return false;
    const index = row * 512 + column;
    if (!this.clearance[index])
      this.clearance[index] = this.walkable(
        column * CELL + ORIGIN + 16,
        row * CELL + ORIGIN + 16,
      )
        ? 1
        : 2;
    return this.clearance[index] === 1;
  }

  position() {
    return [this.x / SCALE, this.y / SCALE];
  }

  apply(operation) {
    if (
      !Number.isSafeInteger(operation.sequence) ||
      operation.sequence !== this.sequence + 1 ||
      !Number.isSafeInteger(operation.frame) ||
      operation.frame <= this.frame ||
      operation.frame > this.frame + 120 ||
      !["pick", "move", "stop"].includes(operation.type) ||
      (operation.actor ?? 0) !== 0
    )
      return false;
    if (
      operation.type === "move" &&
      (!Number.isSafeInteger(operation.x) ||
        !Number.isSafeInteger(operation.y) ||
        operation.x < -8192 ||
        operation.x >= 8192 ||
        operation.y < -8192 ||
        operation.y >= 8192)
    )
      return false;
    this.sequence = operation.sequence;
    this.pending.push({ ...operation });
    return true;
  }

  findRoute(x, y) {
    if(DotaMovement.nativeRoute)return DotaMovement.nativeRoute(this.cells,this.x,this.y,x,y);
    const startColumn = Math.floor((this.x / SCALE - ORIGIN) / CELL);
    const startRow = Math.floor((this.y / SCALE - ORIGIN) / CELL);
    let endColumn = Math.floor((x - ORIGIN) / CELL);
    let endRow = Math.floor((y - ORIGIN) / CELL);
    const precise = this.walkable(x, y);
    let endpoint;
    if (precise && !this.freeCell(endColumn, endRow)) {
      const candidates = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const column = endColumn + dx, row = endRow + dy;
          if (!this.freeCell(column, row)) continue;
          const cx = column * CELL + ORIGIN + 16, cy = row * CELL + ORIGIN + 16;
          candidates.push({ column, row, cx, cy, cost: (cx-x)**2 + (cy-y)**2 });
        }
      }
      candidates.sort((a,b) => a.cost - b.cost);
      const entry = candidates.find(({cx,cy}) => {
        const steps = Math.max(Math.abs(cx-x), Math.abs(cy-y));
        for (let i = 1; i < steps; i++) {
          if (!this.walkable(cx+(x-cx)*i/steps, cy+(y-cy)*i/steps)) return false;
        }
        return true;
      });
      if (!entry) return [];
      endpoint = [Math.round(x*SCALE), Math.round(y*SCALE)];
      endColumn = entry.column;
      endRow = entry.row;
      x = entry.cx;
      y = entry.cy;
    } else if (!precise) {
      let found = false;
      for (let radius = 1; radius <= 12 && !found; radius++) {
        for (let dy = -radius; dy <= radius && !found; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            if (
              this.walkable(
                (endColumn + dx) * CELL + ORIGIN + 16,
                (endRow + dy) * CELL + ORIGIN + 16,
              )
            ) {
              endColumn += dx;
              endRow += dy;
              x = endColumn * CELL + ORIGIN + 16;
              y = endRow * CELL + ORIGIN + 16;
              found = true;
              break;
            }
          }
        }
      }
      if (!found) return [];
    }
    const target = endRow * 512 + endColumn;
    const start = startRow * 512 + startColumn;
    const costs = new Uint32Array(512 * 512).fill(0xffffffff);
    const parents = new Int32Array(512 * 512).fill(-1);
    const closed = new Uint8Array(512 * 512);
    const queue = new OpenCells();
    costs[start] = 0;
    queue.push(start, 0);
    const directions = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ];
    let searched = 0;
    while (queue.items.length && searched++ < 100000) {
      const cell = queue.pop();
      if (cell === target) {
        const route = endpoint ? [endpoint] : [];
        route.push([Math.round(x * SCALE), Math.round(y * SCALE)]);
        let current = parents[cell];
        while (current !== -1 && current !== start) {
          route.push([
            ((current % 512) * CELL + ORIGIN + 16) * SCALE,
            (Math.floor(current / 512) * CELL + ORIGIN + 16) * SCALE,
          ]);
          current = parents[current];
        }
        return route.reverse();
      }
      if (closed[cell]) continue;
      closed[cell] = 1;
      const column = cell % 512;
      const row = Math.floor(cell / 512);
      for (const [dx, dy] of directions) {
        const cx = column + dx;
        const cy = row + dy;
        if (cx < 0 || cy < 0 || cx >= 512 || cy >= 512) continue;
        const next = cy * 512 + cx;
        if (closed[next] || !this.freeCell(cx, cy)) continue;
        if (dx && dy && (!this.freeCell(cx, row) || !this.freeCell(column, cy)))
          continue;
        const cost = costs[cell] + (dx && dy ? 1414 : 1000);
        if (cost >= costs[next]) continue;
        costs[next] = cost;
        parents[next] = cell;
        const gapX = Math.abs(cx - endColumn);
        const gapY = Math.abs(cy - endRow);
        const estimate =
          Math.min(gapX, gapY) * 1414 + Math.abs(gapX - gapY) * 1000;
        queue.push(next, cost + estimate);
      }
    }
    return [];
  }

  advance(count = 1) {
    for (let step = 0; step < count; step++) {
      this.frame++;
      const pending = this.pending.filter(
        (operation) => operation.frame <= this.frame,
      );
      this.pending = this.pending.filter(
        (operation) => operation.frame > this.frame,
      );
      for (const operation of pending) {
        if (operation.type === "pick") this.picked = true;
        if (operation.type === "move" && this.picked) {
          this.route = this.findRoute(operation.x, operation.y);
          this.cursor = 0;
        }
        if (operation.type === "stop") {
          this.route = [];
          this.cursor = 0;
        }
      }
      let remaining = STEP;
      while (this.picked && remaining > 0 && this.cursor < this.route.length) {
        const point = this.route[this.cursor];
        const dx = point[0] - this.x;
        const dy = point[1] - this.y;
        const distance = Math.round(Math.hypot(dx, dy));
        if (distance <= remaining) {
          this.x = point[0];
          this.y = point[1];
          remaining -= distance;
          this.cursor++;
        } else {
          this.x += Math.trunc((dx * remaining) / distance);
          this.y += Math.trunc((dy * remaining) / distance);
          remaining = 0;
        }
      }
    }
  }

  checkpoint() {
    return {
      frame: this.frame,
      sequence: this.sequence,
      picked: this.picked,
      x: this.x,
      y: this.y,
      route: this.route.map((point) => [...point]),
      cursor: this.cursor,
      pending: this.pending.map((operation) => ({ ...operation })),
    };
  }

  restore(state) {
    Object.assign(this, structuredClone(state));
  }

  checksum() {
    let hash = 2166136261;
    for (const value of [
      this.frame,
      this.x,
      this.y,
      this.cursor,
      Number(this.picked),
    ])
      hash = Math.imul(hash ^ value, 16777619) >>> 0;
    return hash.toString(16).padStart(8, "0");
  }
}
