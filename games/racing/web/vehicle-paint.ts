import { classicSeatColor } from "./classic-minimap.ts";

export const paintChoices = [
  { id: "seat", name: "席位色" },
  { id: "white", name: "珍珠白", hex: "#f2f4f6" },
  { id: "black", name: "曜石黑", hex: "#191b21" },
  { id: "silver", name: "金属银", hex: "#abaeb7" },
  { id: "red", name: "竞速红", hex: "#de2028" },
  { id: "blue", name: "深海蓝", hex: "#1264df" },
  { id: "yellow", name: "明黄", hex: "#ffca0f" },
  { id: "orange", name: "熔岩橙", hex: "#ff681e" },
  { id: "green", name: "翡翠绿", hex: "#088a54" },
  { id: "purple", name: "电光紫", hex: "#904ad5" },
];

export function vehiclePaint(id: string | undefined, seat: number) {
  return paintChoices.find((option) => option.id === id)?.hex ?? classicSeatColor(seat);
}

const sources = new Map<string, Promise<ImageData>>();

function readPaintTemplate(src: string) {
  const previous = sources.get(src);
  if (previous) return previous;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  const ready = image.decode().then(() => {
    if (image.width !== 480 || image.height !== 448) throw Error("车漆预览尺寸不匹配");
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  });
  sources.set(src, ready);
  return ready;
}

export async function paintedPreview(src: string, paint: string) {
  const { width, height, data } = await readPaintTemplate(src);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height / 2;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, canvas.height);
  const rgb = [1, 3, 5].map((i) => Number.parseInt(paint.slice(i, i + 2), 16) / 255);
  const length = image.data.length;
  for (let i = 0; i < length; i += 4) {
    for (let k = 0; k < 3; k++) {
      const p = i + k;
      image.data[p] = Math.round(data[p] + (data[p + length] - data[p]) * rgb[k]);
    }
    image.data[i + 3] = data[i + 3];
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/webp", 0.95);
}
