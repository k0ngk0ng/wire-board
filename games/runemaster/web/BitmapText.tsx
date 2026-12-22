import fonts from "../assets/fonts.json";
import { layoutBitmapText, type BitmapFont } from "./bitmap";
import { mediaURL } from "./media";

type FontName = "spirit" | "match" | "blue" | "green" | "red" | "violet" | "yellow";

export function BitmapText({ text, font = "match", scaleBasisPoints = 10000, className }: { text: string; font?: FontName; scaleBasisPoints?: number; className?: string }) {
  const definition = fonts.fonts[font] as BitmapFont;
  const layout = layoutBitmapText(text, definition);
  const source = mediaURL(definition.image);
  return <svg className={`rm-bitmap-text${className ? ` ${className}` : ""}`} role="img" aria-label={text} viewBox={`0 0 ${Math.max(1, layout.width)} ${Math.max(1, layout.height)}`} style={{ width: `${layout.width * scaleBasisPoints / 64000}cqw`, height: `${layout.height * scaleBasisPoints / 64000}cqw` }}>
    {layout.glyphs.map((glyph, index) => <svg key={index} x={glyph.left} y={glyph.top} width={glyph.width} height={glyph.height} viewBox={`${glyph.x} ${glyph.y} ${glyph.width} ${glyph.height}`} overflow="hidden"><image href={source} width={definition.width} height={definition.height} /></svg>)}
  </svg>;
}
