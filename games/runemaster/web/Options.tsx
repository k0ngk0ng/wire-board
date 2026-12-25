import { useEffect, useRef, useState } from "react";
import type { OptionsProps } from "../../../web/src/game-api/module";

export type RuneMasterOptions = {
  difficulty: "easy" | "normal" | "hard";
  target: number;
};

export const DEFAULT_OPTIONS: RuneMasterOptions = { difficulty: "normal", target: 5000 };

export function OptionsForm({ value, onChange, disabled }: OptionsProps<RuneMasterOptions>) {
  const difficulty = value?.difficulty ?? DEFAULT_OPTIONS.difficulty;
  const target = value?.target ?? DEFAULT_OPTIONS.target;
  const [draft, setDraft] = useState(String(target));
  const input = useRef<HTMLInputElement>(null);
  const submitted = useRef("");
  useEffect(() => {
    setDraft(String(target));
    submitted.current = "";
  }, [target]);
  const submit = (nextDifficulty = difficulty) => {
    if (disabled) return;
    const parsed = Number(draft);
    if (!/^\d+$/.test(draft) || !Number.isSafeInteger(parsed) || parsed < 100 || parsed > 1000000) {
      input.current?.reportValidity();
      return;
    }
    const identity = `${nextDifficulty}:${parsed}`;
    if (identity === `${difficulty}:${target}` || identity === submitted.current) return;
    submitted.current = identity;
    onChange({ difficulty: nextDifficulty, target: parsed });
  };
  return <div className="form-grid">
    <label>
      难度
      <select aria-label="难度" value={difficulty} disabled={disabled} onChange={event => submit(event.target.value as RuneMasterOptions["difficulty"])} onBlur={() => submit()}>
        <option value="easy">Easy</option>
        <option value="normal">Normal</option>
        <option value="hard">Hard</option>
      </select>
    </label>
    <label>
      目标分数
      <input ref={input} aria-label="目标分数" type="number" inputMode="numeric" min={100} max={1000000} step={1} required value={draft} disabled={disabled} onChange={event => { submitted.current = ""; setDraft(event.target.value); }} onFocus={() => { submitted.current = ""; }} onBlur={event => { if (event.relatedTarget !== event.currentTarget.closest(".form-grid")?.querySelector("select")) submit(); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submit(); } }} />
    </label>
  </div>;
}
