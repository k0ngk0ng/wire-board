import type { PresentationStage, RuneEvent, Stone } from "./types";
import type { PresentationFrame, PresentationSnapshot, RoomPresentation } from "../../../web/src/game-api/module";
import type { View } from "./types";
import { dropDuration, fallMoves } from "./motion";
import { clearPresentationClock, getSwapPreview, presentationScopeKey, readPresentationClock, reconcileSwap } from "./prediction";

export { dropDuration };

export function createSequence(event: RuneEvent, finalBoard: Stone[], reduced: boolean): PresentationStage[] {
  const stages: PresentationStage[] = [];
  const empty = { matched: [], groups: 0, combo: 0, scoreDelta: 0, spiritDelta: 0 };
  if (event.kind === "swap") stages.push({ ...empty, kind: "swap", board: event.frames[0]?.board ?? finalBoard, durationMs: reduced ? 1 : 160 });
  for (let index = 0; index < event.frames.length; index += 1) {
    const frame = event.frames[index];
    stages.push({ ...frame, kind: "match", scoreDelta: 0, spiritDelta: 0, durationMs: reduced ? 1 : 150 });
    stages.push({ ...frame, kind: "clear", durationMs: reduced ? 60 : 350 });
    const nextBoard = event.frames[index + 1]?.board ?? finalBoard;
    const born = index === event.frames.length - 1 ? new Set(newSpiritIds(event, finalBoard)) : new Set<number>();
    const fallBoard = born.size ? nextBoard.map(stone => born.has(stone.id) ? { ...stone, spirit: false } : stone) : nextBoard;
    stages.push({ ...empty, kind: "fall", board: fallBoard, durationMs: reduced ? 1 : fallDuration(frame.board, nextBoard, 5) });
  }
  stages.push({ ...empty, kind: "settled", board: finalBoard, durationMs: 0 });
  return stages;
}

export function feedbackDuration(frame: { groups: number; combo: number; scoreDelta: number; spiritDelta: number }) {
  const count = Number(frame.groups > 1) + Number(frame.combo > 1) + Number(frame.scoreDelta > 0) + Number(frame.spiritDelta > 0);
  return count ? 1000 + (count - 1) * 150 : 0;
}

export function newSpiritIds(event: RuneEvent, board: Stone[]) {
  return event.frames.length ? board.filter(stone => stone.spirit && stone.spiritLife === 5).map(stone => stone.id) : [];
}

export function presentationDuration(event: RuneEvent, board: Stone[], reduced: boolean, terminal: boolean) {
  let elapsed = 0;
  let textEnd = 0;
  for (const stage of createSequence(event, board, reduced)) {
    if (stage.kind === "clear") textEnd = Math.max(textEnd, elapsed + feedbackDuration(stage));
    elapsed += stage.durationMs;
  }
  if (newSpiritIds(event, board).length) elapsed += reduced ? 1 : 700;
  return terminal ? Math.max(elapsed, textEnd) : elapsed;
}

function fallDuration(before: Stone[], after: Stone[], columns: number) {
  let maximum = 0;
  for (const movement of fallMoves(before, after, columns).values()) maximum = Math.max(maximum, movement.durationMs);
  return maximum;
}

export class EventCursor {
  private session: string;
  private id: number;

  constructor(session: string, id: number) {
    this.session = session;
    this.id = id;
  }

  observe(session: string, id: number) {
    if (session !== this.session) {
      this.session = session;
      this.id = id;
      return false;
    }
    if (id <= this.id) return false;
    const sequential = id === this.id + 1;
    this.id = id;
    return sequential;
  }
}

export function createRoomPresentation(reduced: boolean): RoomPresentation {
  let snapshot: PresentationSnapshot | null = null;
  let cursor: EventCursor | null = null;
  let until = 0;
  let scope = "";
  let eventId = 0;
  const sample = (now: number): PresentationFrame => {
    if (!snapshot) throw new Error("呈现尚未初始化");
    const effectiveUntil = Math.max(until, readPresentationClock(scope));
    const blocked = Math.round(now) < effectiveUntil;
    if (!blocked) return { ...snapshot, blocked: false };
    const game = snapshot.room.game;
    return {
      clock: snapshot.clock,
      room: game?.finished ? { ...snapshot.room, status: "playing", game: { ...game, finished: false } } : snapshot.room,
      blocked: true,
      wakeAt: effectiveUntil,
    };
  };
  return {
    update(next, now, reset) {
      snapshot = next;
      const currentAt = Math.round(now);
      const data = next.room.game?.data as View | undefined;
      const nextScope = data ? presentationScopeKey(next.room, data, next.clock) : "";
      if (reset || scope !== nextScope || !cursor || !data?.event) {
        clearPresentationClock(scope);
        clearPresentationClock(nextScope);
        scope = nextScope;
        cursor = data?.event ? new EventCursor(data.session, data.event.id) : null;
        eventId = data?.event?.id ?? 0;
        until = 0;
      } else if (eventId !== data.event.id) {
        eventId = data.event.id;
        if (cursor.observe(data.session, data.event.id)) {
          const predicted = reconcileSwap(getSwapPreview(), data, currentAt);
          const duration = Math.max(0, presentationDuration(data.event, data.board, reduced, !!next.room.game?.finished || data.phase === "retry") - (predicted.accepted ? (reduced ? 1 : 160) - predicted.waitMs : 0));
          until = Math.max(currentAt, until) + duration;
        } else {
          clearPresentationClock(scope);
          until = 0;
        }
      }
      return sample(currentAt);
    },
    sample,
  };
}
