import type { GameInput, WireInput } from "./types.ts";

export const BTN_PASS = 1;
export const BTN_THROUGH = 2;
export const BTN_LOFT = 4;
export const BTN_SHOOT = 8;
export const BTN_SPRINT = 16;
export const BTN_SWITCH = 32;

export const NEUTRAL_INPUT: GameInput = {
  moveX: 0,
  moveY: 0,
  buttons: 0,
  cancel: false,
};

export function isReleaseAction(action: Record<string, unknown>): boolean {
  return (
    action.type === "input" &&
    action.cancel === true &&
    action.moveX === 0 &&
    action.moveY === 0 &&
    action.buttons === 0
  );
}

type ChannelMeta = {
  identity: string;
  epoch: string;
  receivedSeq: number;
  enabled: boolean;
  window: number;
};

export class InputChannel {
  private readonly send: (action: WireInput) => Promise<void>;
  private readonly onError: (message: string) => void;
  private identity = "";
  private epoch = "";
  private seq = 0;
  private enabled = false;
  private window = 0;
  private inFlight = 0;
  private queued: WireInput[] = [];
  private lastSent: GameInput = { ...NEUTRAL_INPUT };
  private lastFlushedButtons = 0;

  constructor(
    send: (action: WireInput) => Promise<void>,
    onError: (message: string) => void,
  ) {
    this.send = send;
    this.onError = onError;
  }

  update(meta: ChannelMeta) {
    if (meta.identity !== this.identity) {
      this.identity = meta.identity;
      this.epoch = meta.epoch;
      this.seq = meta.receivedSeq;
      this.queued = [];
      this.lastSent = { ...NEUTRAL_INPUT };
      this.lastFlushedButtons = 0;
    } else if (meta.receivedSeq > this.seq) {
      this.seq = meta.receivedSeq;
    }
    this.epoch = meta.epoch;
    this.enabled = meta.enabled;
    this.window = meta.window;
    this.flush();
  }

  private isPriority(wire: WireInput): boolean {
    const edgeBits = BTN_PASS | BTN_THROUGH | BTN_LOFT | BTN_SWITCH;
    return wire.cancel || (wire.buttons & edgeBits) !== 0 || wire.buttons !== this.lastFlushedButtons;
  }

  push(input: GameInput): WireInput | undefined {
    if (!this.enabled || !this.epoch || this.window <= 0) return undefined;
    const clamped: GameInput = {
      moveX: Math.max(-1000, Math.min(1000, Math.trunc(input.moveX))),
      moveY: Math.max(-1000, Math.min(1000, Math.trunc(input.moveY))),
      buttons: Math.trunc(input.buttons) & 63,
      cancel: Boolean(input.cancel),
    };
    if (clamped.cancel) {
      clamped.moveX = 0;
      clamped.moveY = 0;
      clamped.buttons = 0;
    }
    const unchanged =
      clamped.moveX === this.lastSent.moveX &&
      clamped.moveY === this.lastSent.moveY &&
      clamped.buttons === this.lastSent.buttons &&
      clamped.cancel === this.lastSent.cancel;
    if (unchanged) return undefined;
    this.seq += 1;
    const wire: WireInput = {
      type: "input",
      epoch: this.epoch,
      seq: this.seq,
      ...clamped,
    };
    this.lastSent = clamped;
    if (clamped.cancel) {
      this.queued = [wire];
    } else {
      const edgeBits = BTN_PASS | BTN_THROUGH | BTN_LOFT | BTN_SWITCH;
      const lastQueued = this.queued[this.queued.length - 1];
      const lastIsPureMove =
        Boolean(lastQueued) &&
        !lastQueued.cancel &&
        (lastQueued.buttons & edgeBits) === 0 &&
        lastQueued.buttons === this.lastFlushedButtons;
      if (
        lastQueued &&
        !lastQueued.cancel &&
        ((lastIsPureMove && this.isPriority(wire)) ||
          ((lastQueued.buttons & edgeBits) === 0 &&
            (clamped.buttons & edgeBits) === 0 &&
            (lastQueued.buttons & BTN_SHOOT) === (clamped.buttons & BTN_SHOOT)))
      ) {
        this.queued[this.queued.length - 1] = wire;
      } else {
        this.queued.push(wire);
        if (this.queued.length > 24) this.queued.shift();
      }
    }
    this.flush();
    return wire;
  }

  release(): WireInput | undefined {
    if (!this.epoch || this.window <= 0) return undefined;
    this.seq += 1;
    const wire: WireInput = {
      type: "input",
      epoch: this.epoch,
      seq: this.seq,
      moveX: 0,
      moveY: 0,
      buttons: 0,
      cancel: true,
    };
    this.lastSent = { ...NEUTRAL_INPUT };
    this.lastFlushedButtons = 0;
    this.queued = [wire];
    this.flush();
    return wire;
  }

  private flush() {
    while (this.inFlight < Math.max(1, this.window) && this.queued.length > 0 && this.window > 0) {
      const head = this.queued[0];
      if (this.inFlight >= 2 && !this.isPriority(head)) {
        break;
      }
      const next = this.queued.shift()!;
      this.lastFlushedButtons = next.cancel ? 0 : next.buttons;
      this.inFlight += 1;
      void this.send(next)
        .catch((error: unknown) => {
          if (error instanceof Error && error.message && !/拥塞|断开|过期/.test(error.message)) {
            this.onError(error.message);
          }
        })
        .finally(() => {
          this.inFlight = Math.max(0, this.inFlight - 1);
          this.flush();
        });
    }
  }
}
