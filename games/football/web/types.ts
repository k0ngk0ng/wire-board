export type GameOptions = {
  format: "11v11";
  matchSeconds: 120 | 180 | 300;
  stadium: "day" | "sunset" | "night";
  difficulty: "easy" | "normal" | "hard";
  overtime: "draw" | "golden";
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
  diveDir: number;
  yellowCards: number;
  sentOff: boolean;
  keeperHold: number;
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
  foulCard?: string;
  foulIsPenalty?: boolean;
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
  stadium: "day",
  difficulty: "normal",
  overtime: "draw",
};

export const STADIUM_NAMES: Record<GameOptions["stadium"], string> = {
  day: "晴空白天",
  sunset: "金色黄昏",
  night: "灯光夜场",
};

export const DIFFICULTY_NAMES: Record<GameOptions["difficulty"], string> = {
  easy: "轻松",
  normal: "标准",
  hard: "进阶",
};

export const OVERTIME_NAMES: Record<GameOptions["overtime"], string> = {
  draw: "常规平局",
  golden: "金球加时",
};

export const EVENT_BANNER: Record<string, string> = {
  goal: "进球！",
  halftime: "中场休息 · 交换场地",
  overtime: "金球加时！先进球获胜",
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
};

export const EVENT_FEED: Record<string, string> = {
  pass: "短传",
  through: "直塞身后球",
  loft: "长传",
  shot: "远射攻门",
  tackle: "铲球断球",
  save: "飞身扑救",
  post: "击中门框",
  goal: "破门得分",
  corner: "角球",
  goal_kick: "球门球",
  throw_in: "界外球",
  foul: "犯规吹哨",
  yellow_card: "出示黄牌",
  red_card: "红牌罚下",
  free_kick: "任意球",
  penalty: "点球大战",
  halftime: "半场换边",
  overtime: "金球加时",
  fulltime: "终场哨响",
};
