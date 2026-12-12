import type { GameOptions } from "./types";
type Props = {
  value: GameOptions;
  disabled?: boolean;
  edition: (value: NonNullable<GameOptions["edition"]> | "classic") => void;
  pace: (pace: number) => void;
};
export function EditionFields({ value, disabled, edition, pace }: Props) {
  const modern = value.edition === "modern";
  return (
    <>
      <label>
        游戏版本
        <select
          aria-label="游戏版本"
          value={value.edition ?? "classic"}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value;
            if (
              next === "classic" ||
              next === "remastered" ||
              next === "modern"
            )
              edition(next);
          }}
        >
          <option value="classic">经典版</option>
          <option value="remastered">重置版</option>
          <option value="modern">增强AI版</option>
        </select>
      </label>
      {modern && (
        <label>
          电脑水平
          <select
            aria-label="电脑水平"
            value={value.pace ?? 8}
            disabled={disabled}
            onChange={(e) => pace(Number(e.target.value))}
          >
            <option value={16}>休闲</option>
            <option value={12}>进阶</option>
            <option value={8}>高手</option>
            <option value={4}>大师</option>
          </select>
        </label>
      )}
    </>
  );
}
