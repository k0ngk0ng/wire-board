export type BitmapGlyph = { id: number; x: number; y: number; width: number; height: number; xoffset: number; yoffset: number; xadvance: number };
export type BitmapFont = {
  image: string;
  lineHeight: number;
  width: number;
  height: number;
  chars: BitmapGlyph[];
  kernings?: { first: number; second: number; amount: number }[];
};
export type PositionedGlyph = BitmapGlyph & { left: number; top: number };

export function layoutBitmapText(text: string, font: BitmapFont) {
  const glyphs: PositionedGlyph[] = [];
  const characters = new Map(font.chars.map(glyph => [glyph.id, glyph]));
  let cursor = 0;
  let width = 0;
  let height = font.lineHeight;
  let previous: number | null = null;
  for (const character of text) {
    const id = character.codePointAt(0)!;
    const glyph = characters.get(id);
    if (!glyph) throw new Error(`原版位图字体缺少 ${character}`);
    const kerning = font.kernings?.find(pair => pair.first === previous && pair.second === id);
    cursor += kerning?.amount ?? 0;
    const positioned = { ...glyph, left: cursor + glyph.xoffset, top: glyph.yoffset };
    glyphs.push(positioned);
    cursor += glyph.xadvance;
    width = Math.max(width, cursor, positioned.left + glyph.width);
    height = Math.max(height, positioned.top + glyph.height);
    previous = id;
  }
  return { glyphs, width, height };
}

export function elasticProgress(basisPoints: number) {
  if (basisPoints === 0) return 0;
  if (basisPoints === 10000) return 1;
  const progress = basisPoints / 10000;
  return Math.pow(2, -10 * progress) * Math.sin((progress - 0.075) * Math.PI * 2 / 0.3) + 1;
}
