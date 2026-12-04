import { BTN_LOFT, BTN_PASS, BTN_SHOOT, BTN_SPRINT, NEUTRAL_INPUT } from "./input.ts";
import type { GameInput, MatchEvent, PlayerState, View } from "./types.ts";

const FPS = 60;
const PITCH_HALF_X = 52500;
const PITCH_HALF_Y = 34000;
const PENALTY_BOX_DEPTH = 16500;
const PENALTY_BOX_HALF_Y = 20160;
const GOAL_HALF_Y = 3660;
const DRIBBLE_OFFSET = 480;
const BALL_RADIUS = 110;
const ACCEL_STEP = 18;
const DRIBBLE_SPEED = 105;
const DRIBBLE_SPRINT = 155;
const OFF_BALL_SPEED = 114;
const OFF_BALL_SPRINT = 166;
const KEEPER_HOLD_SPEED = 88;
const CHARGE_SPEED = 45;
const MAX_CHARGE = 60;
const MAX_STAMINA = 1000;
const STAMINA_RECOVER_CLEAR = 200;
const STAMINA_DRAIN_SPRINT = 2;
const STAMINA_RECOVER_JOG = 2;
const STAMINA_RECOVER_IDLE = 5;
const MAX_PREDICT_FRAMES = 18;

type PendingEntry = {
  seq: number;
  input: GameInput;
  at: number;
};

function effectiveFPS(gameSpeed?: number): number {
  const speed = gameSpeed === 50 || gameSpeed === 75 || gameSpeed === 100 ? gameSpeed : 50;
  return Math.trunc((FPS * speed) / 100);
}

function clampInt(v: number, low: number, high: number): number {
  if (v < low) return low;
  if (v > high) return high;
  return v;
}

function approachInt(v: number, target: number, step: number): number {
  if (v < target) return target - v <= step ? target : v + step;
  if (v > target) return v - target <= step ? target : v - step;
  return v;
}

function isqrt(n: number): number {
  if (n <= 0) return 0;
  let x = Math.trunc(Math.sqrt(n));
  while ((x + 1) * (x + 1) <= n) x += 1;
  while (x * x > n) x -= 1;
  return x;
}

function scaledVector(dx: number, dy: number, scale: number): [number, number] {
  const mag = isqrt(dx * dx + dy * dy);
  if (mag === 0) return [0, 0];
  return [Math.trunc((dx * scale) / mag), Math.trunc((dy * scale) / mag)];
}

export class EventCursor {
  private epoch = "";
  private lastId = 0;

  reset() {
    this.epoch = "";
    this.lastId = 0;
  }

  consume(epoch: string, events: MatchEvent[], recover: boolean): MatchEvent[] {
    if (epoch !== this.epoch) {
      this.epoch = epoch;
      this.lastId = events.length > 0 ? events[events.length - 1].id : 0;
      return recover ? [] : events;
    }
    if (recover) {
      if (events.length > 0) this.lastId = Math.max(this.lastId, events[events.length - 1].id);
      return [];
    }
    const fresh: MatchEvent[] = [];
    for (const ev of events) {
      if (ev.id > this.lastId) {
        fresh.push(ev);
        this.lastId = ev.id;
      }
    }
    return fresh;
  }
}

export class FootballPredictor {
  private base?: View;
  private syncedAt = 0;
  private pending: PendingEntry[] = [];
  private latestInput: GameInput = { ...NEUTRAL_INPUT };
  private prevButtons = 0;

  clear() {
    this.pending = [];
    this.latestInput = { ...NEUTRAL_INPUT };
    this.prevButtons = 0;
  }

  sync(view: View, nowMs: number) {
    const prev = this.base;
    const seat = view.you;
    const keepPending =
      view.phase === "play" ||
      view.phase === "penalty" ||
      view.phase === "shootout_aim" ||
      view.phase === "shootout_live";
    if (!prev || prev.epoch !== view.epoch || view.recover || !keepPending) {
      this.pending = [];
    } else if (seat >= 0 && seat < 2) {
      const ackSeq = view.appliedSeq[seat];
      this.pending = this.pending.filter(entry => entry.seq > ackSeq);
    }
    this.base = view;
    this.syncedAt = Math.trunc(nowMs);
  }

  push(entry: { seq: number } & GameInput, nowMs: number) {
    const input: GameInput = {
      moveX: Math.trunc(entry.moveX),
      moveY: Math.trunc(entry.moveY),
      buttons: Math.trunc(entry.buttons),
      cancel: Boolean(entry.cancel),
    };
    this.latestInput = input;
    if (input.cancel) {
      this.pending = [{ seq: entry.seq, input, at: Math.trunc(nowMs) }];
      this.prevButtons = 0;
      return;
    }
    this.pending.push({ seq: entry.seq, input, at: Math.trunc(nowMs) });
    if (this.pending.length > 32) this.pending.shift();
    this.prevButtons = input.buttons;
  }

  sample(nowMs: number, seat: number): View {
    const base = this.base;
    if (!base) throw new Error("predictor not synchronized");
    const elapsedMs = Math.max(0, Math.trunc(nowMs) - this.syncedAt);
    const effFPS = effectiveFPS(base.options?.gameSpeed);
    const dtFrames = clampInt(Math.trunc((elapsedMs * effFPS) / 1000), 0, MAX_PREDICT_FRAMES);
    if (dtFrames === 0 && this.pending.length === 0) return base;

    const players: PlayerState[] = base.players.map(player => ({ ...player }));
    const ball = { ...base.ball };
    const controlled: [number, number] = [base.controlled[0], base.controlled[1]];

    const remoteFrames = clampInt(dtFrames, 0, 8);
    for (const player of players) {
      if (player.sentOff) continue;
      if (seat >= 0 && seat < 2 && player.id === controlled[seat]) continue;
      if (base.phase === "play" || ((base.phase === "throw_in" || base.phase === "corner") && !base.setPieceReady)) {
        player.x = clampInt(player.x + player.vx * remoteFrames, -PITCH_HALF_X, PITCH_HALF_X);
        player.y = clampInt(player.y + player.vy * remoteFrames, -PITCH_HALF_Y, PITCH_HALF_Y);
      }
    }

    if (ball.owner === -1 && (base.phase === "play" || base.phase === "shootout_live")) {
      for (let f = 0; f < remoteFrames; f += 1) {
        ball.x = clampInt(ball.x + ball.vx, -PITCH_HALF_X - 2400, PITCH_HALF_X + 2400);
        ball.y = clampInt(ball.y + ball.vy, -PITCH_HALF_Y - 1200, PITCH_HALF_Y + 1200);
        ball.z += ball.vz;
        if (ball.z > BALL_RADIUS || ball.vz > 0) {
          ball.vz -= 18;
          ball.vx = Math.trunc((ball.vx * 997) / 1000);
          ball.vy = Math.trunc((ball.vy * 997) / 1000);
        } else {
          ball.vx = Math.trunc((ball.vx * 984) / 1000);
          ball.vy = Math.trunc((ball.vy * 984) / 1000);
        }
        if (ball.z <= BALL_RADIUS) {
          ball.z = BALL_RADIUS;
          ball.vz = ball.vz < -28 ? Math.trunc((-ball.vz * 48) / 100) : 0;
        }
      }
    }

    const shootoutDefending =
      (base.phase === "shootout_aim" || base.phase === "shootout_live") &&
      Boolean(base.shootout) &&
      base.shootout!.kickerSide !== seat;
    const canPredictLocal =
      seat >= 0 &&
      seat < 2 &&
      (base.phase === "play" ||
        (base.phase === "penalty" && base.setPieceSide !== seat) ||
        shootoutDefending);

    if (canPredictLocal) {
      const localId = controlled[seat];
      const local = players.find(player => player.id === localId);
      if (local && !local.sentOff && local.action !== "fallen" && local.action !== "dive") {
        const framesToStep = Math.max(dtFrames, this.pending.length > 0 ? 1 : 0);
        let activeInput = this.pending.length > 0 ? this.pending[0].input : this.latestInput;
        let pendingIdx = 0;
        let prevBtns = 0;
        for (let f = 0; f < framesToStep; f += 1) {
          if (pendingIdx < this.pending.length) {
            activeInput = this.pending[pendingIdx].input;
            pendingIdx += 1;
          }
          if (activeInput.cancel) {
            if (local.charge > 0) {
              local.charge = 0;
              local.action = "idle";
              local.actionTick = 0;
            }
            activeInput = NEUTRAL_INPUT;
          } else {
            const hasBall = ball.owner === local.id;
            const keeperHolding = local.role === "keeper" && hasBall && local.keeperHold > 0;
            const pressedPass = (activeInput.buttons & BTN_PASS) !== 0 && (prevBtns & BTN_PASS) === 0;
            const pressedShoot = (activeInput.buttons & BTN_SHOOT) !== 0 && (prevBtns & BTN_SHOOT) === 0;
            const pressedLoft = (activeInput.buttons & BTN_LOFT) !== 0 && (prevBtns & BTN_LOFT) === 0;
            if (local.actionTick < 0 && (local.action === "shot" || local.action === "loft") && pressedPass) {
              local.charge = 0;
              local.action = "idle";
              local.actionTick = 0;
            } else if (!keeperHolding && hasBall && (pressedShoot || (local.actionTick < 0 && local.action === "shot" && (activeInput.buttons & BTN_SHOOT) !== 0))) {
              local.action = "shot";
              local.actionTick = -1;
              if (local.charge < MAX_CHARGE) local.charge += 1;
            } else if (hasBall && (pressedLoft || (keeperHolding && pressedShoot) || (local.actionTick < 0 && local.action === "loft" && (activeInput.buttons & (keeperHolding ? BTN_LOFT | BTN_SHOOT : BTN_LOFT)) !== 0))) {
              local.action = "loft";
              local.actionTick = -1;
              if (local.charge < MAX_CHARGE) local.charge += 1;
            } else if (local.actionTick < 0 && local.action === "shot" && (activeInput.buttons & BTN_SHOOT) === 0) {
              local.actionTick = 1;
            } else if (local.actionTick < 0 && local.action === "loft" && (activeInput.buttons & (keeperHolding ? BTN_LOFT | BTN_SHOOT : BTN_LOFT)) === 0) {
              local.actionTick = 1;
            }
            let maxSpeed = keeperHolding ? KEEPER_HOLD_SPEED : hasBall ? DRIBBLE_SPEED : OFF_BALL_SPEED;
            const sprintSpeed = keeperHolding ? KEEPER_HOLD_SPEED : hasBall ? DRIBBLE_SPRINT : OFF_BALL_SPRINT;
            let sprint = !keeperHolding && (activeInput.buttons & BTN_SPRINT) !== 0;
            if (local.actionTick < 0 && local.charge > 0) {
              maxSpeed = CHARGE_SPEED;
              sprint = false;
            }
            if (local.exhausted) {
              maxSpeed = Math.trunc((maxSpeed * 82) / 100);
            }
            let mx = base.phase === "penalty" || shootoutDefending ? 0 : activeInput.moveX;
            let my = activeInput.moveY;
            if (!hasBall && local.role !== "keeper" && (activeInput.buttons & BTN_PASS) !== 0 && local.actionTick === 0) {
              const [bx, by] = scaledVector(ball.x - local.x, ball.y - local.y, 1000);
              if (mx === 0 && my === 0) {
                mx = bx;
                my = by;
              } else {
                mx = Math.trunc((mx * 40) / 100) + Math.trunc((bx * 60) / 100);
                my = Math.trunc((my * 40) / 100) + Math.trunc((by * 60) / 100);
              }
            }
            const moving = mx !== 0 || my !== 0;
            const tryingSprint = sprint && moving;
            let targetSpeed = maxSpeed;
            if (tryingSprint && !local.exhausted && local.stamina > 0) {
              targetSpeed = local.stamina >= 120 ? sprintSpeed : maxSpeed + Math.trunc(((sprintSpeed - maxSpeed) * local.stamina) / 120);
              local.stamina = clampInt(local.stamina - STAMINA_DRAIN_SPRINT, 0, MAX_STAMINA);
              if (local.stamina === 0) local.exhausted = true;
            } else if (!tryingSprint) {
              local.stamina = clampInt(local.stamina + (moving ? STAMINA_RECOVER_JOG : STAMINA_RECOVER_IDLE), 0, MAX_STAMINA);
              if (local.exhausted && local.stamina >= STAMINA_RECOVER_CLEAR) {
                local.exhausted = false;
              }
            }
            let targetVx = 0;
            let targetVy = 0;
            if (moving && local.actionTick <= 0) {
              const mag = isqrt(mx * mx + my * my);
              if (mag > 1000) {
                mx = Math.trunc((mx * 1000) / mag);
                my = Math.trunc((my * 1000) / mag);
              }
              targetVx = Math.trunc((mx * targetSpeed) / 1000);
              targetVy = Math.trunc((my * targetSpeed) / 1000);
              const [fx, fy] = scaledVector(mx, my, 1000);
              if (fx !== 0 || fy !== 0) {
                local.facingX = fx;
                local.facingY = fy;
              }
            }
            local.vx = approachInt(local.vx, targetVx, ACCEL_STEP);
            local.vy = approachInt(local.vy, targetVy, ACCEL_STEP);
            local.x = clampInt(local.x + local.vx, -PITCH_HALF_X, PITCH_HALF_X);
            local.y = clampInt(local.y + local.vy, -PITCH_HALF_Y, PITCH_HALF_Y);
            if (keeperHolding) {
              const ownGoalX = -base.attackDir[seat] * PITCH_HALF_X;
              if (ownGoalX < 0) {
                local.x = clampInt(local.x, -PITCH_HALF_X + 400, -PITCH_HALF_X + PENALTY_BOX_DEPTH);
              } else {
                local.x = clampInt(local.x, PITCH_HALF_X - PENALTY_BOX_DEPTH, PITCH_HALF_X - 400);
              }
              local.y = clampInt(local.y, -PENALTY_BOX_HALF_Y + 400, PENALTY_BOX_HALF_Y - 400);
            } else if (shootoutDefending) {
              local.x = PITCH_HALF_X - 450;
              local.y = clampInt(local.y, -GOAL_HALF_Y + 350, GOAL_HALF_Y - 350);
              local.facingX = -1000;
              local.facingY = 0;
            } else if (base.phase === "penalty") {
              local.y = clampInt(local.y, -GOAL_HALF_Y + 350, GOAL_HALF_Y - 350);
              local.facingX = base.attackDir[seat] * 1000;
              local.facingY = 0;
            }
            if (local.actionTick === 0) {
              local.action = local.vx !== 0 || local.vy !== 0 ? "run" : "idle";
            }
            if (ball.owner === local.id) {
              ball.x = local.x + Math.trunc((local.facingX * DRIBBLE_OFFSET) / 1000);
              ball.y = local.y + Math.trunc((local.facingY * DRIBBLE_OFFSET) / 1000);
              ball.z = keeperHolding ? 1050 : BALL_RADIUS;
              ball.vx = local.vx;
              ball.vy = local.vy;
              ball.vz = 0;
            }
          }
          prevBtns = activeInput.buttons;
        }
      }
    }

    return {
      ...base,
      frame: base.frame + dtFrames,
      players,
      ball,
      controlled,
    };
  }
}
