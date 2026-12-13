import { decodeWindow } from "./network-stream.ts";
import type { InputWindow } from "./types";
export class BattleRecord {
  private windows: string[] = [];
  private start = 0n;
  checkpoint = "";
  needsReady = false;
  get length() {
    return this.windows.length;
  }
  get partial() {
    return this.start > 0n;
  }
  restore(
    checkpoint: string,
    frame: bigint,
    loading: boolean,
    window?: InputWindow,
  ) {
    const cursor = this.start + BigInt(this.length);
    if (this.checkpoint && frame === cursor) return;
    if (
      this.checkpoint &&
      frame > cursor &&
      window?.frameCount &&
      BigInt(window.firstFrame) <= cursor + 1n
    ) {
      this.append(window, frame);
      return;
    }
    this.checkpoint = checkpoint;
    this.needsReady = loading;
    this.windows = [];
    this.start = frame;
  }
  append(window: InputWindow, end: bigint) {
    const cursor = this.start + BigInt(this.length);
    if (end <= cursor) return;
    const { first, values } = decodeWindow(window, end);
    if (
      !values.length ||
      first > cursor + 1n ||
      values.some((value) => value.charCodeAt(0) !== 0)
    )
      throw Error("回放缺帧");
    this.windows.push(
      ...values
        .slice(Number(cursor + 1n - first))
        .map((value) => value.slice(1)),
    );
  }
  keys(index: number) {
    const item = this.windows[index];
    if (!item) throw Error("回放帧无效");
    return [0, 2, 4, 6].map(
      (i) => item.charCodeAt(i) * 256 + item.charCodeAt(i + 1),
    );
  }
}
