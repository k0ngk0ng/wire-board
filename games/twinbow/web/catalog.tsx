export default {
  id: "twinbow",
  name: "UNO",
  category: "poker",
  tableLayout: "poker",
  description:
    "经典 UNO。按颜色、数字或功能接牌，剩一张时喊 UNO。支持反转、跳过、加二、万能与万能加四质疑，累计 500 分获胜。",
  minPlayers: 2,
  maxPlayers: 10,
  supportsBots: true,
  viewportFit: true,
  playerLayout: { flow: "horizontal", density: "compact" },
} as const;
