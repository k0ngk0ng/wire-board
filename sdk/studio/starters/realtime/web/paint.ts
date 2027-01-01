import type { RaceView } from "./scene";

export function paintRace(canvas: HTMLCanvasElement, view: RaceView, self: number, localColor = "#f5bf4f") {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw Error("无法初始化比赛画布");
  context.fillStyle = "#101728";
  context.fillRect(0, 0, 512, 200);
  const order = self === 1 ? [1, 0] : [0, 1];
  for (const [lane, seat] of order.entries()) {
    const y = 54 + lane * 84;
    const x = 24 + (view.position[seat] * 464) / 100000;
    context.fillStyle = "#43516b";
    context.fillRect(24, y + 12, 464, 2);
    context.fillRect(488, y - 20, 2, 34);
    context.font = "16px sans-serif";
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = "#e9edf7";
    context.fillText("玩家 " + (seat + 1), 24, y - 30);
    context.textAlign = "right";
    context.fillText(Math.floor(view.position[seat] / 1000) + " / 100", 488, y - 30);
    context.fillStyle = seat === self ? localColor : "#65a9f2";
    context.fillRect(x - 8, y - 10, 16, 20);
    context.fillStyle = "#18213a";
    context.fillRect(x - 4, y - 5, 8, 3);
  }
}
