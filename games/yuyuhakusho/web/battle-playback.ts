import { FRAME_MS, type NetworkView } from "./types";
import type { NetworkWasm, RuntimeView } from "./wasm";
import type { BattleRecord } from "./battle-record";

export type ReplayState =
  "none" | "ready" | "partial" | "playing" | "paused" | "ended" | "failed";

export class BattlePlayback {
  readonly pixels = new Uint8Array(320 * 224 * 4);
  readonly plane = new Uint8Array(320 * 224 * 4);
  view?: RuntimeView;
  index = 0;
  paused = false;
  private last?: number;
  private session: number;
  constructor(
    private api: NetworkWasm,
    asset: number,
    private record: BattleRecord,
    private terminal: NetworkView,
  ) {
    const reply = api.request({
      op: "restoreCheckpoint",
      asset,
      checkpoint: record.checkpoint,
    });
    if (!reply.session) throw Error("回放起点无效");
    this.session = reply.session;
    try {
      if (record.needsReady)
        api.request({ op: "ready", session: this.session });
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  get ended() {
    return this.index === this.record.length;
  }
  toggle() {
    this.paused = !this.paused;
    this.last = undefined;
  }
  sample(now: number) {
    if (this.ended || this.paused) return false;
    if (this.last === undefined) this.last = now - FRAME_MS;
    const due = Math.min(
      8,
      Math.floor((now - this.last) / FRAME_MS),
      this.record.length - this.index,
    );
    if (due < 1) return false;
    for (let i = 0; i < due; i++) {
      const result = this.api.request(
        {
          op: i + 1 === due ? "step" : "advance",
          session: this.session,
          held: this.record.keys(this.index),
          automated: 0,
        },
        this.pixels,
        this.plane,
      );
      if (!result.view) throw Error("回放帧缺失");
      this.view = result.view;
      this.index++;
    }
    this.last += FRAME_MS * due;
    if (this.ended) {
      const final = this.api.request({ op: "digests", session: this.session });
      if (
        final.rulesDigest !== this.terminal.digest ||
        final.presentationDigest !== this.terminal.presentationDigest ||
        final.view?.frame !== this.terminal.frame
      )
        throw Error("回放结果校验失败");
    }
    return true;
  }
  dispose() {
    this.api.request({ op: "dispose", session: this.session });
  }
}
