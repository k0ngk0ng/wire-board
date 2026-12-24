type Layers = { hull: HTMLCanvasElement; turret: HTMLCanvasElement };
const layers = new WeakMap<HTMLImageElement, Map<number, Layers>>();

function split(
  atlas: HTMLImageElement,
  index: number,
  colour: number,
  siege: boolean,
) {
  const key = colour * 36 + index;
  let cache = layers.get(atlas);
  if (!cache) {
    cache = new Map();
    layers.set(atlas, cache);
  }
  const ready = cache.get(key);
  if (ready) return ready;
  const make = () => {
    const piece = document.createElement("canvas");
    piece.width = piece.height = 192;
    const g = piece.getContext("2d")!;
    g.drawImage(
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
    return g;
  };
  const shape = new Path2D();
  if (siege) {
    shape.roundRect(67, 26, 20, 66, 8);
    shape.roundRect(104, 26, 20, 66, 8);
    shape.roundRect(59, 62, 74, 74, 29);
  } else {
    shape.roundRect(87, 26, 18, 63, 8);
    shape.roundRect(65, 70, 62, 71, 19);
  }
  const top = make(),
    base = make();
  top.globalCompositeOperation = "destination-in";
  top.fill(shape);
  base.globalCompositeOperation = "destination-out";
  base.fill(shape);
  base.globalCompositeOperation = "destination-over";
  base.fillStyle = "#0e1c33";
  base.fillRect(60, siege ? 48 : 56, 72, 79);
  base.fillStyle = "#213b5c";
  base.fillRect(64, 74, 64, 66);
  const result = { hull: base.canvas, turret: top.canvas };
  cache.set(key, result);
  return result;
}
export function armour(
  g: CanvasRenderingContext2D,
  atlas: HTMLImageElement,
  index: number,
  colour: number,
  siege: boolean,
  tile: number,
  heading: number,
  aim: number,
  firing: boolean,
) {
  const parts = split(atlas, index, colour, siege);
  g.save();
  g.rotate(heading);
  g.drawImage(parts.hull, -tile / 2, -tile / 2, tile, tile);
  g.restore();
  g.rotate(aim);
  if (firing) g.translate(0, tile / 24);
  g.drawImage(parts.turret, -tile / 2, -tile / 2, tile, tile);
}
