export default {
  id: "turnbased",
  name: "取石对战",
  description: "从 7 颗石子开始，双方轮流取 1 或 2 颗，取完者胜。",
  category: "board",
  minPlayers: 2,
  maxPlayers: 2,
  supportsBots: true,
  requiresFullTable: true,
} as const;
