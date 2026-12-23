export default {
  id: "nineball",
  name: "九球对决",
  description:
    "先碰台面上号码最小的球，找准角度借球入袋。合法打进 9 号球即获胜。",
  category: "sports",
  minPlayers: 2,
  maxPlayers: 2,
  requiresFullTable: true,
  supportsBots: true,
  playerLayout: { flow: "horizontal", density: "compact" },
} as const;
