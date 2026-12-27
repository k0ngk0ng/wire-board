import { useState, useEffect } from "react";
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
}: BoardProps<{ step: number; position: number[] }>) {
  const ready =
    !busy && room.status === "playing" && room.game?.actors?.includes(room.you);
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [data.step]);
  function move(count: number) {
    if (ready) {
      setOffset(count);
      void act({ type: "move", count, step: data.step });
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") move(1);
      if (e.key === "ArrowLeft") move(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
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
      {data.position.map((n, i) => (
        <p key={i}>
          玩家 {i + 1}{" "}
          <progress value={n + (i === room.you ? offset : 0)} max={100} />
        </p>
      ))}
      <p>
        {room.status === "finished"
          ? "对局结束"
          : ready
            ? "轮到你操作"
            : "等待其他玩家"}
      </p>
      {[-1, 1].map((n) => (
        <button
          style={{ minHeight: 48, margin: 6 }}
          key={n}
          disabled={!ready}
          onClick={() => move(n)}
        >
          {n === 1 ? "向右" : "向左"}
        </button>
      ))}
    </main>
  );
}
export default { ...catalog, Board, Rules };
