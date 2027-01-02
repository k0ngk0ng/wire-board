import type { RaceView } from "./scene";

type LayerCache = {
  target: CanvasRenderingContext2D;
  layer: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  self: number;
  scores: [number, number];
  painted: boolean;
  lastX: [number, number];
  lastColor: string;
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

function drawMarker(context: CanvasRenderingContext2D, x: number, y: number, color: string) {
  context.fillStyle = color;
  context.fillRect(x - 8, y - 10, 16, 20);
  context.fillStyle = "#18213a";
  context.fillRect(x - 4, y - 5, 8, 3);
}

export function paintRace(canvas: HTMLCanvasElement, view: RaceView, self: number, localColor = "#f5bf4f") {
  let cache = layerCaches.get(canvas);
  const context = cache?.target ?? canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw Error("无法初始化比赛画布");
  const order = self === 1 ? [1, 0] : [0, 1];
  const scores: [number, number] = [
    Math.floor(view.position[order[0]] / 1000),
    Math.floor(view.position[order[1]] / 1000),
  ];
  if (typeof document !== "undefined" && typeof context.drawImage === "function") {
    if (!cache) {
      const layer = document.createElement("canvas");
      layer.width = 512;
      layer.height = 200;
      const layerCtx = layer.getContext("2d", { alpha: false });
      if (layerCtx) {
        cache = { target: context, layer, ctx: layerCtx, self: -999, scores: [-1, -1], painted: false, lastX: [0, 0], lastColor: "" };
        layerCaches.set(canvas, cache);
      }
    }
    if (cache) {
      let full = !cache.painted || cache.lastColor !== localColor;
      if (cache.self !== self) {
        cache.self = self;
        cache.scores = [scores[0], scores[1]];
        drawStaticBase(cache.ctx, order, scores);
        full = true;
      } else {
        for (let lane = 0; lane < 2; lane++) {
          if (cache.scores[lane] !== scores[lane]) {
            cache.scores[lane] = scores[lane];
            updateLaneScore(cache.ctx, lane, scores[lane]);
            full = true;
          }
        }
      }
      const nextX: [number, number] = [
        24 + (view.position[order[0]] * 464) / 100000,
        24 + (view.position[order[1]] * 464) / 100000,
      ];
      if (full) {
        context.drawImage(cache.layer, 0, 0);
        for (let lane = 0; lane < 2; lane++) {
          const seat = order[lane];
          drawMarker(context, nextX[lane], 54 + lane * 84, seat === self ? localColor : "#65a9f2");
        }
      } else {
        const moved0 = nextX[0] !== cache.lastX[0];
        const moved1 = nextX[1] !== cache.lastX[1];
        const draw0 = moved0 || !moved1;
        const draw1 = moved1;
        let minX = 512;
        let maxX = 0;
        if (draw0) {
          minX = Math.min(minX, cache.lastX[0], nextX[0]);
          maxX = Math.max(maxX, cache.lastX[0], nextX[0]);
        }
        if (draw1) {
          minX = Math.min(minX, cache.lastX[1], nextX[1]);
          maxX = Math.max(maxX, cache.lastX[1], nextX[1]);
        }
        const dx = Math.max(0, Math.floor(minX - 10));
        const rx = Math.min(512, Math.ceil(maxX + 10));
        const dw = Math.max(1, rx - dx);
        const dy = draw0 ? 43 : 127;
        const ry = draw1 ? 149 : 65;
        const dh = ry - dy;
        context.drawImage(cache.layer, dx, dy, dw, dh, dx, dy, dw, dh);
        if (draw0) drawMarker(context, nextX[0], 54, order[0] === self ? localColor : "#65a9f2");
        if (draw1) drawMarker(context, nextX[1], 138, order[1] === self ? localColor : "#65a9f2");
      }
      cache.painted = true;
      cache.lastX = nextX;
      cache.lastColor = localColor;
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
    drawMarker(context, x, y, seat === self ? localColor : "#65a9f2");
  }
}
