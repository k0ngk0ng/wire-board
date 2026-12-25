const plates = new Map<number, HTMLCanvasElement>();

export function foundation(size: number) {
  const cached = plates.get(size);
  if (cached) return cached;
  const plate = document.createElement("canvas");
  const span = size * 128;
  plate.width = plate.height = span;
  const g = plate.getContext("2d")!;
  const pixels = g.createImageData(span, span);
  let seed = 3951;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < span; y++) {
    for (let x = 0; x < span; x++) {
      const i = (y * span + x) * 4;
      const grain =
        95 +
        (noise() - 0.5) * 37 -
        ((x + y) * 9) / span +
        4 * Math.sin((x + y * 3) * 0.08) +
        3 * Math.cos((y - x) * 0.14);
      pixels.data.set([grain + 6, grain + 4, grain - 6, 255], i);
    }
  }
  g.putImageData(pixels, 0, 0);
  for (let n = 0; n < 350 * size * size; n++) {
    const x = noise() * span,
      y = noise() * span;
    g.strokeStyle = n % 2 ? "#ede2c022" : "#241c1228";
    g.lineWidth = 0.7 + noise() * 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + noise() * 12, y - noise() * 10);
    g.stroke();
  }
  const circle = (x: number, y: number, r: number, fill: string) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = i * 128,
        y = j * 128;
      g.strokeStyle = "#231f18";
      g.lineWidth = 4;
      g.strokeRect(x + 2, y + 2, 124, 124);
      g.fillStyle = "#cfc5a7";
      g.fillRect(x + 4, y + 4, 120, 2);
      g.fillRect(x + 4, y + 4, 2, 120);
      g.fillStyle = "#39352b";
      g.fillRect(x + 4, y + 121, 120, 3);
      g.fillRect(x + 121, y + 4, 3, 120);
      for (const a of [14, 114])
        for (const b of [14, 114]) {
          circle(x + a, y + b, 5, "#27241e");
          circle(x + a, y + b - 1, 3, "#a69c86");
          circle(x + a - 1, y + b - 2, 1.5, "#fff3ce");
        }
    }
  if (size === 2) {
    for (const [r, color] of [
      [19, "#25231f"],
      [16, "#afa48a"],
      [13, "#514d42"],
      [7, "#292720"],
      [4, "#d7c49b"],
    ] as const)
      circle(128, 128, r, color);
  }
  plates.set(size, plate);
  return plate;
}
