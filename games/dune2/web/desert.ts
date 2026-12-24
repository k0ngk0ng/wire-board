function enlarge(source: ImageData) {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 128;
  const ctx = tile.getContext("2d")!;
  const image = ctx.createImageData(128, 128);
  const src = new Uint32Array(source.data.buffer);
  const dest = new Uint32Array(image.data.buffer);
  for (let i = 0; i < 1024; i++) {
    const x = i % 32,
      y = i >> 5;
    const color = src[i];
    const start = 512 * y + 4 * x;
    for (let offset = start; offset < start + 512; offset += 128)
      dest.fill(color, offset, offset + 4);
    const up = y ? src[i - 32] : color,
      down = y < 31 ? src[i + 32] : color;
    const left = x ? src[i - 1] : color,
      right = x < 31 ? src[i + 1] : color;
    if (up === down || left === right) continue;
    if (up === left) dest[start] = dest[start + 1] = dest[start + 128] = up;
    if (up === right)
      dest[start + 3] = dest[start + 2] = dest[start + 131] = up;
    if (down === left)
      dest[start + 384] = dest[start + 385] = dest[start + 256] = down;
    if (down === right)
      dest[start + 387] = dest[start + 386] = dest[start + 259] = down;
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

export class TerrainDetail {
  private source: CanvasRenderingContext2D;
  private cells = new Map<number, HTMLCanvasElement>();
  private tiles = new Map<string, HTMLCanvasElement>();
  constructor(landscape: HTMLImageElement, fx?: HTMLImageElement) {
    const sheet = document.createElement("canvas");
    sheet.width = landscape.naturalWidth;
    sheet.height = landscape.naturalHeight + 32;
    this.source = sheet.getContext("2d", { willReadFrequently: true })!;
    this.source.drawImage(landscape, 0, 0);
    if (fx)
      this.source.drawImage(
        fx,
        96,
        640,
        64,
        32,
        0,
        landscape.naturalHeight,
        64,
        32,
      );
  }
  tile(n: number) {
    const ready = this.cells.get(n);
    if (ready) return ready;
    const cols = this.source.canvas.width / 32;
    const raw = this.source.getImageData(
      (n % cols) * 32,
      Math.floor(n / cols) * 32,
      32,
      32,
    );
    const key = String.fromCharCode(...new Uint16Array(raw.data.buffer));
    let tile = this.tiles.get(key);
    if (!tile) {
      tile = enlarge(raw);
      this.tiles.set(key, tile);
    }
    this.cells.set(n, tile);
    return tile;
  }
}
