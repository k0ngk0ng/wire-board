import type { View } from "./types";

export function Radar({ view, seat }: { view: View; seat: number }) {
  const mapX = (mm: number) => ((mm + 52500) / 105000) * 140 + 4;
  const mapY = (mm: number) => ((mm + 34000) / 68000) * 86 + 4;
  return (
    <div className="fb-radar" aria-hidden="true">
      <svg viewBox="0 0 148 94" width="148" height="94">
        <rect x="4" y="4" width="140" height="86" rx="2" fill="#2d6741" stroke="#dfe9d2" strokeWidth="1.2" opacity="0.92" />
        <line x1="74" y1="4" x2="74" y2="90" stroke="#dfe9d2" strokeWidth="1" opacity="0.7" />
        <circle cx="74" cy="47" r="11" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.7" />
        <rect x="4" y="24" width="20" height="46" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.65" />
        <rect x="124" y="24" width="20" height="46" fill="none" stroke="#dfe9d2" strokeWidth="1" opacity="0.65" />
        {view.players.map(player => {
          const controlled = view.controlled[player.side] === player.id;
          const isMe = seat === player.side && controlled;
          return (
            <g key={player.id}>
              {isMe && (
                <circle
                  cx={mapX(player.x)}
                  cy={mapY(player.y)}
                  r="5.2"
                  fill="none"
                  stroke="#e8ff9c"
                  strokeWidth="1.3"
                />
              )}
              <circle
                cx={mapX(player.x)}
                cy={mapY(player.y)}
                r={controlled ? 3.3 : 2.6}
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
                strokeWidth="0.9"
              />
            </g>
          );
        })}
        <circle
          cx={mapX(view.ball.x)}
          cy={mapY(view.ball.y)}
          r="2.6"
          fill="#fff9e8"
          stroke="#102922"
          strokeWidth="1"
        />
      </svg>
    </div>
  );
}
