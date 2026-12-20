import { Cover } from "./Cover";
export default {
  id: "racing",
  name: "极品飞车",
  description:
    "驾驶丰田 AE86、特斯拉 Model 3、保时捷 718 Spyder RS 等十六款车，在上海国际赛车场、海岸和乡间公路等六条赛道上展开昼夜竞速。",
  category: "sports",
  minPlayers: 2,
  maxPlayers: 8,
  playerCounts: [2, 3, 4, 5, 6, 7, 8],
  supportsBots: true,
  ownsSounds: true,
  realtime: true,
  Cover: Cover,
} as const;
