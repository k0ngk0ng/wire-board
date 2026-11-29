import { Cover } from "./Cover";

export default {
  id: "football",
  name: "绿茵足球",
  category: "sports",
  description:
    "在明快的转播视角球场展开 2 人 1v1 绿茵对决，带球、短传、直塞、长传、蓄力射门与铲断一气呵成。",
  minPlayers: 2,
  maxPlayers: 2,
  playerCounts: [2],
  requiresFullTable: true,
  supportsBots: true,
  ownsSounds: true,
  realtime: true,
  streamInputOnly: true,
  Cover,
} as const;
