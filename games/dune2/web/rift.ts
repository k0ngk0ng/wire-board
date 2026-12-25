export function drawRiftPreview(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  const g = canvas.getContext("2d")!;
  const shapes = [
    [
      "#805330",
      [
        [14, 13, 9, 6],
        [34, 28, 6, 10],
        [10, 59, 6, 9],
        [44, 64, 8, 6],
        [53, 84, 9, 7],
        [26, 118, 9, 5],
        [63, 113, 7, 5],
        [17, 95, 7, 7],
        [63, 16, 7, 7],
      ],
    ],
    [
      "#4c2b1c",
      [
        [20, 25, 3, 10],
        [24, 35, 4, 6],
        [37, 48, 10, 3],
        [49, 45, 6, 4],
        [55, 52, 3, 7],
        [56, 70, 3, 6],
        [50, 74, 8, 3],
        [30, 76, 7, 3],
        [27, 81, 3, 5],
        [45, 109, 5, 8],
        [8, 121, 4, 3],
      ],
    ],
    [
      "#bc470e",
      [
        [26, 10, 4, 3],
        [9, 37, 3, 4],
        [45, 28, 4, 3],
        [25, 61, 5, 3],
        [63, 63, 5, 6],
        [40, 87, 4, 3],
        [54, 99, 4, 3],
        [12, 113, 4, 3],
        [34, 105, 3, 3],
        [17, 86, 4, 2],
        [63, 7, 4, 2],
      ],
    ],
  ] as const;
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 64; x++) {
      const wave =
        (x + 2 * y + Math.floor(y / 8) * 3 + Math.floor(x / 12) * 5) % 29;
      g.fillStyle = wave < 5 ? "#dfad65" : "#c08c44";
      g.fillRect(x, y, 1, 1);
      g.fillRect(127 - x, y, 1, 1);
    }
  for (const [color, ellipses] of shapes)
    for (const [x, y, w, h] of ellipses) {
      for (let dy = -h; dy <= h; dy++)
        for (let dx = -w; dx <= w; dx++) {
          const a = x + dx,
            b = y + dy,
            d = dx * dx * h * h + dy * dy * w * w;
          if (20 * d > (18 + ((a * 13 + b * 7 + a * b) % 5)) * w * w * h * h)
            continue;
          g.fillStyle =
            color === "#bc470e" && d * 3 < w * w * h * h ? "#8b3010" : color;
          g.fillRect(a, b, 1, 1);
          g.fillRect(127 - a, b, 1, 1);
        }
    }
}

export function riftTile(
  g: CanvasRenderingContext2D,
  img: HTMLImageElement,
  land: string,
  n: number,
  quantity: number,
  x: number,
  y: number,
  t: number,
) {
  const rock = land[n] === "r",
    cliff = land[n] === "m";
  const kind = rock || cliff ? 1 : quantity ? 3 : land[n] === "d" ? 2 : 0;
  const sx = (n % 128) % 6,
    sy = Math.floor(n / 128) % 6;
  g.drawImage(img, kind * 576 + sx * 96, 1728 + sy * 96, 96, 96, x, y, t, t);
  if (cliff) {
    g.fillStyle = "#1c0d06a8";
    g.fillRect(x, y, t, t);
  }
  if (rock || cliff) {
    const edge = Math.max(1, Math.round(t / 14));
    g.fillStyle = cliff ? "#ce9859" : "#edc187";
    if (land[n - 128] !== land[n]) g.fillRect(x, y, t, edge);
    if (land[n - 1] !== land[n]) g.fillRect(x, y, edge, t);
    g.fillStyle = "#321707";
    if (land[n + 128] !== land[n]) g.fillRect(x, y + t - edge, t, edge);
    if (land[n + 1] !== land[n]) g.fillRect(x + t - edge, y, edge, t);
  }
}
