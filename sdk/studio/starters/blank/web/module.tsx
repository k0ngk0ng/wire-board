import type { BoardProps } from "../../../web/src/game-api/module";
import catalog from "./catalog";
function Rules() {
  return <p>{catalog.description}</p>;
}
function Board({ room, data, act, busy }: BoardProps<{ step: number }>) {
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

      <p>
        {room.status === "finished"
          ? "对局结束"
          : ready
            ? "轮到你操作"
            : "等待其他玩家"}
      </p>
      <button
        style={{ minHeight: 48 }}
        disabled={!ready}
        onClick={() => void act({ type: "confirm", step: data.step })}
      >
        确认
      </button>
    </main>
  );
}
export default { ...catalog, Board, Rules };
