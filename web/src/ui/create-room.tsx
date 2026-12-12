import { useEffect, useRef, type ReactNode } from "react";
import { Grip } from "lucide-react";
import { gameModule } from "../game-api/registry";
import { gameDefaultPlayers } from "../game-api/default-players";
import { GameChoices } from "./game-choices";
import { Modal } from "./board-host";

export type RoomDraft = { name: string; password: string };
export type GameSetupFormProps = {
  kind: string;
  busy: boolean;
  draft: RoomDraft;
  onDraftChange: (patch: Partial<RoomDraft>) => void;
  onSubmit: (body: unknown) => void;
};

export function CreateRoom({
  availableGames,
  busy,
  onClose,
  onSubmit,
  renderCover,
  initialCategory = "all",
}: {
  availableGames: string[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (body: unknown) => void;
  renderCover: (kind: string) => ReactNode;
  initialCategory?: string;
}) {
  const choices = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const resize = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const setSize = (element: HTMLElement, width: number, height: number) => {
    element.style.width = `${Math.min(window.innerWidth - 32, Math.max(480, Math.round(width)))}px`;
    element.style.height = `${Math.min(window.innerHeight - 32, Math.max(360, Math.round(height)))}px`;
  };
  useEffect(() => {
    if (!busy) pending.current = false;
  }, [busy]);
  useEffect(() => {
    const mobile = window.matchMedia(
      "(max-width: 600px), (pointer: coarse)",
    ).matches;
    const target = mobile
      ? choices.current
      : choices.current?.querySelector<HTMLInputElement>(
          'input[type="search"]',
        );
    target?.focus({ preventScroll: true });
  }, []);
  return (
    <Modal
      title="选择游戏"
      onClose={onClose}
      className="create-room-modal create-room-choosing"
    >
      <div
        ref={choices}
        tabIndex={-1}
        role="group"
        aria-label="选择游戏"
        data-create-step="choose"
      >
        <GameChoices
          initialCategory={initialCategory}
          games={availableGames}
          value=""
          disabled={busy}
          renderCover={renderCover}
          onChange={(kind, variant) => {
            const game = gameModule(kind);
            if (
              busy ||
              pending.current ||
              !game ||
              !availableGames.includes(kind)
            )
              return;
            const selected = game.creationVariants?.find(
              (item) => item.id === variant,
            );
            if (variant && !selected) return;
            pending.current = true;
            const capacity = gameDefaultPlayers(game);
            onSubmit({
              kind,
              capacity,
              ...(game.legacy
                ? {
                    railMap: kind === "rail" ? "usa" : undefined,
                    catanOptions:
                      kind === "catan"
                        ? {
                            fiveSix:
                              Number.isSafeInteger(capacity) && capacity > 4,
                          }
                        : undefined,
                  }
                : { options: selected?.options ?? {} }),
            });
          }}
        />
      </div>
      <button
        type="button"
        className="create-room-resize"
        aria-label="调整选择游戏窗口大小"
        title="拖动调整窗口大小，方向键微调"
        onPointerDown={(event) => {
          const modal = event.currentTarget.closest<HTMLElement>(".modal");
          if (!modal) return;
          const bounds = modal.getBoundingClientRect();
          resize.current = {
            x: event.clientX,
            y: event.clientY,
            width: bounds.width,
            height: bounds.height,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          const start = resize.current;
          const modal = event.currentTarget.closest<HTMLElement>(".modal");
          if (start && modal)
            setSize(
              modal,
              start.width + (event.clientX - start.x) * 2,
              start.height + (event.clientY - start.y) * 2,
            );
        }}
        onPointerUp={() => {
          resize.current = null;
        }}
        onPointerCancel={() => {
          resize.current = null;
        }}
        onLostPointerCapture={() => {
          resize.current = null;
        }}
        onKeyDown={(event) => {
          if (
            !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
              event.key,
            )
          )
            return;
          const modal = event.currentTarget.closest<HTMLElement>(".modal");
          if (!modal) return;
          event.preventDefault();
          const bounds = modal.getBoundingClientRect();
          setSize(
            modal,
            bounds.width +
              (event.key === "ArrowRight"
                ? 40
                : event.key === "ArrowLeft"
                  ? -40
                  : 0),
            bounds.height +
              (event.key === "ArrowDown"
                ? 40
                : event.key === "ArrowUp"
                  ? -40
                  : 0),
          );
        }}
      >
        <Grip size={18} />
      </button>
    </Modal>
  );
}
