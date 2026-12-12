import type { GameOptions } from "./types";
type Props = {
  value: GameOptions;
  disabled?: boolean;
  edition: (modern: boolean) => void;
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
          value={modern ? "modern" : "classic"}
          disabled={disabled}
          onChange={(e) => edition(e.target.value === "modern")}
        >
          <option value="classic">传统版</option>
          <option value="modern">现代版</option>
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
