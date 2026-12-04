import { memo } from "react";
import type { View } from "./types";

export const Radar = memo(function Radar({ view, seat }: { view: View; seat: number }) {
  const mapX = (mm: number) => ((mm + 52500) / 105000) * 140 + 4;
  const mapY = (mm: number) => ((mm + 34000) / 68000) * 86 + 4;
  return (
    <div className="fb-radar" aria-hidden="true">
      <svg viewBox="0 0 148 94">
        <rect x="4" y="4" width="140" height="86" rx="2" fill="#255938" stroke="#dfe9d2" strokeWidth="1.2" opacity="0.55" />
        <line x1="74" y1="4" x2="74" y2="90" stroke="#dfe9d2" strokeWidth="1" opacity="0.58" />
        <circle cx="74" cy="47" r="11" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.58" />
        <rect x="4" y="24" width="20" height="46" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.55" />
        <rect x="124" y="24" width="20" height="46" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.55" />
        {view.players.filter(player => !player.sentOff).map(player => {
          const controlled = view.controlled[player.side] === player.id;
          const isMe = seat === player.side && controlled;
          const isPassTarget = view.ball.owner === -1 && view.ball.passTarget === player.id;
          return (
            <g key={player.id}>
              {isMe && (
                <circle
                  cx={mapX(player.x)}
                  cy={mapY(player.y)}
                  r="4.8"
                  fill="none"
                  stroke="#e8ff9c"
                  strokeWidth="1.2"
                />
              )}
              {isPassTarget && (
                <circle
                  cx={mapX(player.x)}
                  cy={mapY(player.y)}
                  r="4.2"
                  fill="none"
                  stroke="#66f4ff"
                  strokeWidth="1.1"
                />
              )}
              <circle
                cx={mapX(player.x)}
                cy={mapY(player.y)}
                r={controlled ? 2.8 : 2.1}
                fill={
                  player.role === "keeper"
                    ? player.side === 0
                      ? "#f0c94f"
                      : "#3cc99d"
                    : player.side === 0
                      ? "#53b9e4"
                      : "#e76e62"
                }
                stroke="#0f231e"
                strokeWidth="0.8"
              />
            </g>
          );
        })}
        {view.referee && (
          <circle
            cx={mapX(view.referee.x)}
            cy={mapY(view.referee.y)}
            r="2.1"
            fill="#ffe24a"
            stroke="#141818"
            strokeWidth="0.9"
          />
        )}
        <circle
          cx={mapX(view.ball.x)}
          cy={mapY(view.ball.y)}
          r="2.5"
          fill="#fff9e8"
          stroke="#102922"
          strokeWidth="1"
        />
      </svg>
    </div>
  );
});
