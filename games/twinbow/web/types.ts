export const colors = {
  red: "红",
  yellow: "黄",
  green: "绿",
  blue: "蓝",
} as const;
export type Hue = keyof typeof colors;
export type Card = {
  id: number;
  rank: number;
  color: Hue | "wild" | "";
  playable: boolean;
  legal: boolean;
};
export type View = {
  ruleset: "classic";
  top: Card;
  hand: Card[];
  counts: number[];
  scores: number[];
  turn: number;
  direction: number;
  move: number;
  round: number;
  dealer: number;
  phase: "play" | "color" | "draw4" | "round" | "finished";
  drawn: number;
  canDraw: boolean;
  canCatch: boolean;
  canUno: boolean;
  remaining: number;
  uno: number;
  challengeFrom: number;
  proof?: { offender: number; illegal: boolean; cards: Card[] };
  roundResult?: { winner: number; points: number; cards: Card[][] };
  last?: { seat: number; text: string };
};
