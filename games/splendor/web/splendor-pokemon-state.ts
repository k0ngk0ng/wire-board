import type { CSSProperties } from "react";
import type { Card, GemEvolveChoice, GemPlayer, Room, SplendorOptions } from "./types.ts";

export const pokemonBallNames = [
  "先机球",
  "治愈球",
  "超级球",
  "高级球",
  "精灵球",
  "大师球",
];

export const pokemonColors = [
  "#e8b828",
  "#e88eba",
  "#2580db",
  "#2d323e",
  "#dc3935",
  "#7c3aed",
];

export function pokemonLightInk(color: number): boolean {
  return color === 0 || color === 1;
}

const POKEMON_ATLAS_POOLS: Record<
  string,
  { file: string; cols: number; rows: number; max: number; offset: number }
> = {
  s1: { file: "stage1-v1.webp", cols: 7, rows: 5, max: 35, offset: 0 },
  s2: { file: "stage2-v1.webp", cols: 6, rows: 5, max: 30, offset: 0 },
  s3: { file: "stage3-v1.webp", cols: 5, rows: 3, max: 15, offset: 0 },
  rr: { file: "special-v1.webp", cols: 5, rows: 4, max: 10, offset: 0 },
  lg: { file: "special-v1.webp", cols: 5, rows: 4, max: 10, offset: 10 },
};

function atlasPercent(index: number, count: number): string {
  if (count <= 1) return "0%";
  const pct = (index * 100) / (count - 1);
  return `${Number(pct.toFixed(4))}%`;
}

export function pokemonCardArtwork(
  assets: string,
  pokemonId?: string,
): CSSProperties | undefined {
  if (!assets || !pokemonId) return undefined;
  const match = /^(s1|s2|s3|rr|lg)_(\d{2})$/.exec(pokemonId);
  if (!match) return undefined;
  const spec = POKEMON_ATLAS_POOLS[match[1]];
  const num = Number(match[2]);
  if (!spec || num < 1 || num > spec.max) return undefined;
  const cell = spec.offset + num - 1;
  const col = cell % spec.cols;
  const row = Math.floor(cell / spec.cols);
  return {
    backgroundImage: `url("${assets}/splendor/pokemon/${spec.file}")`,
    backgroundSize: `${spec.cols * 100}% ${spec.rows * 100}%`,
    backgroundPosition: `${atlasPercent(col, spec.cols)} ${atlasPercent(row, spec.rows)}`,
    backgroundRepeat: "no-repeat",
  };
}

export function pokemonBackArtwork(
  assets: string,
  index: number,
): CSSProperties | undefined {
  if (!assets || index < 0 || index > 4) return undefined;
  return {
    backgroundImage: `url("${assets}/splendor/pokemon/backs-v1.webp")`,
    backgroundSize: "500% 100%",
    backgroundPosition: `${index * 25}% 0%`,
    backgroundRepeat: "no-repeat",
  };
}

export function pokemonBallArtwork(
  assets: string,
  color: number,
): CSSProperties | undefined {
  if (!assets || color < 0 || color > 5) return undefined;
  return {
    backgroundImage: `url("${assets}/splendor/pokemon/balls-v1.webp")`,
    backgroundSize: "600% 100%",
    backgroundPosition: `${color * 20}% 0%`,
    backgroundRepeat: "no-repeat",
  };
}

export function pokemonRulesLabel(options?: SplendorOptions): string {
  return options?.pokemon ? "宝可梦扩展包" : "";
}

export function pokemonCanReserve(card: Card): boolean {
  return !card.rarity;
}

export function pokemonNeedsMaster(card: Card): boolean {
  return card.rarity === "rare" || card.rarity === "legendary";
}

export function pokemonBonusCount(card: Card): number {
  if (card.color < 0 || card.color > 4) return 0;
  return card.bonusCount || 1;
}

export function pokemonGoldNeeded(
  player: GemPlayer,
  card: Card,
  spent?: number[],
): number {
  const deficit = card.cost.reduce(
    (total, need, color) =>
      total +
      Math.max(
        0,
        need - player.bonus[color] - (spent?.[color] ?? player.tokens[color]),
      ),
    0,
  );
  return deficit + (pokemonNeedsMaster(card) ? 1 : 0);
}

export function pokemonDefaultPayment(
  player: GemPlayer,
  card: Card,
  spent?: number[],
): number[] {
  const tokens = card.cost.map(
    (need, color) =>
      spent?.[color] ??
      Math.min(Math.max(0, need - player.bonus[color]), player.tokens[color]),
  );
  return [...tokens, pokemonGoldNeeded(player, card, tokens)];
}

export function pokemonPaymentError(
  player: GemPlayer,
  card: Card,
  tokens: number[],
): string {
  if (pokemonNeedsMaster(card) && player.tokens[5] < 1) {
    return "收服稀有与传说宝可梦必须支付至少 1 枚大师球";
  }
  if (
    tokens.length !== 6 ||
    tokens.some(
      (n, color) => !Number.isInteger(n) || n < 0 || n > player.tokens[color],
    )
  ) {
    return "所持精灵球不足";
  }
  if (
    tokens
      .slice(0, 5)
      .some(
        (n, color) => n > Math.max(0, card.cost[color] - player.bonus[color]),
      )
  ) {
    return "支付了不需要的精灵球";
  }
  const needMaster = pokemonGoldNeeded(player, card, tokens);
  if (tokens[5] !== needMaster) {
    return pokemonNeedsMaster(card)
      ? "收服稀有与传说宝可梦需支付 1 枚大师球并补足缺少的颜色"
      : "大师球不足以补足费用";
  }
  return needMaster > player.tokens[5] ? "大师球不足" : "";
}

export function pokemonCanBuy(player: GemPlayer, card: Card): boolean {
  if (pokemonNeedsMaster(card) && player.tokens[5] < 1) return false;
  return pokemonGoldNeeded(player, card) <= player.tokens[5];
}

export function pokemonCardName(card: Card): string {
  if (!card.pokemonName) return `${pokemonBallNames[card.color]}宝可梦`;
  if (card.rarity === "legendary") return `传说 · ${card.pokemonName}`;
  if (card.rarity === "rare") return `稀有 · ${card.pokemonName}`;
  return card.pokemonName;
}

export function pokemonCardDescription(card: Card): string {
  const bonus = pokemonBonusCount(card);
  const parts = [`永久提供 ${bonus} 枚${pokemonBallNames[card.color]}折扣。`];
  if (card.rarity === "legendary") {
    parts.push("传说宝可梦不可预留，收服时必须支付 1 枚大师球。");
  } else if (card.rarity === "rare") {
    parts.push("稀有宝可梦不可预留，收服时必须支付 1 枚大师球，提供双倍永久球折扣。");
  } else if (card.evolvesTo && card.evolveCost) {
    const req = card.evolveCost
      .map((n, i) => (n ? `${pokemonBallNames[i]}永久折扣×${n}` : ""))
      .filter(Boolean)
      .join("、");
    parts.push(`拥有 ${req} 时，回合结束可免费进化为「${card.evolvesTo}」。`);
  }
  return parts.join("");
}

export function pokemonEvolveChoices(room: Room): GemEvolveChoice[] {
  const g = room.game;
  const s = g?.splendor;
  if (
    !g ||
    !s ||
    !s.options?.pokemon ||
    room.status !== "playing" ||
    room.spectating ||
    g.finished ||
    g.turn !== room.you ||
    room.seats[room.you]?.autoPlay ||
    s.players[room.you]?.eliminated ||
    g.phase !== "gem_evolve"
  ) {
    return [];
  }
  return s.evolveChoices ?? [];
}
