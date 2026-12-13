import type { OptionsProps } from '../../../web/src/game-api/module';
import { DEFAULT_MAP_ID, MAP_IDS, MAP_OPTIONS } from './maps';

export type RoomOptions = { factions: number[]; teams: number[]; map?: string };

export function resizeOptions(options: RoomOptions, capacity: number): RoomOptions {
  const map = options.map && MAP_IDS.has(options.map) ? options.map : DEFAULT_MAP_ID;
  return {
    map,
    factions: Array.from({ length: capacity }, (entry, seat) => options.factions?.[seat] ?? seat % 2),
    teams: Array.from({ length: capacity }, (entry, seat) => options.teams?.[seat] ?? seat),
  };
}

export function Options({ value, onChange, capacity, disabled, renderSeat }: OptionsProps<RoomOptions>) {
  const options = resizeOptions(value, capacity);
  return (
    <div className="ra-room-options" role="group" aria-label="地图、阵营与队伍">
      <div className="ra-map-option">
        <label htmlFor="ra-map-select">地图</label>
        <select
          id="ra-map-select"
          disabled={disabled}
          aria-label="地图"
          value={options.map}
          onChange={(event) => onChange({ ...options, map: event.target.value })}
        >
          {MAP_OPTIONS.map((item) => (
            <option key={item.id} value={item.id}>{`${item.name}（${item.theater} · ${item.size}）`}</option>
          ))}
        </select>
      </div>
      {!renderSeat && (
        <div className="ra-options-header" aria-hidden="true">
          <span>席位</span>
          <span>阵营</span>
          <span>队伍</span>
        </div>
      )}
      {Array.from({ length: capacity }, (entry, seat) => {
        const choices = (
          <div
            key={seat}
            className="ra-seat-options"
            data-redalert-seat-options
            role="group"
            aria-label={`席位 ${seat + 1}`}
          >
            {!renderSeat && <span>{seat + 1}</span>}
            <select
              disabled={disabled}
              aria-label={`席位 ${seat + 1} 阵营`}
              value={options.factions[seat]}
              onChange={(event) =>
                onChange({
                  ...options,
                  factions: options.factions.map((value, at) =>
                    at === seat ? Number(event.target.value) : value,
                  ),
                })
              }
            >
              <option value={0}>盟军</option>
              <option value={1}>苏军</option>
            </select>
            <select
              disabled={disabled}
              aria-label={`席位 ${seat + 1} 队伍`}
              value={options.teams[seat]}
              onChange={(event) =>
                onChange({
                  ...options,
                  teams: options.teams.map((value, at) => (at === seat ? Number(event.target.value) : value)),
                })
              }
            >
              {Array.from({ length: 8 }, (entry, team) => (
                <option key={team} value={team}>
                  {team + 1} 队
                </option>
              ))}
            </select>
          </div>
        );
        return renderSeat ? renderSeat(seat, choices) : choices;
      })}
    </div>
  );
}
