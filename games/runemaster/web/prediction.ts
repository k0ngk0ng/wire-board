import type { GameClock, GameRoom } from "../../../web/src/game-api/module";
import type { PresentationStage, Stone, SwapAction, View } from "./types";

export type SwapPreview = {
  action: SwapAction;
  board: Stone[];
  startedAt: number;
  durationMs: number;
};

let activePreview: SwapPreview | null = null;

export type OperationToken = { generation: number; serial: number };
export type PresentationClock = { scope: string; until: number };

let actualPresentationClock: PresentationClock | null = null;

export function presentationScopeKey(room: GameRoom, data: Pick<View, "session">, clock: Pick<GameClock, "epoch">) {
  return JSON.stringify([room.id, data.session, Math.round(clock.epoch ?? 0), room.you, !!room.spectating, !!room.seats?.[0]?.autoPlay, !!room.seats?.[0]?.bot, !!room.game?.paused]);
}

export class OperationScope {
  private identity: string;
  private epoch = 0;
  private serial = 0;
  private active: OperationToken | null = null;

  constructor(identity: string) {
    this.identity = identity;
  }

  get generation() {
    return this.epoch;
  }

  sync(identity: string) {
    if (identity === this.identity) return false;
    this.identity = identity;
    this.invalidate();
    return true;
  }

  invalidate() {
    this.epoch += 1;
    this.active = null;
  }

  begin(): OperationToken {
    const token = { generation: this.epoch, serial: ++this.serial };
    this.active = token;
    return token;
  }

  owns(token: OperationToken) {
    return this.active === token && token.generation === this.epoch;
  }

  finish(token: OperationToken) {
    if (!this.owns(token)) return false;
    this.active = null;
    return true;
  }
}

export function resetSettledMotion(kind: PresentationStage["kind"], animation: Pick<Animation, "cancel"> | null, dataset: DOMStringMap) {
  if (kind !== "settled") return false;
  animation?.cancel();
  delete dataset.runeMotion;
  return true;
}

export function beginPresentationClock(scope: string, until: number): PresentationClock {
  const clock = { scope, until: Math.max(0, Math.round(until)) };
  actualPresentationClock = clock;
  return clock;
}

export function extendPresentationClock(clock: PresentationClock, until: number) {
  if (actualPresentationClock !== clock) return false;
  clock.until = Math.max(clock.until, Math.round(until));
  return true;
}

export function readPresentationClock(scope: string) {
  return actualPresentationClock?.scope === scope ? actualPresentationClock.until : 0;
}

export function clearPresentationClock(expected: PresentationClock | string) {
  if (!actualPresentationClock || (typeof expected === "string" ? actualPresentationClock.scope !== expected : actualPresentationClock !== expected)) return false;
  actualPresentationClock = null;
  return true;
}

export class PresentationTiming {
  private remainingMs: number;
  private birthMs: number;
  private terminal: boolean;
  private phaseUntil = 0;
  private until = 0;

  constructor(stageDurationMs: number, birthDurationMs: number, terminal: boolean) {
    this.remainingMs = Math.max(0, Math.round(stageDurationMs));
    this.birthMs = Math.max(0, Math.round(birthDurationMs));
    this.terminal = terminal;
  }

  beginStage(now: number, durationMs: number, feedbackMs = 0) {
    const at = Math.max(this.phaseUntil, Math.round(now));
    const duration = Math.max(0, Math.round(durationMs));
    this.remainingMs = Math.max(0, this.remainingMs - duration);
    this.phaseUntil = at + duration;
    this.until = Math.max(this.until, this.phaseUntil + this.remainingMs + this.birthMs, this.terminal ? at + Math.max(0, Math.round(feedbackMs)) : 0);
    return this.until;
  }

  get stageEndAt() {
    return this.phaseUntil;
  }

  get deadline() {
    return this.until;
  }
}

export function setSwapPreview(preview: SwapPreview | null) {
  activePreview = preview;
}

export function getSwapPreview() {
  return activePreview;
}

export function previewSwap(view: View, action: SwapAction, now: number, reduced: boolean): SwapPreview | null {
  if (view.phase !== "playing" || action.type !== "swap" || action.session !== view.session || action.revision !== view.revision) return null;
  const { a, b } = action;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < 0 || a >= view.board.length || b >= view.board.length || a === b) return null;
  if (Math.abs(a % view.columns - b % view.columns) > 1 || Math.abs(Math.floor(a / view.columns) - Math.floor(b / view.columns)) > 1 || view.board[a].frozen || view.board[b].frozen) return null;
  const board = view.board.slice();
  [board[a], board[b]] = [board[b], board[a]];
  return { action: { ...action }, board, startedAt: Math.round(now), durationMs: reduced ? 1 : 160 };
}

export function reconcileSwap(preview: SwapPreview | null, view: View, now: number) {
  if (!preview) return { accepted: false, waitMs: 0 };
  const { action } = preview;
  const event = view.event;
  const board = event.frames[0]?.board ?? view.board;
  const accepted = view.session === action.session && view.revision === action.revision + 1 && event.id === view.revision && event.kind === "swap" && event.a === action.a && event.b === action.b && board.length === preview.board.length && board.every((stone, index) => stone.id === preview.board[index].id && stone.color === preview.board[index].color);
  return { accepted, waitMs: accepted ? Math.max(0, preview.startedAt + preview.durationMs - Math.round(now)) : 0 };
}
