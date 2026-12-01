import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { BTN_LOFT, BTN_PASS, BTN_SHOOT, BTN_SPRINT, BTN_SWITCH, BTN_THROUGH } from "./input";

type TouchControlsProps = {
  disabled: boolean;
  defending: boolean;
  keeperHolding: boolean;
  onMove: (x: number, y: number) => void;
  onButtons: (mask: number, cancel: boolean) => void;
};

const ACTIONS = [
  { id: "switch", offense: "切人", defense: "切人", keeper: "切人", bit: BTN_SWITCH, tone: "utility" },
  { id: "through", offense: "直塞", defense: "出击", keeper: "抛球", bit: BTN_THROUGH, tone: "through" },
  { id: "sprint", offense: "冲刺", defense: "冲刺", keeper: "加速", bit: BTN_SPRINT, tone: "accent" },
  { id: "shoot", offense: "射门", defense: "协防", keeper: "开球", bit: BTN_SHOOT, tone: "shoot" },
  { id: "pass", offense: "短传", defense: "紧逼", keeper: "手抛", bit: BTN_PASS, tone: "primary" },
  { id: "loft", offense: "长传", defense: "铲球", keeper: "大脚", bit: BTN_LOFT, tone: "loft" },
] as const;

export const TouchControls = memo(function TouchControls({
  disabled,
  defending,
  keeperHolding,
  onMove,
  onButtons,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement>(null);
  const padPointer = useRef<number | null>(null);
  const lastMove = useRef({ x: 0, y: 0 });
  const heldButtons = useRef(new Map<number, number>());
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [activeMask, setActiveMask] = useState(0);

  const emitMove = (x: number, y: number) => {
    if (lastMove.current.x === x && lastMove.current.y === y) return;
    lastMove.current = { x, y };
    onMove(x, y);
  };

  const emitButtons = (cancel: boolean) => {
    let mask = 0;
    for (const bit of heldButtons.current.values()) mask |= bit;
    setActiveMask(mask);
    onButtons(mask, cancel);
  };

  const updateStick = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = Math.max(24, rect.width * 0.42);
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const dead = radius * 0.22;
    if (dist <= dead) {
      setKnob({ x: 0, y: 0 });
      emitMove(0, 0);
      return;
    }
    const clamped = Math.min(dist, radius);
    const nx = (dx / dist) * (clamped / radius);
    const ny = (dy / dist) * (clamped / radius);
    const travel = radius * 0.62;
    setKnob({ x: nx * travel, y: ny * travel });
    const qx = Math.max(-1000, Math.min(1000, Math.round((nx * 1000) / 50) * 50));
    const qy = Math.max(-1000, Math.min(1000, Math.round((ny * 1000) / 50) * 50));
    emitMove(qx, qy);
  };

  const onPadDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    padPointer.current = event.pointerId;
    updateStick(event.clientX, event.clientY);
  };

  const onPadMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (padPointer.current !== event.pointerId) return;
    event.preventDefault();
    updateStick(event.clientX, event.clientY);
  };

  const onPadUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (padPointer.current !== event.pointerId) return;
    padPointer.current = null;
    setKnob({ x: 0, y: 0 });
    emitMove(0, 0);
  };

  const onActionDown = (bit: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    heldButtons.current.set(event.pointerId, bit);
    emitButtons(false);
  };

  const onActionEnd = (cancel: boolean) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!heldButtons.current.has(event.pointerId)) return;
    heldButtons.current.delete(event.pointerId);
    emitButtons(cancel);
  };

  return (
    <div
      className="fb-touch"
      aria-label="足球触屏控制"
      onContextMenu={event => event.preventDefault()}
    >
      <div
        ref={padRef}
        className="fb-stick"
        role="group"
        aria-label="方向摇杆"
        data-football-stick="move"
        onPointerDown={onPadDown}
        onPointerMove={onPadMove}
        onPointerUp={onPadUp}
        onPointerCancel={onPadUp}
        onLostPointerCapture={onPadUp}
      >
        <div className="fb-stick-ring" />
        <div
          className="fb-stick-knob"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>
      <div className="fb-touch-actions">
        {ACTIONS.map(action => (
          <button
            key={action.id}
            type="button"
            disabled={disabled}
            data-touch={action.id}
            className={`fb-touch-btn fb-touch-${action.tone}${(activeMask & action.bit) !== 0 ? " active" : ""}`}
            onPointerDown={onActionDown(action.bit)}
            onPointerUp={onActionEnd(false)}
            onPointerCancel={onActionEnd(true)}
            onLostPointerCapture={onActionEnd(true)}
          >
            {keeperHolding ? action.keeper : defending ? action.defense : action.offense}
          </button>
        ))}
      </div>
    </div>
  );
});
