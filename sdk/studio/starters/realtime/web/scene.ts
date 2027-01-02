import type { GameClientRules } from "../../../web/src/game-api/module";

export type NetworkView = {
  epoch: string;
  frame: number;
  revision: number;
  sequence: number;
  applied: number;
  canInput: boolean;
  finished: boolean;
  winners: number[];
  position?: [number, number];
  sync: {
    from: number;
    frame: number;
    digest: string;
    gap?: boolean;
    events: { frame: number; buttons: [number, number]; applied: [number, number]; automated: [boolean, boolean] }[];
  };
};

export type RaceView = {
  epoch: string;
  frame: number;
  position: [number, number];
  buttons: [number, number];
  applied: [number, number];
  canInput: boolean;
  finished: boolean;
  winners: number[];
};

export type ClientFrame = {
  session: number;
  view: RaceView;
  frame: number;
  revision: number;
  needSync: boolean;
  syncCode?: number;
};

type Input = { type: "input"; epoch: string; sequence: number; buttons: number; frame: number };
type Update = { view: NetworkView; version: number; now: number };
type Options = {
  epoch: string;
  seat: number;
  rules: GameClientRules;
  now?: () => number;
  loadSnapshot: () => Promise<unknown>;
  send: (input: Record<string, unknown>) => Promise<void>;
  inputWindow: () => number;
  onError?: (error: unknown) => void;
  onReset?: () => void;
};

const keyFor = (view: NetworkView) =>
  [view.epoch, view.frame, view.sequence, view.applied, view.sync.digest].join(":");

export class RealtimeScene {
  private options: Options;
  private current?: ClientFrame;
  private authority?: NetworkView;
  private spectator?: RaceView;
  private pending?: Promise<boolean>;
  private updates: Update[] = [];
  private queue: Input[] = [];
  private closed = false;
  private paused = false;
  private waiting = false;
  private loaded = false;
  private version = -1;
  private acceptedKey = "";
  private recoverKey = "";
  private generation = 0;
  private inFlight = 0;
  private allocated = 0;
  private held = 0;
  private renewedMS = 0;
  private anchorMS = 0;
  private anchorFrame = 0;
  private latestMS = 0;
  private receivedMS = 0;
  private tickMS = 0;
  private retryAtMS = 0;
  private lastSyncCode = 0;

  constructor(options: Options) {
    if (!Number.isSafeInteger(options.seat) || options.seat < -1 || options.seat > 1)
      throw Error("同步席位无效");
    this.options = options;
  }

  get syncCode() {
    return this.lastSyncCode;
  }

  private ruleSyncCode(reply: ClientFrame, fallback: number) {
    return Number.isSafeInteger(reply.syncCode) && reply.syncCode! >= 1 && reply.syncCode! <= 8 ? reply.syncCode! : fallback;
  }

  get view() {
    return this.closed ? undefined : this.spectator ?? this.current?.view;
  }

  get ready() {
    return this.loaded && !this.waiting && !this.closed;
  }

  get predicting() {
    return this.ready && this.options.seat >= 0 && !this.paused && this.latestMS - this.receivedMS <= 250;
  }

  private time(now: number) {
    if (!Number.isSafeInteger(now) || now < 0) throw Error("显示时间无效");
    this.latestMS = Math.max(this.latestMS, now);
  }

  private install(reply: ClientFrame) {
    if (reply.needSync) throw Error("规则客户端需要同步恢复");
    if (!reply?.view || reply.view.epoch !== this.options.epoch || reply.frame !== reply.view.frame || !Number.isSafeInteger(reply.frame) || !Number.isSafeInteger(reply.session))
      throw Error("规则客户端返回无效画面");
    this.current = reply;
  }

  initialize(now: number): Promise<boolean> {
    this.time(now);
    if (this.closed) return Promise.resolve(false);
    if (this.options.seat < 0) return Promise.resolve(!!this.spectator);
    if (this.pending) return this.pending;
    this.waiting = true;
    this.retryAtMS = now + 1000;
    this.generation++;
    this.inFlight = 0;
    this.queue.length = 0;
    this.held = 0;
    const pending = this.options.loadSnapshot().then((value) => {
      if (this.closed) return false;
      const snapshot = value as { version: number; data: { checkpoint: unknown; view: NetworkView } };
      const view = snapshot?.data?.view;
      if (!view || view.epoch !== this.options.epoch || !snapshot.data.checkpoint || !Number.isSafeInteger(snapshot.version))
        throw Error("同步检查点与当前比赛不一致");
      const reply = this.options.rules.request<ClientFrame>({ op: "restore", checkpoint: snapshot.data.checkpoint, seat: this.options.seat, sequence: this.allocated, ...(this.current ? { session: this.current.session } : {}) });
      if (reply.needSync) { this.lastSyncCode = this.ruleSyncCode(reply, 13); throw Error("无法安装同步检查点"); }
      this.install(reply);
      const confirmed = this.options.rules.request<ClientFrame>({ op: "confirm", session: reply.session, view });
      if (confirmed.needSync) { this.lastSyncCode = this.ruleSyncCode(confirmed, 13); throw Error("检查点与确认序号不一致"); }
      this.install(confirmed);
      this.authority = view;
      this.version = snapshot.version;
      this.acceptedKey = keyFor(view);
      const updates = this.updates;
      this.updates = [];
      for (const update of updates) {
        if (update.version <= this.version) continue;
        const next = this.options.rules.request<ClientFrame>({ op: "confirm", session: this.current!.session, view: update.view });
        if (next.needSync) { this.lastSyncCode = this.ruleSyncCode(next, 13); throw Error("检查点缺少后续操作"); }
        this.install(next);
        this.authority = update.view;
        this.version = update.version;
        this.acceptedKey = keyFor(update.view);
      }
      if (this.options.now) this.time(this.options.now());
      this.anchorFrame = this.current!.frame;
      this.anchorMS = this.tickMS = this.receivedMS = this.latestMS;
      this.allocated = Math.max(this.allocated, this.authority!.sequence);
      this.renewedMS = this.latestMS;
      this.loaded = true;
      this.waiting = false;
      this.retryAtMS = 0;
      this.recoverKey = "";
      this.options.onReset?.();
      if (this.current!.view.buttons[this.options.seat] !== 0 || this.authority!.sequence > this.authority!.applied)
        this.input(0, this.latestMS, true);
      return true;
    }).catch((error: unknown) => {
      if (!this.closed) {
        this.loaded = false;
        this.waiting = false;
        this.recoverKey = "";
        this.options.onError?.(error);
      }
      return false;
    }).finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }

  private buffer(update: Update) {
    if (this.updates.length >= 64) throw Error("同步恢复消息过多");
    const prior = this.updates.at(-1);
    if (!prior || update.version > prior.version) this.updates.push(update);
  }

  private recover(now: number, key = this.acceptedKey, code = 0) {
    if (this.waiting || this.closed || now < this.retryAtMS || this.recoverKey === key) return;
    this.recoverKey = key;
    if (code) this.lastSyncCode = code;
    void this.initialize(now);
  }

  update(view: NetworkView, version: number, now: number) {
    this.time(now);
    if (this.closed || !view || view.epoch !== this.options.epoch || !Number.isSafeInteger(version)) return;
    if (this.options.seat < 0) {
      if (version <= this.version || !view.position) return;
      this.version = version;
      this.spectator = { ...view, position: view.position, buttons: [0, 0], applied: [0, 0], canInput: false };
      this.loaded = true;
      return;
    }
    try {
      if (!this.loaded || this.waiting) {
        this.buffer({ view, version, now });
        if (!this.waiting) this.recover(now, keyFor(view));
        return;
      }
      if (version <= this.version || keyFor(view) === this.acceptedKey) return;
      const reply = this.options.rules.request<ClientFrame>({ op: "confirm", session: this.current!.session, view });
      if (reply.needSync) {
        this.buffer({ view, version, now });
        this.recover(now, keyFor(view), this.ruleSyncCode(reply, 13));
        return;
      }
      this.install(reply);
      this.authority = view;
      this.version = version;
      this.acceptedKey = keyFor(view);
      this.receivedMS = now;
      this.allocated = Math.max(this.allocated, view.sequence);
      const target = this.target(now);
      if (view.frame > target) this.anchorFrame += view.frame - target;
    } catch (error) {
      this.options.onError?.(error);
      this.recover(now, keyFor(view), 13);
    }
  }

  private target(now: number) {
    return this.anchorFrame + Math.floor((Math.max(0, now - this.anchorMS) * 60 + 200) / 1000);
  }

  private flush(now: number) {
    if (!this.ready) return;
    const limit = Math.max(0, Math.min(8, Math.floor(this.options.inputWindow())));
    while (this.inFlight < limit && this.queue.length) {
      const input = this.queue.shift()!;
      const generation = this.generation;
      this.inFlight++;
      void this.options.send(input).catch(() => {
        if (this.closed || generation !== this.generation) return;
        this.held = 0;
        this.recover(now, this.acceptedKey + ":input", 9);
      }).finally(() => {
        if (generation === this.generation) this.inFlight--;
      });
    }
  }

  input(buttons: number, now: number, renew = false) {
    this.time(now);
    if (!Number.isSafeInteger(buttons) || buttons < 0 || buttons > 3) throw Error("方向输入无效");
    if (!this.predicting || !this.current || !this.authority?.canInput || this.current.view.finished || (!renew && buttons === this.held)) return;
    const frame = Math.min(this.authority.frame + 24, Math.max(this.current.frame + 1, this.target(now) + 1));
    if (frame <= this.current.frame) return;
    const input: Input = { type: "input", epoch: this.options.epoch, sequence: ++this.allocated, buttons, frame };
    let code = 10;
    try {
      this.options.rules.request({ op: "sample", session: this.current.session, sequence: input.sequence, buttons, frame });
      const reply = this.options.rules.request<ClientFrame>({ op: "advance", session: this.current.session, frame });
      code = this.ruleSyncCode(reply, 10);
      this.install(reply);
      this.held = buttons;
      this.renewedMS = now;
      if (this.queue.length >= 16) {
        this.recover(now, this.acceptedKey + ":queue", 12);
        return;
      }
      this.queue.push(input);
      this.flush(now);
    } catch (error) {
      this.options.onError?.(error);
      this.recover(now, this.acceptedKey + ":rules", code);
    }
  }

  release(now: number) {
    if (this.held) this.input(0, now);
    this.held = 0;
  }

  tick(now: number, enabled: boolean): RaceView | undefined {
    this.time(now);
    if (this.closed) return;
    if (!enabled) {
      this.release(now);
      this.paused = true;
      this.tickMS = now;
      return this.view;
    }
    if (!this.ready || !this.current || !this.authority || this.options.seat < 0) return this.view;
    if (now - this.tickMS > 250 && this.tickMS !== this.anchorMS) {
      this.recover(now, this.acceptedKey + ":gap", 11);
      return this.view;
    }
    this.tickMS = now;
    if (this.paused) {
      this.anchorFrame = this.current.frame;
      this.anchorMS = now;
      this.paused = false;
    }
    if (!this.predicting) return this.view;
    const frame = Math.min(this.authority.frame + 12, this.target(now));
    let code = 14;
    try {
      if (frame > this.current.frame && !this.current.view.finished) {
        const reply = this.options.rules.request<ClientFrame>({ op: "advance", session: this.current.session, frame });
        code = this.ruleSyncCode(reply, 14);
        this.install(reply);
      }
      if (this.held && now - this.renewedMS >= 500) this.input(this.held, now, true);
      this.flush(now);
    } catch (error) {
      this.options.onError?.(error);
      this.recover(now, this.acceptedKey + ":rules", code);
    }
    return this.view;
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    this.queue.length = this.updates.length = 0;
    if (this.current) this.options.rules.request({ op: "dispose", session: this.current.session });
  }
}
