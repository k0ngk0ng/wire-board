import type { BallState, MatchEvent, PlayerState, RefereeState, ShootoutState, TeamStats, View } from "./types.ts";

type ObjectValue = Record<string, unknown>;

const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);
const DELTA_KEYS = new Set([
  "schema",
  "epoch",
  "bf",
  "be",
  "f",
  "sa",
  "ei",
  "mc",
  "h",
  "oe",
  "ph",
  "pu",
  "ks",
  "sp",
  "fl",
  "so",
  "ad",
  "ct",
  "sc",
  "st",
  "rs",
  "as",
  "ls",
  "fg",
  "b",
  "r",
  "p",
  "ev",
]);

const PHASES = [
  "countdown",
  "kickoff",
  "play",
  "goal",
  "halftime",
  "throw_in",
  "corner",
  "goal_kick",
  "foul",
  "free_kick",
  "penalty",
  "shootout_aim",
  "shootout_live",
  "shootout_pause",
  "finished",
  "offside",
  "backpass",
] as const;

const PLAYER_ACTIONS = [
  "idle",
  "run",
  "pass",
  "through",
  "loft",
  "shot",
  "tackle",
  "fallen",
  "dive",
  "throw_in",
  "header",
] as const;

const REF_ACTIONS = ["idle", "run", "whistle", "card"] as const;
const CARDS = ["", "yellow", "red", "second_yellow"] as const;
const PASS_KINDS = ["", "pass", "through", "loft"] as const;
const EVENT_KINDS = [
  "pass",
  "through",
  "loft",
  "shot",
  "tackle",
  "save",
  "post",
  "goal",
  "corner",
  "goal_kick",
  "throw_in",
  "foul",
  "yellow_card",
  "red_card",
  "free_kick",
  "penalty",
  "shootout",
  "halftime",
  "overtime",
  "fulltime",
  "whistle",
  "bounce",
  "header",
  "offside",
  "backpass",
] as const;

function fail(): never {
  throw Error("足球实时增量缺少有效基线或格式无效，请重新同步");
}

function own(obj: ObjectValue, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function asObject(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail();
  const keys = Object.keys(value);
  if (keys.length > 64 || keys.some(k => FORBIDDEN.has(k))) fail();
  return value as ObjectValue;
}

function asInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) fail();
  return value;
}

function asNonNegInt(value: unknown): number {
  const n = asInt(value);
  if (n < 0) fail();
  return n;
}

function asArray(value: unknown, maxLen: number): unknown[] {
  if (!Array.isArray(value) || value.length > maxLen) fail();
  return value;
}

function asPair(value: unknown): [number, number] {
  const arr = asArray(value, 2);
  if (arr.length !== 2) fail();
  return [asInt(arr[0]), asInt(arr[1])];
}

function lookupEnum<T extends string>(table: readonly T[], code: unknown): T {
  const idx = asNonNegInt(code);
  if (idx >= table.length) fail();
  return table[idx];
}

function validateSnapshot(value: unknown): View {
  const obj = asObject(value);
  if (obj.schema !== 1 || typeof obj.epoch !== "string" || obj.epoch.length === 0 || obj.epoch.length > 128) fail();
  asNonNegInt(obj.frame);
  asNonNegInt(obj.serverAt);
  asNonNegInt(obj.eventId);
  asArray(obj.players, 32);
  asObject(obj.ball);
  asObject(obj.referee);
  asArray(obj.stats, 2);
  asArray(obj.events, 128);
  return obj as unknown as View;
}

function patchBall(prev: BallState, raw: unknown): BallState {
  const arr = asArray(raw, 17);
  if (arr.length < 2) fail();
  const mask = asNonNegInt(arr[0]);
  if (mask === 0 || (mask & ~65535) !== 0) fail();
  const next: BallState = { ...prev };
  let idx = 1;
  const read = () => {
    if (idx >= arr.length) fail();
    const v = asInt(arr[idx]);
    idx += 1;
    return v;
  };
  if (mask & 1) next.x += read();
  if (mask & 2) next.y += read();
  if (mask & 4) next.z += read();
  if (mask & 8) next.vx = read();
  if (mask & 16) next.vy = read();
  if (mask & 32) next.vz = read();
  if (mask & 64) next.owner = read();
  if (mask & 128) next.lastTouch = read();
  if (mask & 256) next.lastTouchSide = read();
  if (mask & 512) next.controlLockPlayer = read();
  if (mask & 1024) next.controlLockUntil = read();
  if (mask & 2048) next.passTarget = read();
  if (mask & 4096) {
    const v = read();
    if (v === 0) delete next.passTargetX;
    else next.passTargetX = v;
  }
  if (mask & 8192) {
    const v = read();
    if (v === 0) delete next.passTargetY;
    else next.passTargetY = v;
  }
  if (mask & 16384) {
    const kind = lookupEnum(PASS_KINDS, read());
    if (kind === "") delete next.passKind;
    else next.passKind = kind;
  }
  if (mask & 32768) next.passFrom = read();
  if (idx !== arr.length) fail();
  return next;
}

function patchReferee(prev: RefereeState, raw: unknown): RefereeState {
  const arr = asArray(raw, 9);
  if (arr.length < 2) fail();
  const mask = asNonNegInt(arr[0]);
  if (mask === 0 || (mask & ~255) !== 0) fail();
  const next: RefereeState = { ...prev };
  let idx = 1;
  const read = () => {
    if (idx >= arr.length) fail();
    const v = asInt(arr[idx]);
    idx += 1;
    return v;
  };
  if (mask & 1) next.x += read();
  if (mask & 2) next.y += read();
  if (mask & 4) next.vx = read();
  if (mask & 8) next.vy = read();
  if (mask & 16) next.facingX = read();
  if (mask & 32) next.facingY = read();
  if (mask & 64) next.action = lookupEnum(REF_ACTIONS, read());
  if (mask & 128) next.card = lookupEnum(CARDS, read());
  if (idx !== arr.length) fail();
  return next;
}

function patchStats(prev: [TeamStats, TeamStats], raw: unknown): [TeamStats, TeamStats] {
  const rows = asArray(raw, 2);
  const next: [TeamStats, TeamStats] = [prev[0], prev[1]];
  const seen = new Set<number>();
  for (const rowRaw of rows) {
    const row = asArray(rowRaw, 11);
    if (row.length < 3) fail();
    const side = asInt(row[0]);
    if ((side !== 0 && side !== 1) || seen.has(side)) fail();
    seen.add(side);
    const mask = asNonNegInt(row[1]);
    if (mask === 0 || (mask & ~511) !== 0) fail();
    const copy: TeamStats = { ...prev[side] };
    let idx = 2;
    const read = () => {
      if (idx >= row.length) fail();
      const v = asNonNegInt(row[idx]);
      idx += 1;
      return v;
    };
    if (mask & 1) copy.shots = read();
    if (mask & 2) copy.shotsOnTarget = read();
    if (mask & 4) copy.passes = read();
    if (mask & 8) copy.tackles = read();
    if (mask & 16) copy.saves = read();
    if (mask & 32) copy.possessionTicks = read();
    if (mask & 64) copy.fouls = read();
    if (mask & 128) copy.yellowCards = read();
    if (mask & 256) copy.redCards = read();
    if (idx !== row.length) fail();
    next[side] = copy;
  }
  return next;
}

function patchPlayers(prev: PlayerState[], raw: unknown): PlayerState[] {
  const rows = asArray(raw, 32);
  const next = prev.slice();
  const seen = new Set<number>();
  for (const rowRaw of rows) {
    const row = asArray(rowRaw, 16);
    if (row.length < 3) fail();
    const id = asNonNegInt(row[0]);
    if (id >= prev.length || prev[id]?.id !== id || seen.has(id)) fail();
    seen.add(id);
    const mask = asNonNegInt(row[1]);
    if (mask === 0 || (mask & ~16383) !== 0) fail();
    const p: PlayerState = { ...prev[id] };
    let idx = 2;
    const read = () => {
      if (idx >= row.length) fail();
      const v = asInt(row[idx]);
      idx += 1;
      return v;
    };
    if (mask & 1) p.x += read();
    if (mask & 2) p.y += read();
    if (mask & 4) p.vx = read();
    if (mask & 8) p.vy = read();
    if (mask & 16) p.facingX = read();
    if (mask & 32) p.facingY = read();
    if (mask & 64) p.action = lookupEnum(PLAYER_ACTIONS, read());
    if (mask & 128) p.actionTick = read();
    if (mask & 256) p.charge = read();
    if (mask & 512) p.stamina = read();
    if (mask & 1024) {
      const fg = asNonNegInt(read());
      if ((fg & ~3) !== 0) fail();
      p.exhausted = (fg & 1) !== 0;
      p.sentOff = (fg & 2) !== 0;
    }
    if (mask & 2048) p.diveDir = read();
    if (mask & 4096) p.yellowCards = asNonNegInt(read());
    if (mask & 8192) p.keeperHold = asNonNegInt(read());
    if (idx !== row.length) fail();
    next[id] = p;
  }
  return next;
}

function decodeEvents(raw: unknown, baseEvent: number, latestEvent: number): MatchEvent[] {
  const rows = asArray(raw, 128);
  const out: MatchEvent[] = [];
  let prevId = baseEvent;
  for (const rowRaw of rows) {
    const row = asArray(rowRaw, 7);
    if (row.length !== 7) fail();
    const id = asNonNegInt(row[0]);
    if (id <= prevId || id > latestEvent) fail();
    prevId = id;
    out.push({
      id,
      frame: asNonNegInt(row[1]),
      kind: lookupEnum(EVENT_KINDS, row[2]),
      actor: asInt(row[3]),
      side: asInt(row[4]),
      x: asInt(row[5]),
      y: asInt(row[6]),
    });
  }
  return out;
}

function validateShootout(raw: unknown): ShootoutState {
  const obj = asObject(raw);
  asNonNegInt(obj.round);
  asNonNegInt(obj.turn);
  asInt(obj.kickerSide);
  asInt(obj.kickerId);
  asInt(obj.keeperId);
  asPair(obj.goals);
  asPair(obj.kicksTaken);
  const hist = asArray(obj.history, 2);
  if (hist.length !== 2) fail();
  for (const sideHist of hist) {
    for (const item of asArray(sideHist, 64)) {
      if (typeof item !== "string" || item.length > 32) fail();
    }
  }
  asPair(obj.nextIndex);
  if (typeof obj.shotLaunched !== "boolean") fail();
  if (own(obj, "lastOutcome") && typeof obj.lastOutcome !== "string") fail();
  return obj as unknown as ShootoutState;
}

export function mergeFootballStreamData(previous: unknown, incoming: unknown): unknown {
  const packet = asObject(incoming);
  if (packet.schema === 1) {
    return validateSnapshot(packet);
  }
  if (packet.schema !== 2) fail();
  for (const key of Object.keys(packet)) {
    if (!DELTA_KEYS.has(key)) fail();
  }
  const base = validateSnapshot(previous);
  if (packet.epoch !== base.epoch) fail();
  const bf = asNonNegInt(packet.bf);
  const be = asNonNegInt(packet.be);
  const frame = asNonNegInt(packet.f);
  const serverAt = asNonNegInt(packet.sa);
  if (bf !== base.frame || be !== base.eventId || frame < base.frame) fail();
  const eventId = own(packet, "ei") ? asNonNegInt(packet.ei) : base.eventId;
  if (eventId < base.eventId) fail();

  const next: View = {
    ...base,
    schema: 1,
    frame,
    serverAt,
    eventId,
    events: own(packet, "ev") ? decodeEvents(packet.ev, be, eventId) : [],
    recover: false,
  };

  if (own(packet, "mc")) next.matchClockFrame = asNonNegInt(packet.mc);
  if (own(packet, "h")) next.half = asNonNegInt(packet.h);
  if (own(packet, "oe")) next.overtimeEndFrame = asNonNegInt(packet.oe);
  if (own(packet, "ph")) next.phase = lookupEnum(PHASES, packet.ph);
  if (own(packet, "pu")) next.phaseUntil = asNonNegInt(packet.pu);
  if (own(packet, "ks")) next.kickoffSide = asInt(packet.ks);
  if (own(packet, "sp")) {
    const sp = asArray(packet.sp, 5);
    if (sp.length !== 5) fail();
    next.setPieceSide = asInt(sp[0]);
    next.setPieceX = asInt(sp[1]);
    next.setPieceY = asInt(sp[2]);
    next.setPieceTaker = asInt(sp[3]);
    const ready = asInt(sp[4]);
    if (ready !== 0 && ready !== 1) fail();
    next.setPieceReady = ready === 1;
  }
  if (own(packet, "fl")) {
    const fl = asArray(packet.fl, 3);
    if (fl.length !== 3) fail();
    next.foulActor = asInt(fl[0]);
    const card = lookupEnum(CARDS, fl[1]);
    if (card === "") delete next.foulCard;
    else next.foulCard = card;
    const isPen = asInt(fl[2]);
    if (isPen !== 0 && isPen !== 1) fail();
    if (isPen === 0) delete next.foulIsPenalty;
    else next.foulIsPenalty = true;
  }
  if (own(packet, "so")) {
    const so = asObject(packet.so);
    for (const key of Object.keys(so)) {
      if (key !== "c" && key !== "v") fail();
    }
    if (so.c === true) {
      delete next.shootout;
    } else if (own(so, "v")) {
      next.shootout = validateShootout(so.v);
    } else {
      fail();
    }
  }
  if (own(packet, "ad")) next.attackDir = asPair(packet.ad);
  if (own(packet, "ct")) next.controlled = asPair(packet.ct);
  if (own(packet, "sc")) next.score = asPair(packet.sc);
  if (own(packet, "st")) next.stats = patchStats(base.stats, packet.st);
  if (own(packet, "rs")) next.receivedSeq = asPair(packet.rs);
  if (own(packet, "as")) next.appliedSeq = asPair(packet.as);
  if (own(packet, "ls")) next.lastScorer = asInt(packet.ls);
  if (own(packet, "fg")) {
    const fg = asNonNegInt(packet.fg);
    if ((fg & ~3) !== 0) fail();
    next.finished = (fg & 1) !== 0;
    next.canAct = (fg & 2) !== 0;
  }
  if (own(packet, "b")) next.ball = patchBall(base.ball, packet.b);
  if (own(packet, "r")) next.referee = patchReferee(base.referee, packet.r);
  if (own(packet, "p")) next.players = patchPlayers(base.players, packet.p);

  return next;
}
