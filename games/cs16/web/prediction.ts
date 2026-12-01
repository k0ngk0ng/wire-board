import type { GameEvent, GameInput, InputAction, MotionFunction, Player } from './types.ts';
import { emptyInput, hasInputEdge } from './input.ts';
import { DisplayCorrection, type SmoothTest } from './presentation.ts';

type MotionPlayer = Pick<Player, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'yaw' | 'pitch' | 'alive' | 'life' | 'appliedSeq' | 'receivedSeq' | 'crouch'> & Partial<Player>;
type Pending = { frame: number; input: InputAction; edge: boolean };
type CachedStep = { baseFrame: number; targetFrame: number; version: number; state: Player; nextState?: Player };

function motionChanged(previous: GameInput, next: GameInput) {
  return previous.moveX !== next.moveX || previous.moveY !== next.moveY || previous.jump !== next.jump || previous.crouch !== next.crouch || previous.walk !== next.walk || previous.select !== next.select;
}

function sameMotion(left: GameInput, right: GameInput) {
  return !motionChanged(left, right) && left.yaw === right.yaw && left.pitch === right.pitch;
}

export class MotionPrediction {
  private motion: MotionFunction;
  private player?: MotionPlayer;
  private frame = 0;
  private originFrame = 0;
  private originAt = 0;
  private identity = '';
  private pending: Pending[] = [];
  private applied: GameInput = emptyInput();
  private enabled = true;
  private immediate = 0;
  private facing = { seq: 0, yaw: 0, pitch: 0 };
  private correction: DisplayCorrection;
  private version = 0;
  private cache?: CachedStep;
  predictedFrame = 0;

  constructor(motion: MotionFunction, canSmooth: SmoothTest = () => false) { this.motion = motion; this.correction = new DisplayCorrection(canSmooth); }
  get pendingCount() { return this.pending.length; }

  confirm(player: MotionPlayer, frame: number, at: number, identity: string, resetDisplay = false) {
    const reset = identity !== this.identity || player.life !== this.player?.life;
    if (!reset && frame < this.frame) return;
    const priorFrame = this.frame;
    const previous = !reset && !resetDisplay && this.player ? this.correction.sample(this.interpolate(this.sampleAt(at, false), this.targetFor(at), at), at) : undefined;
    if (reset || resetDisplay) this.correction.reset();
    if (reset) {
      this.pending = [];
      this.applied = emptyInput(player.yaw, player.pitch);
      this.originAt = at;
      this.originFrame = frame;
      this.predictedFrame = frame;
      this.immediate = frame;
      this.facing = { seq: player.appliedSeq, yaw: player.yaw, pitch: player.pitch };
      this.enabled = true;
    } else {
      for (const pending of this.pending) if (pending.input.seq <= player.appliedSeq) this.applied = { ...pending.input };
      this.pending = this.pending.filter(pending => pending.input.seq > player.appliedSeq);
      if (player.appliedSeq >= this.facing.seq) this.facing = { seq: player.appliedSeq, yaw: player.yaw, pitch: player.pitch };
      if (frame > this.target(at)) this.originFrame += frame - this.target(at);
      if (!this.pending.length) this.immediate = frame;
    }
    this.player = { ...player };
    this.frame = frame;
    this.identity = identity;
    this.version++;
    this.cache = undefined;
    if (!player.alive) { this.pending = []; this.applied = emptyInput(player.yaw, player.pitch); }
    if (previous && frame > priorFrame) this.correction.reconcile(previous, this.interpolate(this.sampleAt(at, false), this.targetFor(at), at), at);
  }

  input(input: InputAction, at: number) {
    if (!this.player?.alive || !this.enabled) return;
    const tail = this.pending.at(-1);
    const prior = tail?.input ?? this.applied;
    const edge = hasInputEdge(prior, input, !!input.cancel);
    const changed = edge || motionChanged(prior, input);
    const clockFrame = this.target(at);
    const merge = !edge && tail && !tail.edge && tail.frame > this.predictedFrame;
    const frame = merge ? tail.frame : changed ? Math.max(this.frame + 1, this.predictedFrame + 1, clockFrame + 1, (tail?.frame ?? this.frame) + 1) : Math.max(this.frame + 1, clockFrame + 1);
    const pending = { frame, input: { ...input }, edge };
    if (merge) this.pending[this.pending.length - 1] = pending;
    else this.pending.push(pending);
    if (this.pending.length > 64) this.pending = this.pending.slice(-64);
    this.facing = { seq: input.seq, yaw: input.yaw, pitch: input.pitch };
    if (changed) this.immediate = Math.max(this.immediate, frame);
    this.version++;
    this.cache = undefined;
  }

  sample(at: number): Player { return this.sampleAt(at, true); }

  present(player: Player, at: number): Player {
    const interpolated = this.interpolate(player, this.predictedFrame, at);
    return this.correction.sample(interpolated, at);
  }

  private targetFor(at: number) {
    return this.enabled && this.player?.alive ? Math.min(this.frame + 15, Math.max(this.frame, this.target(at), this.immediate)) : this.frame;
  }

  private activeInput(frame: number): GameInput {
    let active = this.applied;
    for (const pending of this.pending) {
      if (pending.frame > frame) break;
      active = pending.input;
    }
    return active;
  }

  private hasPendingBetween(afterFrame: number, upToFrame: number) {
    for (const pending of this.pending) {
      if (pending.frame > upToFrame) break;
      if (pending.frame > afterFrame) return true;
    }
    return false;
  }

  private stepNext(current: Player, nextFrame: number): Player {
    if (this.cache && this.cache.baseFrame === this.frame && this.cache.version === this.version && this.cache.targetFrame === nextFrame - 1) {
      if (this.cache.nextState) return this.cache.nextState;
      const next = this.motion(this.cache.state, this.activeInput(nextFrame), 1);
      this.cache.nextState = next;
      return next;
    }
    return this.motion(current, this.activeInput(nextFrame), 1);
  }

  private interpolate(player: Player, target: number, at: number): Player {
    if (!this.enabled || !player.alive || !this.player?.alive) return player;
    const elapsedMicro = Math.max(0, Math.round((at - this.originAt) * 100));
    const clockFrame = this.originFrame + Math.floor(elapsedMicro / 1000);
    const subTick = elapsedMicro % 1000;
    if (subTick <= 0 || this.immediate > clockFrame || target !== clockFrame || target >= this.frame + 15) return player;
    const next = this.stepNext(player, target + 1);
    if (!next.alive || next.life !== player.life || next.crouch !== player.crouch) return player;
    return {
      ...player,
      x: player.x + Math.trunc((next.x - player.x) * subTick / 1000),
      y: player.y + Math.trunc((next.y - player.y) * subTick / 1000),
      z: player.z + Math.trunc((next.z - player.z) * subTick / 1000),
    };
  }

  private sampleAt(at: number, displayed: boolean): Player {
    if (!this.player) throw Error('预测状态尚未初始化');
    const target = this.targetFor(at);
    let current: Player;
    const cached = this.cache;
    if (cached && cached.baseFrame === this.frame && cached.version === this.version && cached.targetFrame === target) {
      current = { ...cached.state };
    } else if (cached && cached.baseFrame === this.frame && cached.version === this.version && cached.targetFrame === target - 1 && cached.nextState) {
      current = { ...cached.nextState };
      this.cache = { baseFrame: this.frame, targetFrame: target, version: this.version, state: { ...current } };
    } else if (cached && cached.baseFrame === this.frame && cached.version === this.version && cached.targetFrame < target && !this.hasPendingBetween(cached.targetFrame, target)) {
      current = this.motion(cached.state, this.activeInput(target), target - cached.targetFrame);
      this.cache = { baseFrame: this.frame, targetFrame: target, version: this.version, state: { ...current } };
    } else {
      current = { ...this.player } as Player;
      let applied = this.applied;
      let frame = this.frame;
      for (const pending of this.pending) {
        if (pending.frame > target) break;
        const next = Math.max(frame, pending.frame - 1);
        if (next > frame && (!sameMotion(applied, pending.input) || pending.edge)) {
          current = this.motion(current, applied, next - frame);
          frame = next;
        }
        applied = pending.input;
      }
      if (target > frame) current = this.motion(current, applied, target - frame);
      this.cache = { baseFrame: this.frame, targetFrame: target, version: this.version, state: { ...current } };
    }
    current.yaw = this.facing.yaw;
    current.pitch = this.facing.pitch;
    if (displayed) this.predictedFrame = target;
    return current;
  }

  face(yaw: number, pitch: number) { this.facing = { ...this.facing, yaw, pitch }; }
  resume(at: number) { this.enabled = true; this.originFrame = this.frame; this.originAt = at; this.immediate = this.frame; this.version++; this.cache = undefined; }
  suspend() { this.enabled = false; this.pending = []; this.applied = emptyInput(this.facing.yaw, this.facing.pitch); this.immediate = this.frame; this.correction.reset(); this.version++; this.cache = undefined; }
  private target(at: number) { return this.originFrame + Math.max(0, Math.floor((at - this.originAt) / 10)); }
}

export class EventCursor {
  private epoch = '';
  private last = 0;
  consume<T extends Pick<GameEvent, 'id'>>(epoch: string, latest: number, events: T[]): T[] {
    if (epoch !== this.epoch) { this.epoch = epoch; this.last = latest; return []; }
    const result = events.filter(event => event.id > this.last).sort((a, b) => a.id - b.id);
    this.last = Math.max(this.last, latest, ...result.map(event => event.id));
    return result;
  }
}
