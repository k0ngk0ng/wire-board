export type BallView = {
  num: number;
  x: number;
  y: number;
  alive: boolean;
};

export type ShotLogView = {
  shooter: number;
  firstContact: number;
  pocketed: number[] | null;
  scratch: boolean;
  foul: boolean;
  continues: boolean;
};

export type NineballView = {
  ply: number;
  phase: "aim" | "place" | "rolling" | "done";
  motion: {
    start: number;
    interval: number;
    frames: [number, number][][];
  } | null;
  turn: number;
  target: number;
  balls: BallView[];
  last: ShotLogView | null;
  log: string[];
  winner: number;
  reason: string;
  canAct: boolean;
  you: number;
};

export type NineballOptions = Record<string, never>;
