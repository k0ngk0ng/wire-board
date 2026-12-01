import type { Card, GemEvolveChoice, GemPlayer, Room, SplendorOptions } from "./types.ts";

export const pokemonBallNames = [
  "巢穴球",
  "纪念球",
  "超级球",
  "高级球",
  "精灵球",
  "大师球",
];

export const pokemonColors = [
  "#279652",
  "#eef2f6",
  "#2378d8",
  "#2d323d",
  "#dc3430",
  "#7c3aed",
];

export const pokemonEvolutionNames: Record<string, string> = {
  ivysaur: "妙蛙草",
  venusaur: "妙蛙花",
  metapod: "铁甲蛹",
  butterfree: "巴大蝶",
  pidgeotto: "比比鸟",
  pidgeot: "大比鸟",
  jigglypuff: "胖丁",
  wigglytuff: "胖可丁",
  wartortle: "卡咪龟",
  blastoise: "水箭龟",
  dragonair: "哈克龙",
  dragonite: "快龙",
  pikachu: "皮卡丘",
  raichu: "雷丘",
  haunter: "鬼斯通",
  gengar: "耿鬼",
  charmeleon: "火恐龙",
  charizard: "喷火龙",
  machoke: "豪力",
  machamp: "怪力",
};

export function pokemonRulesLabel(options?: SplendorOptions): string {
  return options?.pokemon ? "宝可梦扩展包" : "";
}

export function pokemonCanReserve(card: Card): boolean {
  return !card.rarity;
}

export function pokemonNeedsMaster(card: Card): boolean {
  return card.rarity === "legendary";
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
    return "收服传说宝可梦必须支付至少 1 枚大师球";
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
      ? "收服传说宝可梦需支付 1 枚大师球并补足缺少的颜色"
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
    parts.push("稀有宝可梦不可预留，提供双倍永久球折扣。");
  } else if (card.evolvesTo && card.evolveCost) {
    const req = card.evolveCost
      .map((n, i) => (n ? `${pokemonBallNames[i]}永久折扣×${n}` : ""))
      .filter(Boolean)
      .join("、");
    const nextName = pokemonEvolutionNames[card.evolvesTo] ?? card.evolvesTo;
    parts.push(`拥有 ${req} 时，回合结束可免费进化为「${nextName}」。`);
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
