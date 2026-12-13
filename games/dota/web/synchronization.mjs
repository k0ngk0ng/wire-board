import { inflateSync, strFromU8 } from "fflate";
import { DotaMatch } from "../shared/match.mjs";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";

const clockFrames = 20;
const maxLead = clockFrames + 4;
const maxReplay = 120;
const historyStep = 10;

export class OperationStream {
  constructor(grid, data, onChange, identity) {
    this.grid = grid;
    this.data = data;
    this.identity = identity;
    this.onChange = onChange;
    this.actor = -1;
    this.sequence = 0;
    this.messages = [];
    this.history = new Map();
    this.hashes = new Map();
    this.confirmations = new Map();
    this.operations = [];
    this.unconfirmed = [];
    this.checkpoints = 0;
    this.recovering = false;
    this.recoveries = [];
    this.retry = 0;
    this.room = new URL(location.href).searchParams.get("room") ?? "";
    this.solo =
      new URL(location.href).searchParams.get("practice") ??
      sessionStorage.getItem("dota-practice-room");
    if (!this.solo)
      this.solo = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
    if (!this.room) sessionStorage.setItem("dota-practice-room", this.solo);
    this.storageKey = "dota-match-seat:" + (this.room || this.solo);
    this.ready = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    this.connect();
  }

  connect() {
    const url = new URL("/play", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const token = sessionStorage.getItem(this.storageKey);
    if (token) url.searchParams.set("token", token);
    if (this.room) url.searchParams.set("room", this.room);
    else {
      url.searchParams.set("solo", this.solo);
      if(new URL(location.href).searchParams.get("side")==="1")url.searchParams.set("side","1");
    }
    if (new URL(location.href).searchParams.get("watch") === "1")
      url.searchParams.set("watch", "1");
    this.socket = new WebSocket(url);
    this.socket.binaryType = "arraybuffer";
    this.socket.onmessage = (event) => {
      try {
        this.receive(event.data);
      } catch (error) {
        this.reject(error);
        this.onRejected?.(error.message);
        this.socket.close(1000);
      }
    };
    this.socket.onclose = (event) => {
      this.recovering = true;
      if (event.code === 1000) return;
      if (!this.checkpoints && this.retry >= 3) {
        this.reject(Error("无法连接 DotA 对局"));
        return;
      }
      this.onRejected?.("对局连接中断，正在重新连接");
      setTimeout(
        () => this.connect(),
        Math.min(5000, 300 * 2 ** Math.min(this.retry++, 4)),
      );
    };
  }

  receive(bytes) {
    if (typeof bytes === "string") {
      const message = JSON.parse(bytes);
      if (message.type === "rejected") {
        this.claim = null;
        this.sequence = message.sequence;
        this.unconfirmed = [];
        this.prediction = null;
        this.onRejected?.(message.reason);
      }
      return;
    }
    if (new Uint8Array(bytes)[0] === 254) {
      const packet = JSON.parse(
        strFromU8(inflateSync(new Uint8Array(bytes, 1))),
      );
      this.installCheckpoint(packet);
      return;
    }
    if (this.recovering) return;
    const op = decodeOperation(bytes);
    this.messages.push({ type: op.type, bytes: bytes.byteLength });
    if (this.messages.length > 100) this.messages.shift();
    if (op.type === "clock") {
      this.confirm(op.frame,op.sequence);
      return;
    }
    if (op.frame > this.state.frame + maxReplay) {
      if (this.anchor.frame - this.state.frame > maxReplay || op.frame > this.anchor.frame + maxReplay) {
        this.recover("operation-gap");
        return;
      }
      while (this.state.frame < this.anchor.frame && !this.recovering) this.step();
      if (this.recovering) return;
    }
    if(op.type==="restart"&&this.state.phase==="ended")this.anchor.time=performance.now();
    this.operations.push(op);
    if (op.actor === this.actor)
      this.unconfirmed = this.unconfirmed.filter(
        (x) => x.sequence > op.sequence,
      );
    if (op.frame > this.state.frame) {
      if (!this.state.apply(op)) {
        this.recover("invalid-operation");
        return;
      }
    } else {
      const base = [...this.history.keys()].filter((f) => f < op.frame).at(-1);
      if (base === undefined) {
        this.recover("missing-history");
        return;
      }
      const end = this.state.frame;
      this.state.restore(this.history.get(base));
      for (const f of this.history.keys()) if (f > base) this.history.delete(f);
      for (const f of this.hashes.keys()) if (f > base) this.hashes.delete(f);
      for (const item of this.operations)
        if (
          item.sequence > this.state.sequences[item.actor] &&
          !this.state.apply(item)
        ) {
          this.recover("replay-input");
          return;
        }
      while (this.state.frame < end && !this.recovering) this.step();
    }
    this.predict();
  }

  confirm(frame, hash) {
    const previous = this.anchor;
    if (frame < previous.frame) return;
    if (frame - this.state.frame > maxReplay) {
      this.recover("clock-gap",frame);
      return;
    }
    if (frame > previous.frame || this.waiting) {
      const now = performance.now();
      const expected = previous.time + (frame - previous.frame) * this.tickMs;
      const driftUs = Math.round((now - expected) * 1000);
      const steady = !this.waiting && Math.abs(driftUs) <= Math.round(this.tickMs * 1000);
      this.anchor = {frame,time:steady ? expected + driftUs / 8000 : now};
    }
    this.waiting = false;
    if (frame > this.state.frame) {
      const prior = this.confirmations.get(frame);
      if (prior !== undefined && prior !== hash) this.recover("conflicting-hash",frame);
      else this.confirmations.set(frame,hash);
      return;
    }
    const local = this.digestAt(frame);
    if (local !== hash) this.recover(local===undefined?"missing-history":"hash-mismatch",frame);
  }

  digestAt(frame) {
    if (this.hashes.has(frame)) return this.hashes.get(frame);
    let match = this.state;
    if (frame !== match.frame) {
      const base = [...this.history.keys()].filter(f=>f<=frame).at(-1);
      if (base === undefined) return;
      match = new DotaMatch(this.grid,this.data,this.state.mode);
      match.restore(this.history.get(base));
      for (const op of this.operations) {
        if (op.frame>frame || op.sequence<=match.sequences[op.actor]) continue;
        if (!match.apply(op)) return;
      }
      match.advance(frame-base);
    }
    const hash = parseInt(match.checksum(),16);
    this.hashes.set(frame,hash);
    return hash;
  }

  installCheckpoint(packet) {
    if (packet.identity !== this.identity)
      throw Error("对局数据版本不同，请刷新页面");
    this.tickMs = packet.tickMs;
    this.waiting=packet.waiting===true;
    this.actor = packet.actor;
    this.state = new DotaMatch(this.grid, this.data, packet.mode);
    this.state.restore(packet.state);
    this.sequence = this.state.sequences[this.actor] ?? 0;
    this.anchor = { frame: this.state.frame, time: performance.now() };
    this.history.clear();
    this.hashes.clear();
    this.confirmations.clear();
    this.history.set(this.state.frame, this.state.checkpoint());
    this.operations = [];
    this.unconfirmed = [];
    this.prediction = null;
    this.checkpoints++;
    this.recovering = false;
    this.retry = 0;
    if (packet.token) sessionStorage.setItem(this.storageKey, packet.token);
    this.resolve();
    const claim = this.claim;
    this.claim = null;
    if (claim && this.actor >= 0) this.send(claim.type, claim.fields);
  }

  send(type, fields = {}) {
    if(this.waiting){this.onRejected?.("等待对方进入战场");return false;}
    if (
      !this.state ||
      this.recovering ||
      this.socket.readyState !== WebSocket.OPEN
    ) {
      this.onRejected?.("对局连接尚未恢复");
      return false;
    }
    if (this.actor < 0) {
      if (!this.claim) {
        this.claim = { type, fields };
        this.socket.send("control");
      }
      return false;
    }
    if (this.unconfirmed.length >= 8) return false;
    if (type === "restart" && (this.state.phase !== "ended" ||
      this.unconfirmed.some(op => op.type === "restart") ||
      this.state.pending.some(op => op.type === "restart"))) return false;
    const op = {
      ...fields,
      type,
      actor: this.actor,
      arg: fields.arg ?? 0,
      sequence: this.sequence + 1,
      frame: this.state.frame + 1,
    };
    const bytes = encodeOperation(op);
    this.sequence = op.sequence;
    this.unconfirmed.push(op);
    this.predict();
    this.socket.send(bytes);
    return true;
  }

  predict() {
    const own = this.state.pending.some((op) => op.actor === this.actor);
    if (this.state.phase === "ended" || (!own && !this.unconfirmed.length)) {
      this.prediction = null;
      return;
    }
    const prediction = new DotaMatch(this.grid, this.data, this.state.mode);
    prediction.restoreOwned(this.state.checkpoint());
    for (const op of prediction.pending)
      if (op.actor === this.actor) op.frame = prediction.frame + 1;
    for (const op of this.unconfirmed)
      prediction.apply({ ...op, frame: prediction.frame + 1 });
    prediction.pending.sort(
      (a, b) =>
        a.frame - b.frame || a.actor - b.actor || a.sequence - b.sequence,
    );
    prediction.advance();
    this.prediction = prediction;
  }

  recover(reason="resync",frame=this.anchor?.frame) {
    if (this.recovering || this.socket.readyState !== WebSocket.OPEN) return;
    this.recoveries.push({reason,frame,local:this.state?.frame});
    if (this.recoveries.length>16) this.recoveries.shift();
    this.recovering = true;
    this.socket.send("checkpoint");
  }

  step() {
    this.state.advance();
    const frame = this.state.frame;
    if (frame % historyStep === 0) {
      this.history.set(frame, this.state.checkpoint());
      for (const key of this.history.keys())
        if (key < frame - maxReplay) this.history.delete(key);
      this.operations = this.operations.filter((op) => op.frame > frame - maxReplay);
      for (const key of this.hashes.keys())
        if (key < frame - maxReplay) this.hashes.delete(key);
    }
    if (this.confirmations.has(frame)) {
      const expected = this.confirmations.get(frame);
      this.confirmations.delete(frame);
      if (this.digestAt(frame)!==expected) this.recover("hash-mismatch",frame);
    } else if (frame % clockFrames === 0 && frame > this.anchor.frame) {
      this.digestAt(frame);
    }
  }

  update(time) {
    if (!this.state || this.recovering) return;
    if(this.waiting){this.onChange(this.state,this.state);return;}
    const lead = Math.min(maxLead,Math.max(0,Math.floor((time-this.anchor.time)/this.tickMs)+1));
    const target = this.anchor.frame + lead;
    while (this.state.frame < target && !this.recovering) {
      if(this.state.phase==="ended"&&this.state.frame>=this.anchor.frame&&!this.state.pending.some(op=>op.type==="restart"))break;
      this.step();
    }
    if (this.recovering) return;
    if (this.prediction) {
      if (
        !this.unconfirmed.length &&
        !this.state.pending.some((op) => op.actor === this.actor)
      )
        this.prediction = null;
      else if (this.prediction.frame < this.state.frame + 1)
        this.prediction.advance(this.state.frame + 1 - this.prediction.frame);
    }
    this.onChange(this.prediction ?? this.state, this.state);
  }

  inspect() {
    const unit = this.state?.hero(Math.max(0, this.actor));
    return {
      frame: this.state?.frame ?? 0,
      confirmedFrame: this.anchor?.frame ?? 0,
      controller: this.actor >= 0,
      actor: this.actor,
      position: unit ? [unit.x / 256, unit.y / 256] : null,
      checksum: this.state?.checksum(),
      checkpoints: this.checkpoints,
      recoveries: [...this.recoveries],
      pending: this.unconfirmed.length,
      maxPayloadBytes: Math.max(0, ...this.messages.map((m) => m.bytes)),
      messages: [...this.messages],
    };
  }
}
