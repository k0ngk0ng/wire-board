import { painted, surface, vec, rng } from "./shanghai-mesh.mjs";

export function grounds(face, data) {
  const rand = rng(1140);
  const garden = painted(4096, 4096, (ctx, w, h) => {
    ctx.fillStyle = "#78a04d";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 42) {
      ctx.fillStyle = i % 84 ? "#e9ed8630" : "#63845323";
      ctx.fillRect(i, 0, 42, h);
    }
    for (let j = 0; j < 700; j++) {
      const size = rand() * 480 + 16,
        cx = w * rand(),
        cy = h * rand();
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, size);
      gradient.addColorStop(0, rand() < 0.45 ? "rgba(187,187,87,.36)" : "rgba(51,92,40,.38)");
      gradient.addColorStop(1, "rgba(70,117,22,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(cx - size, cy - size, size * 2, size * 2);
    }
    ctx.save();
    ctx.setTransform(2, 0, 0, 2, 2048, 1460);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    function paths(list, fill, edge, size, dash = []) {
      ctx.setLineDash(dash);
      for (const shape of list) {
        ctx.beginPath();
        shape.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(x, z) : ctx.lineTo(x, z)));
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (edge) {
          ctx.strokeStyle = edge;
          ctx.lineWidth = size;
          ctx.stroke();
        }
      }
    }
    paths(data.water, "#448682", "#959f6a", 3);
    const cars = document.createElement("canvas");
    cars.width = 36;
    cars.height = 10;
    const lot = cars.getContext("2d");
    lot.fillStyle = "#929993";
    lot.fillRect(0, 0, 36, 10);
    lot.fillStyle = "#ecead0";
    lot.fillRect(0, 0, 1, 10);
    lot.fillRect(0, 0, 11, 1);
    lot.fillRect(25, 0, 11, 1);
    for (let j = 0; j < 3; j++) lot.fillRect(1, j * 3.33, 10, 0.32);
    const lines = ctx.createPattern(cars, "repeat");
    lines.setTransform(new DOMMatrix().rotate(-20));
    paths(data.lot, lines, "#d5d1bb", 2);
    paths(data.aisle, null, "#c1bcb0", 5);
    paths(data.path, null, "#dbceb6", 2.8);
    paths(data.road, null, "#d8d8c9", 14.3);
    paths(data.road, null, "#868b8b", 12.6);
    paths(data.road, null, "#f5ecca", 0.6, [6, 4]);
    paths(data.lane, null, "#d5d6be", 5.85);
    paths(data.lane, null, "#9a9c92", 5.12);
    paths(data.link, null, "#c1c3af", 12.8);
    paths(data.link, null, "#798082", 11.1);
    paths(data.kart, null, "#bfc2b0", 9);
    paths(data.kart, null, "#555d60", 7.5);
    paths(data.kart, null, "#b7b8ae", 0.35, [3, 3]);
    ctx.restore();
    const buffer = ctx.getImageData(0, 0, w, h);
    const pixels = buffer.data;
    for (let p = 0; p < pixels.length; p += 4) {
      const v = (rand() - 0.5) * 19;
      const x = (p / 4) % w,
        y = Math.floor(p / (4 * w));
      const blend = Math.min(1, Math.min(x, w - x, y, h - y) / 228);
      pixels[p] = blend * (pixels[p] + v) + (1 - blend) * 121;
      pixels[p + 1] = blend * (pixels[p + 1] + v) + (1 - blend) * 155;
      pixels[p + 2] = blend * (pixels[p + 2] + v) + (1 - blend) * 74;
    }
    ctx.putImageData(buffer, 0, 0);
  });
  const ground = surface("Circuit grounds", garden);
  face(
    vec(-1024, -0.71, -730),
    vec(1024, -0.71, -730),
    vec(1024, -0.71, 1318),
    vec(-1024, -0.71, 1318),
    ground,
    0,
    1,
    1,
    0,
  );
  return garden.image.getContext("2d");
}
