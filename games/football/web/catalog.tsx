import { Cover } from "./Cover";

export default {
  id: "football",
  name: "绿茵足球",
  category: "sports",
  description:
    "2 人执掌 11v11 满编球队展开全场绿茵对决，远射世界波、身后直塞、滑铲犯规与红黄牌判罚、门将飞扑与持球操控一应俱全。",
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
