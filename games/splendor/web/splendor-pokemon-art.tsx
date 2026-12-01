import { useContext, type CSSProperties, type ReactNode } from "react";
import type { Card, Room } from "./types";
import { AssetsContext } from "../../../web/src/ui/board-host";
import {
  pokemonBallArtwork,
  pokemonBallNames,
  pokemonBonusCount,
  pokemonCardArtwork,
  pokemonCardDescription,
  pokemonCardName,
  pokemonColors,
  pokemonLightInk,
  pokemonNeedsMaster,
} from "./splendor-pokemon-state";
import "./splendor-pokemon.css";

export function PokeBallIcon({
  color = 4,
  size = 23,
}: {
  color?: number;
  size?: number;
}) {
  const assets = useContext(AssetsContext);
  const sprite = pokemonBallArtwork(assets, color);
  if (sprite) {
    return (
      <span
        className={`pokeball-icon pokeball-sprite ball-${color}`}
        style={{ width: size, height: size, ...sprite }}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      className={`pokeball-icon pokeball-dot ball-${color}`}
      style={{
        width: size,
        height: size,
        backgroundColor: pokemonColors[color] ?? pokemonColors[4],
      }}
      aria-hidden="true"
    />
  );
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
  const assets = useContext(AssetsContext);
  const id = card.pokemonId ?? "";
  const art = pokemonCardArtwork(assets, id);
  const bonus = pokemonBonusCount(card);
  const needsMaster = pokemonNeedsMaster(card);
  const costCount = card.cost.filter((n) => n > 0).length + (needsMaster ? 1 : 0);
  const costSummary = [
    ...(needsMaster ? ["大师球×1"] : []),
    ...card.cost.map((n, i) => (n ? `${pokemonBallNames[i]}×${n}` : "")),
  ]
    .filter(Boolean)
    .join("、");
  const label = `${affordable ? "可收服，" : ""}${pokemonCardName(card)}，${card.points}分，${pokemonBallNames[card.color]}×${bonus}${costSummary ? `，费用 ${costSummary}` : ""}`;

  return (
    <button
      type="button"
      className={`dev-card pokemon-card gem-${card.color}${art ? " has-pokemon-art" : ""}${card.rarity ? ` rarity-${card.rarity}` : ""}${selected ? " selected" : ""}${affordable ? " affordable" : ""}`}
      data-card-id={card.id}
      data-pokemon-id={id}
      onClick={onClick}
      aria-label={label}
      title={`${pokemonCardName(card)} · ${pokemonCardDescription(card)}`}
      style={
        {
          "--card-color": pokemonColors[card.color] ?? pokemonColors[4],
          "--cost-columns": Math.min(2, Math.max(1, costCount)),
        } as CSSProperties
      }
    >
      {art ? (
        <span className="pokemon-card-image" style={art} aria-hidden="true" />
      ) : (
        <>
          <div className="card-top">
            <strong>{card.points}</strong>
            <span className="pokemon-bonus-wrap">
              <PokeBallIcon color={card.color} size={24} />
              {bonus > 1 && <em className="pokemon-bonus-mult">×{bonus}</em>}
            </span>
          </div>
          <div className="pokemon-fallback-body">
            <span className="pokemon-name-tag">{card.pokemonName}</span>
            {card.evolvesTo && (
              <small className="pokemon-fallback-evo">→ {card.evolvesTo}</small>
            )}
          </div>
          <div className="costs">
            {card.cost.map(
              (n, i) =>
                n > 0 && (
                  <span
                    className={`cost color-${i}`}
                    key={i}
                    style={{
                      background: pokemonColors[i],
                      color: pokemonLightInk(i) ? "#2e2418" : "#fff",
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
        </>
      )}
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
          稀有 · 传说<small>必含大师球 · 不可预留 · 18 分终局</small>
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
