import type { GameOptions } from "./types";
type Props = {
  value: GameOptions;
  disabled?: boolean;
  edition: (value: NonNullable<GameOptions["edition"]> | "classic") => void;
};
export function EditionFields({ value, disabled, edition }: Props) {
  return (
    <label>
      游戏版本
      <select
        aria-label="游戏版本"
        value={value.edition ?? "classic"}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          if (next === "classic" || next === "remastered") edition(next);
        }}
      >
        <option value="classic">经典版</option>
        <option value="remastered">重制版</option>
      </select>
    </label>
  );
}
