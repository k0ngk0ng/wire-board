export const colors = {
  red: ["红", "☀"],
  blue: ["蓝", "☾"],
  gold: ["金", "★"],
  jade: ["绿", "▲"],
} as const;
export type Hue = keyof typeof colors;
export type Card = {
  id: number;
  color: Hue | "wild";
  rank: number;
  targets: [boolean, boolean];
  bridge: boolean;
};
export type View = {
  turn: number;
  direction: number;
  move: number;
  drawn: number;
  canDraw: boolean;
  tops: [Card, Card];
  hand: Card[];
  counts: number[];
  remaining: number;
  last?: { seat: number; text: string };
};
