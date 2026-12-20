import { Cover } from "./Cover";
export default {
  id: "racing",
  name: "极品飞车",
  description:
    "驾驶三菱 Evo X、保时捷 718 Spyder RS、斯柯达明锐旅行版等十四款车，在上海国际赛车场、海岸和乡间公路等六条赛道上展开昼夜竞速。",
  category: "sports",
  minPlayers: 2,
  maxPlayers: 8,
  playerCounts: [2, 3, 4, 5, 6, 7, 8],
  supportsBots: true,
  ownsSounds: true,
  realtime: true,
  Cover: Cover,
} as const;
