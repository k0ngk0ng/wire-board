function outline(n: number, width: number, has: (k: number) => boolean) {
  const path = new Path2D();
  const outer = [
    !has(n - width),
    n % width === width - 1 || !has(n + 1),
    !has(n + width),
    !(n % width) || !has(n - 1),
  ];
  const r = outer.map((side, i) =>
    side && outer[(i + 3) % 4] ? 10 + ((n + i * 7) % 5) : 0,
  );
  const at = (i: number, x: number, y: number) =>
    [
      [x, y],
      [32 - y, x],
      [32 - x, 32 - y],
      [y, 32 - x],
    ][i];
  path.moveTo(r[0], 0);
  let seed = n + 271;
  for (let side = 0; side < 4; side++) {
    const end = r[(side + 1) % 4];
    if (outer[side])
      for (let j = r[side] + 2; j < 32 - end; j += 2) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const [x, y] = at(
          side,
          j,
          ((seed >>> 24) / 255 - 0.32) * 2.8 + Math.sin(j * 0.36 + n) * 1.3,
        );
        path.lineTo(x, y);
      }
    const [x, y] = at(side, 32 - end, 0);
    path.lineTo(x, y);
    if (end) {
      const [a, b] = at(side, 32, 0);
      const [u, v] = at(side, 32, end);
      path.quadraticCurveTo(a, b, u, v);
    }
  }
  path.closePath();
  return path;
}

export function desert(
  img: HTMLImageElement,
  ground: string,
  width: number,
  height: number,
) {
  const map = document.createElement("canvas");
  map.width = width * 64;
  map.height = height * 64;
  const g = map.getContext("2d")!;
  g.scale(2, 2);
  function material(id: number) {
    const swatch = document.createElement("canvas");
    swatch.width = swatch.height = 576;
    swatch
      .getContext("2d")!
      .drawImage(img, id * 576, 1728, 576, 576, 0, 0, 576, 576);
    const pattern = g.createPattern(swatch, "repeat")!;
    pattern.setTransform(new DOMMatrix().scale(1 / 3));
    return pattern;
  }
  g.fillStyle = material(0);
  g.fillRect(0, 0, width * 32, height * 32);
  const rock = material(1);
  for (const kind of ["d", "r", "m"]) {
    const path = new Path2D();
    for (let n = 0; n < ground.length; n++) {
      if (ground[n] !== kind) continue;
      const x = (n % width) * 32,
        y = Math.floor(n / width) * 32;
      path.addPath(
        outline(n, width, (k) => ground[k] === kind),
        new DOMMatrix().translate(x, y),
      );
    }
    if (kind === "d") {
      g.globalAlpha = 0.78;
      g.fillStyle = material(2);
      g.fill(path);
      g.globalAlpha = 1;
      continue;
    }
    const mountain = kind === "m";
    g.save();
    g.translate(1, mountain ? 5 : 2);
    g.fillStyle = mountain ? "#321403c4" : "#623412ac";
    g.fill(path);
    g.restore();
    g.save();
    g.translate(-1, -1);
    g.fillStyle = "#db993d";
    g.fill(path);
    g.restore();
    g.fillStyle = rock;
    g.fill(path);
    if (mountain) {
      g.fillStyle = "#24132775";
      g.fill(path);
      g.save();
      g.clip(path);
      const painted = new Set<number>();
      for (let n = 0; n < ground.length; n++) {
        if (ground[n] !== kind || painted.has(n)) continue;
        let left = n % width,
          right = left,
          top = Math.floor(n / width),
          bottom = top;
        const group = new Set([n]);
        for (const id of group) {
          painted.add(id);
          const x = id % width,
            y = Math.floor(id / width);
          left = Math.min(x, left);
          right = Math.max(x, right);
          top = Math.min(y, top);
          bottom = Math.max(y, bottom);
          for (const next of [id - width, id + width, id - 1, id + 1])
            if (ground[next] === kind && Math.abs((next % width) - x) <= 1)
              group.add(next);
        }
        g.save();
        g.translate((left + right + 1) * 16, (top + bottom + 1) * 16);
        g.scale((right - left + 1) * 16, (bottom - top + 1) * 16);
        const gradient = g.createRadialGradient(
          -0.21,
          -0.31,
          0.1,
          0,
          0.02,
          1.18,
        );
        gradient.addColorStop(0, "#ffe098ab");
        gradient.addColorStop(0.23, "#ffca6355");
        gradient.addColorStop(0.55, "#c77a3121");
        gradient.addColorStop(0.76, "#200e07b8");
        gradient.addColorStop(1, "#140914b0");
        g.fillStyle = gradient;
        g.fillRect(-1, -1, 2, 2);
        g.restore();
      }
      g.restore();
    }
  }
  return map;
}

export class Deposits {
  private paths = new Map<number, { mask: number; path: Path2D }>();
  paint(
    g: CanvasRenderingContext2D,
    img: HTMLImageElement,
    spice: Record<number, number>,
    n: number,
    width: number,
    x: number,
    y: number,
    t: number,
  ) {
    const mask = [n - width, n + 1, n + width, n - 1].reduce(
      (v, k, i) => (spice[k] ? v | (1 << i) : v),
      0,
    );
    let tile = this.paths.get(n);
    if (!tile || tile.mask !== mask) {
      tile = { mask, path: outline(n, width, (k) => !!spice[k]) };
      this.paths.set(n, tile);
    }
    g.save();
    g.translate(x, y);
    g.scale(t / 32, t / 32);
    g.clip(tile.path);
    g.globalAlpha = spice[n] > 300 ? 0.95 : 0.58;
    g.drawImage(
      img,
      1728 + ((n % width) % 6) * 96,
      1728 + (Math.floor(n / width) % 6) * 96,
      96,
      96,
      -1,
      -1,
      34,
      34,
    );
    g.restore();
  }
}
