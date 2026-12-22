type SpiritBirthLayer = "glyph" | "halo" | "body";
type SpiritBirthKeyframe = { offset: number; transform: string; opacity?: number };

export function spiritBirthMotion(layer: SpiritBirthLayer): { delayMs: number; durationMs: number; keyframes: SpiritBirthKeyframe[] } {
  const keyframes = Array.from({ length: 61 }, (_, index): SpiritBirthKeyframe => {
    const offset = index / 60;
    const exponent = 2 ** (10 * (offset - 1));
    if (layer === "glyph") {
      const progress = index === 0 ? 0 : exponent - 1 / 1000;
      return { offset, transform: `scale(${5 / 2 - 3 / 2 * progress})`, opacity: offset };
    }
    const period = 3 / 10;
    const progress = index === 0 || index === 60 ? offset : -exponent * Math.sin((offset - 1 - period / 4) * 2 * Math.PI / period);
    if (layer === "halo") return { offset, transform: `scale(${4 / 5 + 2 / 5 * progress})`, opacity: offset ** 2 };
    return { offset, transform: `scale(${1 + progress / 5})` };
  });
  return { delayMs: { glyph: 0, halo: 350, body: 400 }[layer], durationMs: 300, keyframes };
}
