export type Stone = {
  id: number;
  color: number;
  spirit: boolean;
  aura: boolean;
  frozen: boolean;
  spiritLife: number;
};

export type MatchFrame = {
  board: Stone[];
  matched: number[];
  groups: number;
  combo: number;
  scoreDelta: number;
  spiritDelta: number;
};

export type RuneEvent = {
  id: number;
  kind: string;
  a: number;
  b: number;
  frames: MatchFrame[];
  frozen: number[];
  storm: boolean;
};

export type View = {
  difficulty: "easy" | "normal" | "hard";
  initialSpirit: number;
  continueLimit: number;
  stormStart: number;
  session: string;
  revision: number;
  columns: number;
  rows: number;
  board: Stone[];
  spirit: number;
  score: number;
  target: number;
  moves: number;
  phase: "playing" | "retry" | "won" | "lost";
  lives: number;
  tools: Record<string, number>;
  hint: number[];
  event: RuneEvent;
};

export type SwapAction = {
  type: "swap";
  session: string;
  revision: number;
  a: number;
  b: number;
};

export type PresentationStage = {
  kind: "swap" | "match" | "clear" | "fall" | "settled";
  board: Stone[];
  matched: number[];
  groups: number;
  combo: number;
  scoreDelta: number;
  spiritDelta: number;
  durationMs: number;
};
