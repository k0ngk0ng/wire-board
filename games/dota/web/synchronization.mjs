import { inflateSync, strFromU8 } from "fflate";
import { DotaMatch } from "../shared/match.mjs";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";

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
    this.operations = [];
    this.unconfirmed = [];
    this.checkpoints = 0;
    this.recovering = false;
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
    const op = decodeOperation(bytes);
    this.messages.push({ type: op.type, bytes: bytes.byteLength });
    if (this.messages.length > 100) this.messages.shift();
    if (op.type === "clock") {
      this.waiting=false;
      this.anchor = { frame: op.frame, time: performance.now() };
      const local = this.hashes.get(op.frame);
      if (local !== undefined && local !== op.sequence) this.recover();
      else {
        this.verifyFrame = op.frame;
        this.verifyHash = op.sequence;
      }
      return;
    }
    this.operations.push(op);
    if (op.actor === this.actor)
      this.unconfirmed = this.unconfirmed.filter(
        (x) => x.sequence > op.sequence,
      );
    if (op.frame > this.state.frame) {
      if (!this.state.apply(op)) {
        this.recover();
        return;
      }
    } else {
      const base = [...this.history.keys()].filter((f) => f < op.frame).at(-1);
      if (base === undefined) {
        this.recover();
        return;
      }
      const end = this.state.frame;
      this.state.restore(this.history.get(base));
      for (const f of this.history.keys()) if (f > base) this.history.delete(f);
      for (const item of this.operations)
        if (
          item.sequence > this.state.sequences[item.actor] &&
          !this.state.apply(item)
        ) {
          this.recover();
          return;
        }
      while (this.state.frame < end) this.step();
    }
    this.predict();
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
    this.verifyFrame = undefined;
    this.verifyHash = undefined;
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
    if (!own && !this.unconfirmed.length) {
      this.prediction = null;
      return;
    }
    const prediction = new DotaMatch(this.grid, this.data, this.state.mode);
    prediction.restore(this.state.checkpoint());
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

  recover() {
    if (this.recovering || this.socket.readyState !== WebSocket.OPEN) return;
    this.recovering = true;
    this.socket.send("checkpoint");
  }

  step() {
    this.state.advance();
    const frame = this.state.frame;
    if (frame % 10 === 0) {
      this.history.set(frame, this.state.checkpoint());
      for (const key of this.history.keys())
        if (key < frame - 120) this.history.delete(key);
      this.operations = this.operations.filter((op) => op.frame > frame - 120);
    }
    if (frame % 20 === 0) {
      const hash = parseInt(this.state.checksum(), 16);
      this.hashes.set(frame, hash);
      this.hashes.delete(frame - 140);
      if (frame === this.verifyFrame && hash !== this.verifyHash)
        this.recover();
    }
  }

  update(time) {
    if (!this.state || this.recovering) return;
    if(this.waiting){this.onChange(this.state,this.state);return;}
    const target =
      this.anchor.frame +
      Math.floor((time - this.anchor.time) / this.tickMs) +
      1;
    if (target - this.state.frame > 120) {
      this.recover();
      return;
    }
    while (this.state.frame < target) this.step();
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
      pending: this.unconfirmed.length,
      maxPayloadBytes: Math.max(0, ...this.messages.map((m) => m.bytes)),
      messages: [...this.messages],
    };
  }
}
