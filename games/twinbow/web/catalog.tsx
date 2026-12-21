export default {
  id: "twinbow",
  name: "双虹接龙",
  category: "poker",
  tableLayout: "poker",
  description:
    "两叠牌，选哪边接？按颜色、数字或功能出牌，能同时接上两叠的数字牌让你再出一次。别忘了在剩一张时喊牌！",
  minPlayers: 2,
  maxPlayers: 6,
  supportsBots: true,
  viewportFit: true,
  playerLayout: { flow: "horizontal", density: "compact" },
} as const;
