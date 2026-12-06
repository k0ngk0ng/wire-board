import type { OptionsProps } from '../../../web/src/game-api/module';

export type RoomOptions = { factions: number[]; teams: number[] };

export function resizeOptions(options: RoomOptions, capacity: number): RoomOptions {
  return { factions: Array.from({ length: capacity }, (entry, seat) => options.factions?.[seat] ?? seat % 2), teams: Array.from({ length: capacity }, (entry, seat) => options.teams?.[seat] ?? seat) };
}

export function Options({ value, onChange, capacity, disabled }: OptionsProps<RoomOptions>) {
  const options = resizeOptions(value, capacity);
  return <div className="ra-room-options" role="group" aria-label="阵营与队伍"><div className="ra-options-header" aria-hidden="true"><span>席位</span><span>阵营</span><span>队伍</span></div>{Array.from({ length: capacity }, (entry, seat) => <div key={seat} className="ra-seat-options" data-redalert-seat-options role="group" aria-label={`席位 ${seat + 1}`}><span>{seat + 1}</span><select disabled={disabled} aria-label={`席位 ${seat + 1} 阵营`} value={options.factions[seat]} onChange={event => onChange({ ...options, factions: options.factions.map((value, at) => at === seat ? Number(event.target.value) : value) })}><option value={0}>盟军</option><option value={1}>苏军</option></select><select disabled={disabled} aria-label={`席位 ${seat + 1} 队伍`} value={options.teams[seat]} onChange={event => onChange({ ...options, teams: options.teams.map((value, at) => at === seat ? Number(event.target.value) : value) })}>{Array.from({ length: 8 }, (entry, team) => <option key={team} value={team}>{team + 1} 队</option>)}</select></div>)}</div>;
}
