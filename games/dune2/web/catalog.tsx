import { mergeStreamData } from "./stream";
export default {
  id: "dune2",
  name: "沙丘 2",
  category: "realtime",
  description:
    "厄崔迪、哈肯尼与奥多斯争夺厄拉科斯。采集香料，扩建基地，用家族装甲和王宫武器击败对手。",
  minPlayers: 2,
  maxPlayers: 3,
  playerCounts: [2, 3],
  requiresFullTable: false,
  supportsBots: true,
  realtime: true,
  ownsSounds: true,
  streamInputOnly: true,
  fullscreenToolbarOverlay: true,
  mergeStreamData,
  Cover: () => (
    <img
      width={480}
      height={285}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
      src="/dune2/cover-remastered.png"
      alt="沙丘 2 · 厄拉科斯之战"
    />
  ),
} as const;
