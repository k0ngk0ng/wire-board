export default {
  id: "realtime",
  name: "即时移动",
  description: "点击或按方向键移动，先到 100 者获胜。",
  category: "board",
  minPlayers: 2,
  maxPlayers: 2,
  supportsBots: true,
  realtime: true,
  requiresFullTable: true,
} as const;
