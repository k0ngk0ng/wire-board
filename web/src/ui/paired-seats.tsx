import type { SeatRenderer } from "../game-api/module";

type Props = {
  seats: SeatRenderer;
  names?: readonly string[];
  sides?: [string, string];
  teams: number[];
  capacity: number;
  disabled: boolean;
  change: (teams: number[]) => void;
};

export function PairedSeats({
  seats,
  names,
  sides,
  teams,
  capacity,
  disabled,
  change,
}: Props) {
  const teamNames = sides ?? ["A 队", "B 队"];
  const pairs =
    capacity === 2
      ? [
          [0, 1],
          [1, 0],
        ]
      : [
          [0, 1, 0, 1],
          [0, 0, 1, 1],
          [0, 1, 1, 0],
        ];
  const current = teams.length === capacity ? teams : pairs[0];
  const name = (index: number) => names?.[index] ?? `空席 ${index + 1}`;
  return (
    <div className="seats-grid paired-roster">
      {Array.from({ length: capacity }, (item, index) => {
        if (capacity === 2 && !sides) return seats(index);
        const choices =
          capacity === 4 && current[0] === 1
            ? pairs.map((pair) => pair.map((t) => 1 - t))
            : pairs;
        const label = sides ? "首回合阵营" : "双打分队";
        return seats(
          index,
          <div className="seat-pair">
            <select
              aria-label={name(index) + "的" + label}
              disabled={disabled}
              value={current.join(",")}
              onChange={(event) =>
                change(event.target.value.split(",").map(Number))
              }
            >
              {choices.map((pair) => {
                const mate = pair.findIndex(
                  (team, i) => team === pair[index] && i !== index,
                );
                return (
                  <option key={pair.join(",")} value={pair.join(",")}>
                    {teamNames[pair[index]]}
                    {mate >= 0 ? " · " + name(mate) : ""}
                  </option>
                );
              })}
            </select>
          </div>,
        );
      })}
    </div>
  );
}
