import type { BoardProps } from "../../../web/src/game-api/module";
import catalog from "./catalog";
function Rules() {
  return <p>{catalog.description}</p>;
}
function Board({
  room,
  data,
  act,
  busy,
}: BoardProps<{ step: number; left: number }>) {
  const ready =
    !busy && room.status === "playing" && room.game?.actors?.includes(room.you);

  return (
    <main
      style={{
        maxWidth: 560,
        margin: "auto",
        padding: 24,
        textAlign: "center",
      }}
    >
      <h2>{catalog.name}</h2>
      <Rules />
      <h3>还剩 {data.left} 颗</h3>
      <p>
        {room.status === "finished"
          ? "对局结束"
          : ready
            ? "轮到你操作"
            : "等待其他玩家"}
      </p>
      {[1, 2].map((n) => (
        <button
          style={{ minHeight: 48, margin: 6 }}
          key={n}
          disabled={!ready || n > data.left}
          onClick={() => void act({ type: "take", count: n, step: data.step })}
        >
          取 {n} 颗
        </button>
      ))}
    </main>
  );
}
export default { ...catalog, Board, Rules };
