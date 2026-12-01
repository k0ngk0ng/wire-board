import type { CSSProperties, ReactNode } from "react";
import type { Card, Room } from "./types";
import {
  pokemonBallNames,
  pokemonBonusCount,
  pokemonCardName,
  pokemonColors,
  pokemonEvolutionNames,
  pokemonNeedsMaster,
} from "./splendor-pokemon-state";
import "./splendor-pokemon.css";

const PALETTE: Record<string, { main: string; sub: string; accent: string; bg1: string; bg2: string }> = {
  bulbasaur: { main: "#4eb883", sub: "#2d7f55", accent: "#d9534f", bg1: "#d5f5e3", bg2: "#58b37b" },
  ivysaur: { main: "#3fa47d", sub: "#d45582", accent: "#f2d06b", bg1: "#c7f0dc", bg2: "#3b8d63" },
  venusaur: { main: "#2e8b6e", sub: "#e34f79", accent: "#f8e06c", bg1: "#b4e8ce", bg2: "#246648" },
  caterpie: { main: "#68c754", sub: "#f2df68", accent: "#e85d50", bg1: "#dcf8d1", bg2: "#5aa14a" },
  metapod: { main: "#5aa844", sub: "#3b7a2c", accent: "#e9f5d5", bg1: "#d2efc9", bg2: "#3c7e31" },
  butterfree: { main: "#6b5ea8", sub: "#f7f5ff", accent: "#e84a5f", bg1: "#e3f3df", bg2: "#5d7cb0" },
  pidgey: { main: "#c49464", sub: "#f4e6c8", accent: "#7b4e2b", bg1: "#faf3e6", bg2: "#c2a889" },
  pidgeotto: { main: "#b88254", sub: "#f5dfba", accent: "#d94e4e", bg1: "#f7ebd8", bg2: "#b48a6b" },
  pidgeot: { main: "#c79658", sub: "#f6e7c4", accent: "#e04a42", bg1: "#fcf0cf", bg2: "#a8794c" },
  igglybuff: { main: "#f7a8c4", sub: "#ffd4e5", accent: "#d84870", bg1: "#fff0f6", bg2: "#d895b4" },
  jigglypuff: { main: "#f598b8", sub: "#ffdce8", accent: "#3ba89d", bg1: "#ffe8f0", bg2: "#c785a6" },
  wigglytuff: { main: "#f28cb0", sub: "#fff3f8", accent: "#3598c4", bg1: "#fde4ee", bg2: "#b56e98" },
  squirtle: { main: "#58b0df", sub: "#c78a4e", accent: "#f5df9c", bg1: "#d5effc", bg2: "#3c86bd" },
  wartortle: { main: "#4c8fd8", sub: "#a76f3d", accent: "#ebf5ff", bg1: "#cde5fc", bg2: "#2f6ab3" },
  blastoise: { main: "#366eb8", sub: "#8c5c32", accent: "#c5d4e6", bg1: "#bdd8f8", bg2: "#1f4785" },
  dratini: { main: "#6aa2e8", sub: "#eaf4ff", accent: "#396db8", bg1: "#dceaff", bg2: "#4a79be" },
  dragonair: { main: "#5590df", sub: "#f2f8ff", accent: "#43b0f1", bg1: "#d0e4ff", bg2: "#355da6" },
  dragonite: { main: "#e89c42", sub: "#f6df98", accent: "#3c8976", bg1: "#d8ecff", bg2: "#4b7ec4" },
  pichu: { main: "#f8dd5a", sub: "#2c2b33", accent: "#eb6f75", bg1: "#fff8cf", bg2: "#50526b" },
  pikachu: { main: "#f6c92c", sub: "#2c2620", accent: "#e44236", bg1: "#fff2b2", bg2: "#40435c" },
  raichu: { main: "#e88b2c", sub: "#f8e27a", accent: "#3c3228", bg1: "#fce5ae", bg2: "#353952" },
  gastly: { main: "#533d7a", sub: "#271b3d", accent: "#b890f0", bg1: "#dfd4f5", bg2: "#2e2444" },
  haunter: { main: "#68429e", sub: "#38225c", accent: "#ea526f", bg1: "#d4c3f0", bg2: "#291c40" },
  gengar: { main: "#58358a", sub: "#2f1b4d", accent: "#eb3f52", bg1: "#cbb7eb", bg2: "#1e1533" },
  charmander: { main: "#ee7b36", sub: "#f7d478", accent: "#e63c2e", bg1: "#ffe5cf", bg2: "#c24b2e" },
  charmeleon: { main: "#dc4c30", sub: "#f5c768", accent: "#f8e274", bg1: "#ffd7c7", bg2: "#a83324" },
  charizard: { main: "#e8682c", sub: "#2c828c", accent: "#f8d452", bg1: "#ffcfb8", bg2: "#8f281e" },
  machop: { main: "#7b9ab0", sub: "#d7d09c", accent: "#4e6a7e", bg1: "#f5ded8", bg2: "#984a45" },
  machoke: { main: "#6f86b8", sub: "#2b2f3a", accent: "#dc4a42", bg1: "#eed3cd", bg2: "#873c3c" },
  machamp: { main: "#647fb3", sub: "#f2c94c", accent: "#cc3e38", bg1: "#e7c9c2", bg2: "#732d2f" },
  scyther: { main: "#5ab552", sub: "#eff2d8", accent: "#2d6f30", bg1: "#dff8cf", bg2: "#256d3c" },
  snorlax: { main: "#2f6b7a", sub: "#f2e7ca", accent: "#1d4552", bg1: "#eef4f7", bg2: "#50788c" },
  lapras: { main: "#4698d6", sub: "#f4ebc8", accent: "#8d9aa6", bg1: "#d6f2ff", bg2: "#205f96" },
  aerodactyl: { main: "#8e82a8", sub: "#5e5078", accent: "#c2a8e6", bg1: "#e4dff0", bg2: "#3b3452" },
  arcanine: { main: "#e87830", sub: "#faf0cc", accent: "#2c2420", bg1: "#ffe3c4", bg2: "#a63820" },
  rayquaza: { main: "#2fa35b", sub: "#f2cd48", accent: "#d94343", bg1: "#d5ffe0", bg2: "#164f33" },
  mew: { main: "#f7b5d0", sub: "#ffe3ef", accent: "#56a8e8", bg1: "#fff0f8", bg2: "#8662ad" },
  articuno: { main: "#4ea8e8", sub: "#d2f0ff", accent: "#22539e", bg1: "#d8f5ff", bg2: "#1d4487" },
  mewtwo: { main: "#b8a8d8", sub: "#7a44a8", accent: "#e8d8ff", bg1: "#eadcff", bg2: "#3c1f63" },
  moltres: { main: "#f29b30", sub: "#ffde59", accent: "#dc3828", bg1: "#ffebc2", bg2: "#8c2618" },
};

export function PokeBallIcon({
  color = 4,
  size = 23,
}: {
  color?: number;
  size?: number;
}) {
  const topFill =
    color === 0
      ? "#2ca056"
      : color === 1
        ? "#f7f9fc"
        : color === 2
          ? "#2578db"
          : color === 3
            ? "#2d323e"
            : color === 4
              ? "#de3530"
              : "#7a39dc";
  const bandColor = color === 1 ? "#d83333" : "#1d222b";
  return (
    <svg
      className={`pokeball-svg ball-${color}`}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="18" fill="#f7f9fc" stroke="#1d222b" strokeWidth="2.4" />
      <path d="M2.2 20A18 18 0 0 1 37.8 20Z" fill={topFill} stroke="#1d222b" strokeWidth="2" />
      {color === 0 && (
        <>
          <path d="M8 10.5c4 2.5 8.5 3.5 12 3.5s8-1 12-3.5" fill="none" stroke="#c8f269" strokeWidth="3" strokeLinecap="round" />
          <path d="M12 6.5c3 1.5 5.5 2 8 2s5-.5 8-2" fill="none" stroke="#9be356" strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {color === 2 && (
        <>
          <path d="M7.5 11.5l7 5.5-2.6 2.2-6.6-5.2Z" fill="#e23d35" />
          <path d="M32.5 11.5l-7 5.5 2.6 2.2 6.6-5.2Z" fill="#e23d35" />
        </>
      )}
      {color === 3 && (
        <path d="M12 4.5v12.5h16V4.5" fill="none" stroke="#f5cb32" strokeWidth="3.6" strokeLinejoin="round" />
      )}
      {color === 5 && (
        <>
          <ellipse cx="10.5" cy="11.5" rx="4.2" ry="3.2" transform="rotate(-24 10.5 11.5)" fill="#e44ea8" />
          <ellipse cx="29.5" cy="11.5" rx="4.2" ry="3.2" transform="rotate(24 29.5 11.5)" fill="#e44ea8" />
          <path d="M15.8 14.5V8.8l4.2 3.8 4.2-3.8v5.7" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      <line x1="2.2" y1="20" x2="37.8" y2="20" stroke={bandColor} strokeWidth="3.4" />
      <circle cx="20" cy="20" r="6" fill="#ffffff" stroke={bandColor} strokeWidth="2.6" />
      <circle cx="20" cy="20" r="2.6" fill={color === 5 ? "#c58af9" : "#dce3ec"} />
      <ellipse cx="13.5" cy="10.5" rx="3.4" ry="1.8" transform="rotate(-28 13.5 10.5)" fill="#ffffff" opacity="0.45" />
    </svg>
  );
}

function PokemonSilhouette({ id, p }: { id: string; p: { main: string; sub: string; accent: string } }) {
  switch (id) {
    case "bulbasaur":
    case "ivysaur":
    case "venusaur":
      return (
        <g>
          <ellipse cx="50" cy="60" rx="22" ry="15" fill={p.main} stroke="#173322" strokeWidth="2" />
          <path d="M36 48c2-18 26-18 28 0Z" fill={p.sub} stroke="#173322" strokeWidth="2" />
          {id !== "bulbasaur" && <circle cx="50" cy="34" r={id === "venusaur" ? 11 : 7} fill={p.accent} opacity="0.92" />}
          <circle cx="40" cy="57" r="3" fill="#fff" />
          <circle cx="40" cy="57" r="1.6" fill={p.accent} />
          <circle cx="56" cy="57" r="3" fill="#fff" />
          <circle cx="56" cy="57" r="1.6" fill={p.accent} />
        </g>
      );
    case "charmander":
    case "charmeleon":
    case "charizard":
      return (
        <g>
          {id === "charizard" && (
            <>
              <path d="M44 46L14 20l8 28Z" fill={p.sub} stroke="#361812" strokeWidth="2" />
              <path d="M56 46l30-26-8 28Z" fill={p.sub} stroke="#361812" strokeWidth="2" />
            </>
          )}
          <path d="M62 68c16-2 20-18 12-26" fill="none" stroke={p.main} strokeWidth="6" strokeLinecap="round" />
          <path d="M74 36c6-8 10 2 4 10-5 2-8-3-4-10Z" fill={p.accent} />
          <ellipse cx="48" cy="56" rx="16" ry="20" fill={p.main} stroke="#3b1912" strokeWidth="2" />
          <ellipse cx="48" cy="60" rx="10" ry="13" fill={p.sub} />
          <circle cx="48" cy="36" r="12" fill={p.main} stroke="#3b1912" strokeWidth="2" />
          <circle cx="43" cy="34" r="2.6" fill="#fff" />
          <circle cx="53" cy="34" r="2.6" fill="#fff" />
          <circle cx="43.5" cy="34" r="1.4" fill="#1b1b22" />
          <circle cx="53.5" cy="34" r="1.4" fill="#1b1b22" />
        </g>
      );
    case "squirtle":
    case "wartortle":
    case "blastoise":
      return (
        <g>
          <ellipse cx="52" cy="56" rx="19" ry="20" fill={p.sub} stroke="#1a2c44" strokeWidth="2" />
          {id === "blastoise" && (
            <>
              <rect x="28" y="28" width="9" height="16" rx="3" transform="rotate(-24 28 28)" fill={p.accent} stroke="#1a2c44" strokeWidth="1.6" />
              <rect x="63" y="28" width="9" height="16" rx="3" transform="rotate(24 63 28)" fill={p.accent} stroke="#1a2c44" strokeWidth="1.6" />
            </>
          )}
          <ellipse cx="46" cy="58" rx="13" ry="15" fill={p.main} stroke="#1a2c44" strokeWidth="2" />
          <circle cx="46" cy="36" r="13" fill={p.main} stroke="#1a2c44" strokeWidth="2" />
          <circle cx="41" cy="35" r="2.6" fill="#162230" />
          <circle cx="51" cy="35" r="2.6" fill="#162230" />
        </g>
      );
    case "pichu":
    case "pikachu":
    case "raichu":
      return (
        <g>
          <path d="M36 38L26 14l16 18Z" fill={p.main} stroke="#28231a" strokeWidth="2" />
          <path d="M64 38l10-24-16 18Z" fill={p.main} stroke="#28231a" strokeWidth="2" />
          <path d="M26 14l5 12 4-5Z" fill={p.sub} />
          <path d="M74 14l-5 12-4-5Z" fill={p.sub} />
          <path d="M62 62l16-10-6-8 14-12" fill="none" stroke={p.main} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />
          <ellipse cx="50" cy="54" rx="18" ry="19" fill={p.main} stroke="#28231a" strokeWidth="2" />
          <circle cx="38" cy="54" r="4.2" fill={p.accent} />
          <circle cx="62" cy="54" r="4.2" fill={p.accent} />
          <circle cx="43" cy="46" r="2.8" fill="#1a1816" />
          <circle cx="57" cy="46" r="2.8" fill="#1a1816" />
          <circle cx="42.2" cy="45.2" r="1" fill="#fff" />
          <circle cx="56.2" cy="45.2" r="1" fill="#fff" />
        </g>
      );
    case "gastly":
    case "haunter":
    case "gengar":
      return (
        <g>
          <path d="M28 56L24 22l16 14 10-12 10 12 16-14-4 34c0 14-10 22-22 22S28 70 28 56Z" fill={p.main} stroke="#1d1030" strokeWidth="2" />
          <path d="M36 44l10 5-10 2Z" fill={p.accent} />
          <path d="M64 44l-10 5 10 2Z" fill={p.accent} />
          <path d="M37 60q13 9 26 0" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
        </g>
      );
    case "mewtwo":
    case "mew":
      return (
        <g>
          <path d="M58 64c20 4 24-22 10-34" fill="none" stroke={p.sub} strokeWidth="6" strokeLinecap="round" />
          <ellipse cx="48" cy="54" rx="15" ry="19" fill={p.main} stroke="#362052" strokeWidth="2" />
          <path d="M38 30l-4-12 10 8M58 30l4-12-10 8" fill={p.main} stroke="#362052" strokeWidth="2" />
          <circle cx="48" cy="36" r="12" fill={p.main} stroke="#362052" strokeWidth="2" />
          <circle cx="43" cy="35" r="2.8" fill={p.accent} />
          <circle cx="53" cy="35" r="2.8" fill={p.accent} />
        </g>
      );
    case "articuno":
    case "moltres":
    case "pidgey":
    case "pidgeotto":
    case "pidgeot":
    case "aerodactyl":
      return (
        <g>
          <path d="M48 48L12 24l12 30 22 4Z" fill={p.main} stroke="#1f2536" strokeWidth="2" />
          <path d="M52 48l36-24-12 30-22 4Z" fill={p.main} stroke="#1f2536" strokeWidth="2" />
          <ellipse cx="50" cy="54" rx="12" ry="18" fill={p.sub} stroke="#1f2536" strokeWidth="2" />
          <circle cx="50" cy="34" r="10" fill={p.main} stroke="#1f2536" strokeWidth="2" />
          <path d="M46 38l4 6 4-6Z" fill={p.accent} />
          <circle cx="46" cy="33" r="2" fill="#181c24" />
          <circle cx="54" cy="33" r="2" fill="#181c24" />
        </g>
      );
    case "rayquaza":
    case "dratini":
    case "dragonair":
    case "dragonite":
      return (
        <g>
          <path d="M24 68c0-20 20-16 26-26s-12-22 10-24c14-1 20 12 12 26-8 14 6 24-12 28" fill="none" stroke={p.main} strokeWidth="13" strokeLinecap="round" />
          <path d="M24 68c0-20 20-16 26-26s-12-22 10-24" fill="none" stroke={p.sub} strokeWidth="4" strokeDasharray="6 6" strokeLinecap="round" />
          <circle cx="62" cy="24" r="9" fill={p.main} stroke="#162e22" strokeWidth="2" />
          <circle cx="65" cy="22" r="2.2" fill={p.accent} />
        </g>
      );
    case "snorlax":
      return (
        <g>
          <path d="M34 32l-4-12 12 6M66 32l4-12-12 6" fill={p.main} stroke="#163038" strokeWidth="2" />
          <circle cx="50" cy="54" r="25" fill={p.main} stroke="#163038" strokeWidth="2" />
          <ellipse cx="50" cy="58" rx="17" ry="16" fill={p.sub} />
          <ellipse cx="50" cy="35" rx="12" ry="9" fill={p.sub} />
          <line x1="42" y1="34" x2="47" y2="34" stroke="#163038" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="53" y1="34" x2="58" y2="34" stroke="#163038" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      );
    default:
      return (
        <g>
          <circle cx="50" cy="52" r="21" fill={p.main} stroke="#1f2430" strokeWidth="2" />
          <ellipse cx="50" cy="58" rx="13" ry="11" fill={p.sub} />
          <path d="M36 36l-6-12 14 7M64 36l6-12-14 7" fill={p.accent} stroke="#1f2430" strokeWidth="1.8" />
          <circle cx="43" cy="48" r="2.8" fill="#1a1c24" />
          <circle cx="57" cy="48" r="2.8" fill="#1a1c24" />
          <circle cx="42.2" cy="47.2" r="1" fill="#fff" />
          <circle cx="56.2" cy="47.2" r="1" fill="#fff" />
        </g>
      );
  }
}

export function PokemonCard({
  card,
  onClick,
  selected = false,
  affordable = false,
}: {
  card: Card;
  onClick?: () => void;
  selected?: boolean;
  affordable?: boolean;
}) {
  const id = card.pokemonId ?? "pikachu";
  const p = PALETTE[id] ?? PALETTE.pikachu;
  const bonus = pokemonBonusCount(card);
  const needsMaster = pokemonNeedsMaster(card);
  const costCount = card.cost.filter((n) => n > 0).length + (needsMaster ? 1 : 0);
  const evolveColor = card.evolveCost?.findIndex((n) => n > 0) ?? -1;
  const evolveNeed = evolveColor >= 0 ? (card.evolveCost?.[evolveColor] ?? 0) : 0;
  const nextName = card.evolvesTo ? (pokemonEvolutionNames[card.evolvesTo] ?? card.evolvesTo) : "";

  return (
    <button
      type="button"
      className={`dev-card pokemon-card gem-${card.color}${card.rarity ? ` rarity-${card.rarity}` : ""}${selected ? " selected" : ""}${affordable ? " affordable" : ""}`}
      data-card-id={card.id}
      data-pokemon-id={id}
      onClick={onClick}
      aria-label={`${affordable ? "可收服，" : ""}${pokemonCardName(card)}，${card.points}分，${pokemonBallNames[card.color]}×${bonus}${needsMaster ? "，需要大师球×1" : ""}`}
      style={
        {
          "--card-color": pokemonColors[card.color],
          "--poke-bg1": p.bg1,
          "--poke-bg2": p.bg2,
          "--cost-columns": Math.min(2, Math.max(1, costCount)),
        } as CSSProperties
      }
    >
      <div className="card-top">
        <strong>{card.points}</strong>
        <span className="pokemon-bonus-wrap">
          <PokeBallIcon color={card.color} size={27} />
          {bonus > 1 && <em className="pokemon-bonus-mult">×{bonus}</em>}
        </span>
      </div>
      <div className="card-art pokemon-art">
        <svg viewBox="0 0 100 92" aria-hidden="true">
          <circle cx="50" cy="48" r="36" fill="#ffffff" opacity="0.28" />
          <PokemonSilhouette id={id} p={p} />
        </svg>
        <span className="pokemon-name-tag">
          {card.rarity === "legendary" ? "★ " : card.rarity === "rare" ? "◆ " : ""}
          {card.pokemonName}
        </span>
      </div>
      {evolveNeed > 0 && nextName && (
        <span
          className="pokemon-evolve-badge"
          title={`拥有 ${evolveNeed} 枚${pokemonBallNames[evolveColor]}永久折扣可进化为${nextName}`}
        >
          <span
            className="pokemon-evolve-pip"
            style={{
              background: pokemonColors[evolveColor],
              color: evolveColor === 1 ? "#2b2f38" : "#fff",
            }}
          >
            {evolveNeed}
          </span>
          <i>↗</i>
        </span>
      )}
      <div className="costs">
        {card.cost.map(
          (n, i) =>
            n > 0 && (
              <span
                className={`cost color-${i}`}
                key={i}
                style={{
                  background: pokemonColors[i],
                  color: i === 1 ? "#333842" : "#fff",
                }}
                title={pokemonBallNames[i]}
              >
                {n}
              </span>
            ),
        )}
        {needsMaster && (
          <span
            className="cost color-5 master-cost"
            style={{ background: pokemonColors[5], color: "#fff" }}
            title="必须支付 1 枚大师球"
          >
            M
          </span>
        )}
      </div>
    </button>
  );
}

export function SplendorPokemonCourt({
  room,
  renderCard,
}: {
  room: Room;
  renderCard: (card: Card) => ReactNode;
}) {
  const s = room.game!.splendor!;
  const rareCard = s.market[3]?.[0];
  const legendaryCard = s.market[4]?.[0];
  return (
    <div className="nobles-row pokemon-court" aria-label="稀有与传说宝可梦">
      <div className="board-section-label" data-fullscreen-protected>
        <PokeBallIcon color={5} size={20} />
        <span>
          稀有 · 传说<small>不可预留 · 18 分终局</small>
        </span>
      </div>
      <div className="pokemon-special-grid">
        <div className="pokemon-special-slot">
          <div className="pokemon-special-head">
            <span>稀有</span>
            <small>余 {s.remaining[3] ?? 0}</small>
          </div>
          {rareCard?.id ? (
            renderCard(rareCard)
          ) : (
            <div className="dev-card card-placeholder" aria-label="稀有宝可梦已全部收服" />
          )}
        </div>
        <div className="pokemon-special-slot">
          <div className="pokemon-special-head is-legendary">
            <span>传说</span>
            <small>余 {s.remaining[4] ?? 0}</small>
          </div>
          {legendaryCard?.id ? (
            renderCard(legendaryCard)
          ) : (
            <div className="dev-card card-placeholder" aria-label="传说宝可梦已全部收服" />
          )}
        </div>
      </div>
    </div>
  );
}
