import type { RaceView } from "./scene";

type LayerCache = {
  layer: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  self: number;
  scores: [number, number];
};

const layerCaches = new WeakMap<HTMLCanvasElement, LayerCache>();

function drawStaticBase(ctx: CanvasRenderingContext2D, order: readonly number[], scores: readonly number[]) {
  ctx.fillStyle = "#101728";
  ctx.fillRect(0, 0, 512, 200);
  ctx.font = "16px sans-serif";
  ctx.textBaseline = "middle";
  for (const [lane, seat] of order.entries()) {
    const y = 54 + lane * 84;
    ctx.fillStyle = "#43516b";
    ctx.fillRect(24, y + 12, 464, 2);
    ctx.fillRect(488, y - 20, 2, 34);
    ctx.textAlign = "left";
    ctx.fillStyle = "#e9edf7";
    ctx.fillText("玩家 " + (seat + 1), 24, y - 30);
    ctx.textAlign = "right";
    ctx.fillText(scores[lane] + " / 100", 488, y - 30);
  }
}

function updateLaneScore(ctx: CanvasRenderingContext2D, lane: number, score: number) {
  const y = 54 + lane * 84;
  ctx.fillStyle = "#101728";
  ctx.fillRect(340, y - 44, 160, 28);
  ctx.fillStyle = "#43516b";
  ctx.fillRect(488, y - 20, 2, 34);
  ctx.font = "16px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#e9edf7";
  ctx.fillText(score + " / 100", 488, y - 30);
}

export function paintRace(canvas: HTMLCanvasElement, view: RaceView, self: number, localColor = "#f5bf4f") {
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw Error("无法初始化比赛画布");
  const order = self === 1 ? [1, 0] : [0, 1];
  const scores: [number, number] = [
    Math.floor(view.position[order[0]] / 1000),
    Math.floor(view.position[order[1]] / 1000),
  ];
  if (typeof document !== "undefined" && typeof context.drawImage === "function") {
    let cache = layerCaches.get(canvas);
    if (!cache) {
      const layer = document.createElement("canvas");
      layer.width = 512;
      layer.height = 200;
      const layerCtx = layer.getContext("2d", { alpha: false });
      if (layerCtx) {
        cache = { layer, ctx: layerCtx, self: -999, scores: [-1, -1] };
        layerCaches.set(canvas, cache);
      }
    }
    if (cache) {
      if (cache.self !== self) {
        cache.self = self;
        cache.scores = [scores[0], scores[1]];
        drawStaticBase(cache.ctx, order, scores);
      } else {
        for (let lane = 0; lane < 2; lane++) {
          if (cache.scores[lane] !== scores[lane]) {
            cache.scores[lane] = scores[lane];
            updateLaneScore(cache.ctx, lane, scores[lane]);
          }
        }
      }
      context.drawImage(cache.layer, 0, 0);
      for (const [lane, seat] of order.entries()) {
        const y = 54 + lane * 84;
        const x = 24 + (view.position[seat] * 464) / 100000;
        context.fillStyle = seat === self ? localColor : "#65a9f2";
        context.fillRect(x - 8, y - 10, 16, 20);
        context.fillStyle = "#18213a";
        context.fillRect(x - 4, y - 5, 8, 3);
      }
      return;
    }
  }
  context.fillStyle = "#101728";
  context.fillRect(0, 0, 512, 200);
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
