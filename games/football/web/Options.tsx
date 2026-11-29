import type { OptionsProps } from "../../../web/src/game-api/module";
import {
  DIFFICULTY_NAMES,
  FORMAT_NAMES,
  OVERTIME_NAMES,
  STADIUM_NAMES,
  type GameOptions,
} from "./types";

export function Options({ value, onChange, disabled }: OptionsProps<GameOptions>) {
  return (
    <div className="fb-options">
      <label>
        赛制
        <select
          aria-label="足球赛制"
          value={value.format}
          disabled={disabled}
          onChange={e => onChange({ ...value, format: e.target.value as GameOptions["format"] })}
        >
          {(Object.keys(FORMAT_NAMES) as GameOptions["format"][]).map(key => (
            <option key={key} value={key}>
              {FORMAT_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
      <label>
        时长
        <select
          aria-label="比赛时长"
          value={value.matchSeconds}
          disabled={disabled}
          onChange={e => onChange({ ...value, matchSeconds: Number(e.target.value) as GameOptions["matchSeconds"] })}
        >
          <option value={120}>2 分钟</option>
          <option value={180}>3 分钟</option>
          <option value={300}>5 分钟</option>
        </select>
      </label>
      <label>
        光照
        <select
          aria-label="球场光照"
          value={value.stadium}
          disabled={disabled}
          onChange={e => onChange({ ...value, stadium: e.target.value as GameOptions["stadium"] })}
        >
          {(Object.keys(STADIUM_NAMES) as GameOptions["stadium"][]).map(key => (
            <option key={key} value={key}>
              {STADIUM_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
      <label>
        平局规则
        <select
          aria-label="平局规则"
          value={value.overtime}
          disabled={disabled}
          onChange={e => onChange({ ...value, overtime: e.target.value as GameOptions["overtime"] })}
        >
          {(Object.keys(OVERTIME_NAMES) as GameOptions["overtime"][]).map(key => (
            <option key={key} value={key}>
              {OVERTIME_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
      <label>
        电脑难度
        <select
          aria-label="足球电脑难度"
          value={value.difficulty}
          disabled={disabled}
          onChange={e => onChange({ ...value, difficulty: e.target.value as GameOptions["difficulty"] })}
        >
          {(Object.keys(DIFFICULTY_NAMES) as GameOptions["difficulty"][]).map(key => (
            <option key={key} value={key}>
              {DIFFICULTY_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
