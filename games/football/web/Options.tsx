import type { OptionsProps } from "../../../web/src/game-api/module";
import {
  DIFFICULTY_NAMES,
  GAME_SPEED_NAMES,
  OVERTIME_NAMES,
  STADIUM_NAMES,
  type GameOptions,
} from "./types";

const GAME_SPEEDS: GameOptions["gameSpeed"][] = [50, 75, 100];

export function Options({ value, onChange, disabled }: OptionsProps<GameOptions>) {
  const currentSpeed = value.gameSpeed ?? 50;
  return (
    <div className="fb-options">
      <label>
        时长
        <select
          aria-label="比赛时长"
          value={value.matchSeconds}
          disabled={disabled}
          onChange={e =>
            onChange({
              ...value,
              format: "11v11",
              gameSpeed: currentSpeed,
              matchSeconds: Number(e.target.value) as GameOptions["matchSeconds"],
            })
          }
        >
          <option value={120}>2 分钟</option>
          <option value={180}>3 分钟</option>
          <option value={300}>5 分钟</option>
        </select>
      </label>
      <label>
        游戏速度
        <select
          aria-label="游戏速度"
          value={currentSpeed}
          disabled={disabled}
          onChange={e =>
            onChange({
              ...value,
              format: "11v11",
              gameSpeed: Number(e.target.value) as GameOptions["gameSpeed"],
            })
          }
        >
          {GAME_SPEEDS.map(speed => (
            <option key={speed} value={speed}>
              {GAME_SPEED_NAMES[speed]}
            </option>
          ))}
        </select>
      </label>
      <label>
        光照
        <select
          aria-label="球场光照"
          value={value.stadium}
          disabled={disabled}
          onChange={e =>
            onChange({
              ...value,
              format: "11v11",
              gameSpeed: currentSpeed,
              stadium: e.target.value as GameOptions["stadium"],
            })
          }
        >
          {(Object.keys(STADIUM_NAMES) as GameOptions["stadium"][]).map(key => (
            <option key={key} value={key}>
              {STADIUM_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
      <label>
        电脑难度
        <select
          aria-label="电脑难度"
          value={value.difficulty}
          disabled={disabled}
          onChange={e =>
            onChange({
              ...value,
              format: "11v11",
              gameSpeed: currentSpeed,
              difficulty: e.target.value as GameOptions["difficulty"],
            })
          }
        >
          {(Object.keys(DIFFICULTY_NAMES) as GameOptions["difficulty"][]).map(key => (
            <option key={key} value={key}>
              {DIFFICULTY_NAMES[key]}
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
          onChange={e =>
            onChange({
              ...value,
              format: "11v11",
              gameSpeed: currentSpeed,
              overtime: e.target.value as GameOptions["overtime"],
            })
          }
        >
          {(Object.keys(OVERTIME_NAMES) as GameOptions["overtime"][]).map(key => (
            <option key={key} value={key}>
              {OVERTIME_NAMES[key]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
