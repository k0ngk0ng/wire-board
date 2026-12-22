import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { RotateCw, RotateCcw, Layers, Megaphone } from "lucide-react";
import type { BoardProps } from "../../../web/src/game-api/module";
import { colors } from "./legacy-types";
import type { Card, Hue, View } from "./legacy-types";

const names = [
  "",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "反向",
  "跳过",
  "加二",
  "万色",
];
const marks = [
  "",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "⇄",
  "⊘",
  "+2",
  "✦",
];
function title(card: Card) {
  return (
    (card.color === "wild" ? "" : colors[card.color][0]) + names[card.rank]
  );
}

function Face({ card }: { card: Card }) {
  const icon = card.color === "wild" ? "✧" : colors[card.color][1];
  return (
    <span className="twinbow-face" aria-hidden="true" data-hue={card.color}>
      <span className="twinbow-index">
        {marks[card.rank]}
        <i>{icon}</i>
      </span>
      <span className="twinbow-print" data-wide={Math.trunc(card.rank) >= 10}>
        {marks[card.rank]}
      </span>
      <span className="twinbow-suit">{icon}</span>
    </span>
  );
}

function Lake() {
  return (
    <svg
      className="twinbow-lake"
      aria-hidden="true"
      viewBox="0 0 1000 500"
      preserveAspectRatio="xMidYMid slice"
    >
      <g fill="none" strokeWidth="5" opacity=".42">
        {["#f37565", "#ffbd5a", "#76ceaa", "#6586e0"].map((stroke, i) => (
          <path
            key={stroke}
            stroke={stroke}
            d={`M-55 390Q235 ${-234 + i * 13} 533 338M365 338Q715 ${-213 + i * 13} 1080 357`}
          />
        ))}
      </g>
      <path
        fill="#266276"
        d="M0 145 75 180 93 158 177 236 230 205 325 290 413 266 600 315 774 211 820 240 912 133 966 185 1000 160V400H0Z"
      />
      <path
        fill="#aac9bd"
        d="m51 169 24 11 18-22 46 43-45-26-9 18-11-6 2 12ZM856 198l56-65 54 52-51-28 10 26-21-18-7 9-7-1Z"
      />
      <path
        fill="#123f53"
        d="M0 207 76 234 131 219 216 302 252 289 336 329 627 334 739 277 774 285 852 217 915 255 1000 189V371H0Z"
      />
      <path
        fill="#0b3144"
        d="M0 249 77 275 112 304 217 325 289 358H0ZM1000 229 953 250 924 296 854 307 784 339 739 358H1000Z"
      />
      <path
        stroke="#e8cd8b"
        opacity=".46"
        d="M252 359H728M98 367h248m19 0h184m117 0h192M258 376h213m126 0h122M91 388h340m118 0h276M0 406h271m36 0h200m80 0h371"
      />
      <path
        fill="#fbdea0"
        d="m175 85 3 10 8 3-8 2-3 10-3-10-8-2 8-3ZM790 111l2 7 7 2-7 2-2 7-2-7-7-2 7-2ZM314 164l2 6 6 2-6 1-2 6-2-6-5-1 5-2ZM702 62l2 5 5 2-5 1-2 6-1-6-6-1 6-2Z"
      />
    </svg>
  );
}

export function LegacyBoard(props: BoardProps<View>) {
  return (
    <Table
      key={`${props.room.id}-${props.room.matchId}-${props.room.you}`}
      {...props}
    />
  );
}

function Table({ room, data, act, busy }: BoardProps<View>) {
  const [chosen, choose] = useState(0);
  const [hue, setHue] = useState<Hue>();
  const [called, setCalled] = useState(false);
  const [animated, setAnimated] = useState<number[]>([]);
  const previous = useRef(data);
  const hand = useRef<HTMLDivElement>(null);
  const finished = room.game?.finished;
  const mine =
    room.you === data.turn &&
    !finished &&
    !room.spectating &&
    !room.seats[room.you]?.autoPlay;
  const ready = mine && !busy && !room.loading;
  const selected = data.hand.find((c) => c.id === chosen);
  const wild = selected?.color === "wild";
  const twoLeft = Math.trunc(data.hand.length) === 2;
  const cards = [...data.hand].sort(
    (a, b) => Math.trunc(a.id) - Math.trunc(b.id),
  );
  const event = data.last;
  const player = (seat: number) =>
    Math.trunc(room.you) === Math.trunc(seat) ? "你" : room.seats[seat]?.name;
  const Direction = Math.trunc(data.direction) === 1 ? RotateCw : RotateCcw;
  useEffect(() => {
    const prev = previous.current;
    if (prev.move === data.move) return;
    previous.current = data;
    const added = data.hand.filter(
      (c) => !prev.hand.some((old) => old.id === c.id),
    );
    const changed = data.tops.filter((c, i) => c.id !== prev.tops[i].id);
    setAnimated([...added, ...changed].map((c) => c.id));
    setCalled(false);
    if (!selected) {
      choose(0);
      setHue(undefined);
    }
    if (added.length)
      hand.current
        ?.querySelector<HTMLElement>(`[data-card="${added[0].id}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [data, selected]);
  function select(card: Card) {
    choose(chosen === card.id ? 0 : card.id);
    setHue(undefined);
  }
  function play(pile: number) {
    if (!ready || !selected?.targets[pile] || (wild && !hue)) return;
    void act({
      type: "play",
      move: data.move,
      card: selected.id,
      pile,
      color: wild ? hue : undefined,
      call: twoLeft && called,
    });
  }
  const instruction = finished
    ? "本局结束"
    : !mine
      ? `等${player(data.turn)}出牌`
      : data.canDraw
        ? "无牌可接"
        : !selected
          ? data.drawn
            ? "可出刚摸的牌"
            : "选一张手牌"
          : !selected.targets.some(Boolean)
            ? "这张牌接不上"
            : wild && !hue
              ? "选择颜色"
              : selected.bridge
                ? "搭桥 · 出完再动一次"
                : "点亮起的牌叠";
  return (
    <section
      className="twinbow"
      data-move={data.move}
      data-ready={Boolean(ready)}
      aria-label="双虹接龙牌桌"
    >
      <Lake />
      <div className="twinbow-table">
        <div className="twinbow-players">
          {room.seats.map((seat, i) => (
            <span
              key={seat.id}
              data-fullscreen-protected=""
              data-current={data.turn === i && !finished}
            >
              <span>{player(i)}</span>
              <b>{data.counts[i]} 张</b>
            </span>
          ))}
        </div>
        <div className="twinbow-news" aria-live="polite">
          {event ? (
            <>
              <b>{player(event.seat)}</b>
              <span>{event.text}</span>
            </>
          ) : (
            <span>{player(data.turn)}先出牌</span>
          )}
        </div>
        <div className="twinbow-piles" data-controller-group="piles">
          {data.tops.map((card, pile) => {
            const allowed = ready && selected?.targets[pile] && (!wild || hue);
            return (
              <button
                type="button"
                key={pile}
                disabled={!allowed}
                aria-label={`${pile ? "右" : "左"}叠 · ${title(card)}`}
                onClick={() => play(pile)}
              >
                <span
                  className="twinbow-top"
                  key={card.id}
                  data-arrived={animated.includes(card.id)}
                >
                  <Face card={card} />
                </span>
              </button>
            );
          })}
          <span
            className="twinbow-direction"
            aria-label={Math.trunc(data.direction) === 1 ? "顺时针" : "逆时针"}
          >
            <Direction aria-hidden="true" />
          </span>
        </div>
        <div className="twinbow-actions" data-controller-group="actions">
          {wild && mine ? (
            <div className="twinbow-colors">
              {(Object.keys(colors) as Hue[]).map((color) => (
                <button
                  type="button"
                  data-hue={color}
                  key={color}
                  aria-pressed={hue === color}
                  disabled={!ready}
                  aria-label={`指定${colors[color][0]}色`}
                  onClick={() => setHue(color)}
                >
                  {colors[color][1]}
                </button>
              ))}
            </div>
          ) : (
            <span className="twinbow-hint">{instruction}</span>
          )}
          {mine && twoLeft && !data.canDraw && (
            <button
              type="button"
              className="twinbow-call"
              aria-pressed={called}
              disabled={!ready}
              onClick={() => setCalled(!called)}
            >
              <Megaphone size={16} />
              最后一张
            </button>
          )}
          {!room.spectating && (!wild || Boolean(data.drawn)) && (
            <button
              type="button"
              className="twinbow-draw"
              disabled={!ready || !(data.canDraw || data.drawn)}
              onClick={() =>
                void act({
                  type: data.drawn ? "pass" : "draw",
                  move: data.move,
                })
              }
            >
              <Layers size={16} />
              {data.drawn ? "保留" : data.remaining ? "摸牌" : "过牌"}
              <small>{data.remaining}</small>
            </button>
          )}
        </div>
        <div
          className="twinbow-hand"
          ref={hand}
          role="group"
          aria-label="你的手牌"
          data-controller-group="board"
        >
          <div
            className="twinbow-cards"
            style={{ "--cards": cards.length } as CSSProperties}
          >
            {cards.map((card) => (
              <button
                type="button"
                key={card.id}
                data-card={card.id}
                data-playable={card.targets.some(Boolean)}
                data-arrived={animated.includes(card.id)}
                data-drawn={data.drawn === card.id}
                disabled={finished || room.seats[room.you]?.autoPlay}
                aria-label={
                  title(card) +
                  (card.bridge ? " · 搭桥" : "") +
                  (data.drawn === card.id ? " · 新摸" : "")
                }
                aria-pressed={chosen === card.id}
                onClick={() => select(card)}
              >
                <Face card={card} />
              </button>
            ))}
          </div>
          {room.spectating && <span>观战中</span>}
        </div>
      </div>
    </section>
  );
}
