import { Cover } from "./Cover";
export default {
  id: "racing",
  name: "极品飞车",
  description:
    "驾驶特斯拉 Model S Plaid、福特野马、布加迪威龙等十一款车，在乡间公路、海岸、古堡和山林间展开昼夜竞速。",
  category: "sports",
  minPlayers: 2,
  maxPlayers: 8,
  playerCounts: [2, 3, 4, 5, 6, 7, 8],
  supportsBots: true,
  ownsSounds: true,
  realtime: true,
  Cover: Cover,
} as const;
