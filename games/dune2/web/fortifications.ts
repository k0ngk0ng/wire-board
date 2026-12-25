type Layers = { base: HTMLCanvasElement; top: HTMLCanvasElement };
const towers = new WeakMap<HTMLImageElement, Map<number, Layers>>();
const walls = new WeakMap<HTMLImageElement, Map<number, HTMLCanvasElement>>();

function canvas() {
  const el = document.createElement("canvas");
  el.width = el.height = 192;
  return el.getContext("2d")!;
}

function split(atlas: HTMLImageElement, index: number, colour: number) {
  const key = colour * 36 + index;
  let cache = towers.get(atlas);
  if (!cache) {
    cache = new Map();
    towers.set(atlas, cache);
  }
  const existing = cache.get(key);
  if (existing) return existing;
  const source = canvas();
  source.drawImage(
    atlas,
    (index % 12) * 192,
    (colour * 3 + Math.floor(index / 12)) * 192,
    192,
    192,
    0,
    0,
    192,
    192,
  );
  const shape = new Path2D();
  shape.arc(96, 96, 69, 0, Math.PI * 2);
  const polygon = (points: number[][]) => {
    shape.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) shape.lineTo(x, y);
    shape.closePath();
  };
  polygon([
    [86, 88],
    [104, 106],
    [32, 172],
    [18, 167],
    [15, 152],
  ]);
  if (index === 15) {
    polygon([
      [76, 0],
      [96, 22],
      [29, 91],
      [0, 64],
    ]);
    polygon([
      [175, 97],
      [192, 120],
      [144, 192],
      [99, 173],
    ]);
  }
  const top = canvas(),
    base = canvas();
  top.drawImage(source.canvas, 0, 0);
  top.globalCompositeOperation = "destination-in";
  top.fill(shape);
  base.drawImage(source.canvas, 0, 0);
  base.globalCompositeOperation = "destination-out";
  base.fill(shape);
  base.globalCompositeOperation = "destination-over";
  base.fillStyle = "#46472d";
  base.fillRect(3, 3, 186, 186);
  const result = { base: base.canvas, top: top.canvas };
  cache.set(key, result);
  return result;
}

export function tower(
  g: CanvasRenderingContext2D,
  atlas: HTMLImageElement,
  index: number,
  colour: number,
  x: number,
  y: number,
  size: number,
  octant: number,
) {
  const layers = split(atlas, index, colour);
  g.drawImage(layers.base, x, y, size, size);
  g.save();
  g.translate(x + size / 2, y + size / 2);
  g.rotate(((octant - 5) * Math.PI) / 4);
  g.drawImage(layers.top, -size / 2, -size / 2, size, size);
  g.restore();
}

export function wall(
  g: CanvasRenderingContext2D,
  atlas: HTMLImageElement,
  colour: number,
  mask: number,
  x: number,
  y: number,
  size: number,
) {
  const key = colour * 16 + mask;
  let cache = walls.get(atlas);
  if (!cache) {
    cache = new Map();
    walls.set(atlas, cache);
  }
  let image = cache.get(key);
  if (!image) {
    const source = canvas();
    source.drawImage(
      atlas,
      192,
      (colour * 3 + 1) * 192,
      192,
      192,
      0,
      0,
      192,
      192,
    );
    const piece = canvas();
    const shape = new Path2D();
    shape.rect(56, 56, 80, 80);
    if (mask & 1) shape.rect(56, 0, 80, 96);
    if (mask & 2) shape.rect(96, 56, 96, 80);
    if (mask & 4) shape.rect(56, 96, 80, 96);
    if (mask & 8) shape.rect(0, 56, 96, 80);
    piece.save();
    piece.clip(shape);
    piece.drawImage(source.canvas, 48, 0, 96, 192, 48, 0, 96, 192);
    if (mask & 10) {
      piece.save();
      piece.translate(96, 96);
      piece.rotate(Math.PI / 2);
      piece.drawImage(source.canvas, 48, 0, 96, 192, -48, -96, 96, 192);
      piece.restore();
    }
    piece.drawImage(source.canvas, 56, 64, 80, 64, 56, 64, 80, 64);
    piece.restore();
    image = piece.canvas;
    cache.set(key, image);
  }
  g.drawImage(image, x, y, size, size);
}

export function repair(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  enhanced: boolean,
) {
  g.save();
  g.translate(x, y);
  g.scale(size / 32, size / 32);
  g.rotate(Math.PI);
  const tool = new Path2D(
    "M -9 9 L 4 -4 L 3 -8 L 8 -12 L 7 -6 L 12 -7 L 9 -2 L 5 -1 L -5 12 L -10 12 Z",
  );
  g.lineJoin = "round";
  g.lineWidth = enhanced ? 2 : 1.5;
  g.strokeStyle = "#17120a";
  g.stroke(tool);
  g.fillStyle = "#f5f5e9";
  g.fill(tool);
  g.strokeStyle = "#e8ad35";
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(-7, 8);
  g.lineTo(4, -4);
  g.stroke();
  g.restore();
}
