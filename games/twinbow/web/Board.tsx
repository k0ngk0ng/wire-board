import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { RotateCw, RotateCcw } from "lucide-react";
import type { BoardProps } from "../../../web/src/game-api/module";
import { Modal } from "../../../web/src/ui/board-host";
import { LegacyBoard } from "./LegacyBoard";
import type { View as LegacyView } from "./legacy-types";
import { colors } from "./types";
import type { Card, Hue, View } from "./types";

const names = [
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "反转",
  "跳过",
  "+2",
  "万能",
  "+4",
];
const marks = [
  "0",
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
  "+4",
];
function title(card: Card) {
  return (
    (card.color && card.color !== "wild" ? colors[card.color] : "") +
    names[card.rank]
  );
}
function Face({ card }: { card: Card }) {
  const black = Math.trunc(card.rank) >= 13;
  return (
    <span
      className="uno-face"
      aria-hidden="true"
      data-hue={black ? "wild" : card.color}
    >
      <span className="uno-index">{marks[card.rank]}</span>
      <span className="uno-oval" data-wide={Math.trunc(card.rank) >= 10}>
        {black ? (
          <span className="uno-wild">
            <i />
            <i />
            <i />
            <i />
            {Math.trunc(card.rank) === 14 && <b>+4</b>}
          </span>
        ) : (
          <span className="uno-number">{marks[card.rank]}</span>
        )}
      </span>
      <span className="uno-corner">{marks[card.rank]}</span>
    </span>
  );
}
export function Board(props: BoardProps<View>) {
  if ((props.data as unknown as { ruleset: string }).ruleset === "legacy")
    return <LegacyBoard {...(props as unknown as BoardProps<LegacyView>)} />;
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
  const [showProof, setShowProof] = useState(false);
  const [arrived, setArrived] = useState<number[]>([]);
  const previous = useRef(data);
  const hand = useRef<HTMLDivElement>(null);
  const human =
    !room.spectating &&
    Math.trunc(room.you) >= 0 &&
    !room.seats[room.you]?.autoPlay;
  const ready = human && !busy && !room.loading && !room.game?.finished;
  const mine = ready && room.you === data.turn;
  const selected = data.hand.find((card) => card.id === chosen);
  const two = Math.trunc(data.hand.length) === 2;
  const wild = selected && Math.trunc(selected.rank) >= 13;
  const normal = data.phase === "play";
  const cards = [...data.hand].sort(
    (a, b) => Math.trunc(a.id) - Math.trunc(b.id),
  );
  const Direction = Math.trunc(data.direction) === 1 ? RotateCw : RotateCcw;
  const player = (seat: number) =>
    Math.trunc(seat) === Math.trunc(room.you) ? "你" : room.seats[seat]?.name;
  useEffect(() => {
    const before = previous.current;
    if (before.move === data.move) return;
    previous.current = data;
    setCalled(false);
    if (before.round !== data.round) {
      choose(0);
      setHue(undefined);
    }
    const added = data.hand.filter(
      (card) => !before.hand.some((old) => old.id === card.id),
    );
    const ids = added.map((card) => card.id);
    if (before.top.id !== data.top.id) ids.push(data.top.id);
    setArrived(ids);
    if (added.length)
      hand.current
        ?.querySelector<HTMLElement>(`[data-card="${added[0].id}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [data]);
  function select(card: Card) {
    choose(chosen === card.id ? 0 : card.id);
    setHue(undefined);
  }
  function send(type: string, extra: Record<string, unknown> = {}) {
    if (!ready) return;
    void act({ type, move: data.move, ...extra });
  }
  function play() {
    if (!mine || !normal || !selected?.playable || (wild && !hue)) return;
    send("play", {
      card: selected.id,
      color: wild ? hue : undefined,
      call: two && called,
    });
  }
  const phase = data.phase;
  const roundEnd = phase === "round" || phase === "finished";
  const instruction = !human
    ? room.spectating
      ? "观战中"
      : "托管中"
    : room.you !== data.turn
      ? `等${player(data.turn)}`
      : phase === "draw4"
        ? "接受加四，或质疑"
        : phase === "color"
          ? "为起手万能选色"
          : data.drawn
            ? "只可出刚摸的牌"
            : !selected
              ? "选一张牌，或摸一张"
              : !selected.playable
                ? "这张牌接不上"
                : wild && !hue
                  ? "选择颜色"
                  : "确认出牌";
  return (
    <section
      className="uno"
      data-move={data.move}
      data-round={data.round}
      data-phase={phase}
      data-ready={Boolean(mine)}
      data-uno={data.uno}
      aria-label="UNO 牌桌"
    >
      <div className="uno-frame">
        <div className="uno-players">
          {room.seats.map((seat, i) => (
            <span
              key={seat.id}
              data-current={data.turn === i && !roundEnd}
              data-fullscreen-protected=""
            >
              <span>{player(i)}</span>
              <b>{data.counts[i]} 张</b>
              <small>{data.scores[i]} 分</small>
            </span>
          ))}
        </div>
        <div className="uno-news" aria-live="polite">
          <span className="uno-round-number">第 {data.round} 轮</span>
          {data.last && (
            <span>
              <b>{player(data.last.seat)}</b>　{data.last.text}
            </span>
          )}
        </div>
        <div className="uno-center">
          <div className="uno-piles">
            <button
              type="button"
              className="uno-stock"
              aria-label="摸一张牌"
              disabled={!mine || !data.canDraw}
              onClick={() => send("draw")}
            >
              <span className="uno-back">
                <b>UNO</b>
              </span>
              <small>{data.remaining} 张</small>
            </button>
            <span
              className="uno-direction"
              aria-label={
                Math.trunc(data.direction) === 1 ? "顺时针" : "逆时针"
              }
            >
              <Direction />
            </span>
            <button
              type="button"
              data-discard-pile=""
              className="uno-discard"
              aria-label={`出牌 · 当前 ${title(data.top)}`}
              disabled={
                !mine || !normal || !selected?.playable || Boolean(wild && !hue)
              }
              onClick={play}
            >
              <span
                key={data.top.id}
                data-arrived={arrived.includes(data.top.id)}
              >
                <Face card={data.top} />
              </span>
            </button>
          </div>
          <div className="uno-state">
            {roundEnd ? (
              <strong>
                {player(data.roundResult?.winner ?? 0)}赢得本轮 · +
                {data.roundResult?.points} 分
              </strong>
            ) : (
              <span>{instruction}</span>
            )}
            {data.top.color && (
              <span className="uno-current-color" data-hue={data.top.color}>
                {data.top.color === "wild" ? "" : colors[data.top.color]}色
              </span>
            )}
            {selected &&
              Math.trunc(selected.rank) === 14 &&
              !selected.legal &&
              normal &&
              mine && <span className="uno-risk">手中有同色牌，可被质疑</span>}
          </div>
        </div>
        <div className="uno-actions" data-controller-group="actions">
          <div className="uno-secondary">
            {((wild && normal && room.you === data.turn) ||
              (phase === "color" && room.you === data.turn)) && (
              <div className="uno-colors">
                {(Object.keys(colors) as Hue[]).map((color) => (
                  <button
                    type="button"
                    data-hue={color}
                    key={color}
                    aria-label={`指定${colors[color]}色`}
                    aria-pressed={hue === color}
                    disabled={!mine}
                    onClick={() =>
                      phase === "color"
                        ? send("color", { color })
                        : setHue(color)
                    }
                  >
                    {colors[color]}
                  </button>
                ))}
              </div>
            )}

            {human && data.canCatch && (
              <button
                type="button"
                className="uno-catch"
                disabled={!ready}
                onClick={() => send("catch")}
              >
                抓漏喊
              </button>
            )}
            {human && data.canUno && (
              <button
                type="button"
                className="uno-self-call"
                disabled={!ready}
                onClick={() => send("uno")}
              >
                补喊 UNO
              </button>
            )}
            {data.proof && (
              <button
                type="button"
                className="uno-proof"
                onClick={() => setShowProof(true)}
              >
                查看质疑手牌
              </button>
            )}
          </div>
          <div className="uno-primary">
            {mine && phase === "draw4" ? (
              <>
                <button
                  type="button"
                  className="uno-accept"
                  onClick={() => send("accept")}
                >
                  接受 +4
                </button>
                <button
                  type="button"
                  className="uno-challenge"
                  onClick={() => send("challenge")}
                >
                  质疑
                </button>
              </>
            ) : roundEnd ? (
              mine && phase === "round" ? (
                <button
                  type="button"
                  className="uno-next"
                  onClick={() => send("next")}
                >
                  下一轮
                </button>
              ) : (
                <span>
                  {phase === "round"
                    ? `等${player(data.dealer)}发牌`
                    : "累计 500 分，比赛结束"}
                </span>
              )
            ) : (
              <>
                {human && normal && two && (
                  <button
                    type="button"
                    className="uno-call"
                    aria-pressed={called}
                    disabled={!mine}
                    onClick={() => setCalled(!called)}
                  >
                    UNO!
                  </button>
                )}
                {human && normal && (
                  <button
                    type="button"
                    className="uno-draw"
                    disabled={!mine || !(data.canDraw || data.drawn)}
                    onClick={() => send(data.drawn ? "pass" : "draw")}
                  >
                    {data.drawn ? "保留" : "摸一张"}
                  </button>
                )}
                {human && normal && (
                  <button
                    type="button"
                    className="uno-play"
                    disabled={
                      !mine || !selected?.playable || Boolean(wild && !hue)
                    }
                    onClick={play}
                  >
                    出牌
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div
          className="uno-hand"
          ref={hand}
          role="group"
          aria-label="你的手牌"
          data-controller-group="board"
        >
          <div
            className="uno-cards"
            style={{ "--cards": cards.length } as CSSProperties}
          >
            {cards.map((card) => (
              <button
                type="button"
                key={card.id}
                data-card={card.id}
                data-playable={card.playable}
                data-legal={card.legal}
                data-arrived={arrived.includes(card.id)}
                data-drawn={data.drawn === card.id}
                disabled={room.game?.finished || room.seats[room.you]?.autoPlay}
                aria-label={
                  title(card) + (data.drawn === card.id ? " · 新摸" : "")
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
      {showProof && data.proof && (
        <Modal title="万能加四质疑" onClose={() => setShowProof(false)}>
          <p>
            {player(data.proof.offender)}当时的手牌，
            {data.proof.illegal
              ? "存在同色牌，质疑成功"
              : "没有同色牌，质疑失败"}
            。
          </p>
          <div className="uno-evidence">
            {data.proof.cards.map((card) => (
              <span key={card.id} aria-label={title(card)}>
                <Face card={card} />
              </span>
            ))}
          </div>
        </Modal>
      )}
    </section>
  );
}
