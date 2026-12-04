export type GameOptions = {
  format: "11v11";
  matchSeconds: 120 | 180 | 300;
  gameSpeed: 50 | 75 | 100;
  stadium: "day" | "sunset" | "night";
  difficulty: "easy" | "normal" | "hard";
  overtime: "draw" | "penalties" | "golden";
};

export type PlayerState = {
  id: number;
  side: number;
  role: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  action: string;
  actionTick: number;
  charge: number;
  stamina: number;
  exhausted: boolean;
  diveDir: number;
  yellowCards: number;
  sentOff: boolean;
  keeperHold: number;
};

export type ShootoutState = {
  round: number;
  turn: number;
  kickerSide: number;
  kickerId: number;
  keeperId: number;
  goals: [number, number];
  kicksTaken: [number, number];
  history: [string[], string[]];
  lastOutcome?: string;
  nextIndex: [number, number];
  shotLaunched: boolean;
};

export type RefereeState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  action: string;
  card: string;
};

export type BallState = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  owner: number;
  lastTouch: number;
  lastTouchSide: number;
  controlLockPlayer: number;
  controlLockUntil: number;
  passTarget: number;
  passTargetX?: number;
  passTargetY?: number;
  passKind?: string;
  passFrom: number;
};

export type MatchEvent = {
  id: number;
  frame: number;
  kind: string;
  actor: number;
  side: number;
  x: number;
  y: number;
};

export type TeamStats = {
  shots: number;
  shotsOnTarget: number;
  passes: number;
  tackles: number;
  saves: number;
  possessionTicks: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
};

export type View = {
  schema: number;
  epoch: string;
  serverAt: number;
  startAt: number;
  frame: number;
  matchClockFrame: number;
  half: number;
  halfFrames: number;
  overtimeEndFrame: number;
  phase: string;
  phaseUntil: number;
  kickoffSide: number;
  setPieceSide: number;
  setPieceX: number;
  setPieceY: number;
  setPieceTaker: number;
  setPieceReady: boolean;
  foulActor?: number;
  foulCard?: string;
  foulIsPenalty?: boolean;
  shootout?: ShootoutState;
  attackDir: [number, number];
  options: GameOptions;
  players: PlayerState[];
  referee: RefereeState;
  ball: BallState;
  controlled: [number, number];
  score: [number, number];
  stats: [TeamStats, TeamStats];
  receivedSeq: [number, number];
  appliedSeq: [number, number];
  events: MatchEvent[];
  eventId: number;
  lastScorer: number;
  finished: boolean;
  you: number;
  canAct: boolean;
  recover?: boolean;
};

export type GameInput = {
  moveX: number;
  moveY: number;
  buttons: number;
  cancel: boolean;
};

export type WireInput = GameInput & {
  type: "input";
  epoch: string;
  seq: number;
};

export const DEFAULT_OPTIONS: GameOptions = {
  format: "11v11",
  matchSeconds: 180,
  gameSpeed: 50,
  stadium: "day",
  difficulty: "normal",
  overtime: "draw",
};

export const GAME_SPEED_NAMES: Record<GameOptions["gameSpeed"], string> = {
  50: "0.5x 舒缓",
  75: "0.75x 适中",
  100: "1.0x 原速",
};

export const STADIUM_NAMES: Record<GameOptions["stadium"], string> = {
  day: "晴空白天",
  sunset: "金色黄昏",
  night: "灯光夜场",
};

export const DIFFICULTY_NAMES: Record<GameOptions["difficulty"], string> = {
  easy: "简单",
  normal: "普通",
  hard: "困难",
};

export const OVERTIME_NAMES: Record<GameOptions["overtime"], string> = {
  draw: "不踢（平局）",
  penalties: "点球大战",
  golden: "金球加时",
};

export const EVENT_BANNER: Record<string, string> = {
  goal: "进球！",
  halftime: "中场休息 · 交换场地",
  overtime: "金球加时！先进球获胜",
  shootout: "点球大战！",
  fulltime: "全场比赛结束",
  save: "门将飞身扑救！",
  post: "击中门框！",
  corner: "角球",
  goal_kick: "门球",
  throw_in: "界外球",
  foul: "裁判鸣哨 · 犯规！",
  yellow_card: "黄牌警告！",
  red_card: "红牌罚下！",
  free_kick: "直接任意球",
  penalty: "点球！",
  offside: "越位！间接任意球",
  backpass: "回传球违例！间接任意球",
};

export const EVENT_FEED: Record<string, string> = {
  pass: "短传",
  through: "直塞身后球",
  loft: "高空长传",
  shot: "射门攻门",
  header: "头球争顶",
  tackle: "铲球断球",
  save: "门将扑救",
  post: "击中门框",
  goal: "破门得分",
  corner: "角球",
  goal_kick: "球门球",
  throw_in: "界外球",
  foul: "犯规吹哨",
  offside: "越位违例",
  backpass: "门将手接回传违例",
  yellow_card: "出示黄牌",
  red_card: "红牌罚下",
  free_kick: "任意球",
  penalty: "点球",
  shootout: "进入点球大战",
  halftime: "半场换边",
  overtime: "金球加时",
  fulltime: "终场哨响",
};
