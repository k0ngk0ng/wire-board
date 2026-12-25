import { Cover } from "./Cover";

export default {
  id: "runemaster",
  name: "符文大师",
  category: "puzzle",
  description: "RuneMaster Puzzle 初代。八方向交换符石，四连消除、Double 与 Combo，在灵力耗尽前达到目标分数。",
  minPlayers: 1,
  maxPlayers: 1,
  supportsBots: true,
  configureOnCreate: true,
  ownsSounds: true,
  Cover,
} as const;
