import { SelectionImage } from "./SelectionImage";
import { CampaignWaitingPreparation } from "./CampaignPreparation";
import type { PreparationProps } from "../../../web/src/game-api/module";
import type { BasketballOptions } from "./module";
import labels from "../selection/labels.json";
import "./preparation.css";

// Original single-match menu: eight courts and eight distinct team choices.
// Each team has four characters; server preparation owns legal selection.
const courts = [
  { value: "court-0", id: 0, name: labels.courts[0] },
  { value: "new-york", id: 1, name: labels.courts[1] },
  { value: "court-2", id: 2, name: labels.courts[2] },
  { value: "court-3", id: 3, name: labels.courts[3] },
  { value: "court-4", id: 4, name: labels.courts[4] },
  { value: "court-5", id: 5, name: labels.courts[5] },
  { value: "court-6", id: 6, name: labels.courts[6] },
  { value: "court-7", id: 7, name: labels.courts[7] },
] as const;

export function Preparation({
  room,
  options,
  host,
  busy,
  assets,
  renderSeat,
  prepare,
}: PreparationProps<BasketballOptions>) {
  if (options.campaign)
    return (
      <CampaignWaitingPreparation
        room={room}
        renderSeat={renderSeat}
        options={options}
        host={host}
        busy={busy}
        assets={assets}
        prepare={prepare}
      />
    );
  const seatActors =
    options.mode === "solo" ? [0] : options.mode === "versus" ? [0, 2] : [0, 1];
  const characters = options.characters ?? [0, 1, 0, 1];
  const teams = options.teams ?? [0, 1];
  const participating = room.you >= 0 && !room.spectating;
  return (
    <section className="basketball-preparation" aria-label="比赛准备">
      <div className="basketball-selection-heading">
        <h3>选择场地</h3>
        <span>{host && participating ? "由房主选择" : "等待房主选择"}</span>
      </div>
      <div className="basketball-court-choices">
        {courts.map((court) => (
          <button
            type="button"
            key={court.value}
            data-court={court.value}
            aria-pressed={options.court === court.value}
            disabled={busy || !host || !participating}
            onClick={() => {
              if (options.court !== court.value)
                prepare({ type: "court", court: court.value });
            }}
          >
            <SelectionImage
              assets={assets}
              file={`courts/court-${court.id}.png`}
              alt={`${court.name}场地预览`}
            />
            <span>
              {court.name}
              <span className="basketball-selection-state">
                {options.court === court.value ? "已选" : ""}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="basketball-selection-heading">
        <h3>选择球员</h3>
        <span>选择自己的球员，房主可调整整队阵容</span>
      </div>
      <div className="basketball-roster">
        {[0, 1].map((side) => (
          <section
            className="basketball-team"
            key={side}
            aria-label={`${side === 0 ? "A" : "B"} 队阵容`}
          >
            <h4>
              {side === 0 ? "A" : "B"} 队 · {labels.teams[teams[side]].name}
            </h4>
            <label className="basketball-team-selection">
              <span>{side === 0 ? "A" : "B"} 队球队</span>
              <select
                data-team-side={side}
                aria-label={`${side === 0 ? "A" : "B"} 队球队`}
                value={teams[side]}
                disabled={busy || !host || !participating}
                onChange={(event) => {
                  const team = Number(event.target.value);
                  if (team !== teams[side] && team !== teams[side ^ 1])
                    prepare({ type: "team", side, team });
                }}
              >
                {labels.teams.map((team, index) => (
                  <option
                    key={index}
                    value={index}
                    disabled={index === teams[side ^ 1]}
                  >
                    {team.name}
                    {index === teams[side ^ 1] ? "（对方已选）" : ""}
                  </option>
                ))}
              </select>
            </label>
            {[0, 1].map((position) => {
              const actor = side * 2 + position;
              const seatIndex = seatActors.indexOf(actor);
              const seat = seatIndex >= 0 ? room.seats[seatIndex] : undefined;
              const human = !!seat?.id && !seat.bot && !seat.left;
              const owner = human
                ? seat.name
                : !seat && seatIndex >= 0
                  ? "等待玩家"
                  : "电脑";
              const own = human && seatIndex === room.you;
              const editable = participating && (own || host);
              const team = teams[side];
              const current = characters[actor];
              const teammate = actor ^ 1;
              const teammateSeat = room.seats[seatActors.indexOf(teammate)];
              const teammateHuman =
                !!teammateSeat?.id && !teammateSeat.bot && !teammateSeat.left;
              const combined = seatIndex>=0 && seatIndex<room.capacity && renderSeat
              const card = (
                <div
                  className="basketball-roster-player"
                  data-actor={actor}
                  key={actor}
                >
                  <div className="basketball-player-owner">
                    {!combined && <strong>
                      {owner}
                      {own ? "（你）" : ""}
                    </strong>}
                    <span>{position === 0 ? "一号位" : "二号位"}</span>
                  </div>
                  <div className="basketball-player-selection">
                    <SelectionImage
                      className="basketball-selected-body"
                      assets={assets}
                      file={`players/team-${team}-character-${current}-body.png`}
                      alt={`${owner}当前球员：${labels.teams[team].characters[current]}`}
                    />
                    <div
                      className="basketball-character-choices"
                      role="group"
                      aria-label={`${side === 0 ? "A" : "B"} 队${position + 1}号位球员`}
                    >
                      {[0, 1, 2, 3].map((character) => (
                        <button
                          type="button"
                          key={character}
                          data-character={character}
                          aria-label={labels.teams[team].characters[character]}
                          aria-pressed={current === character}
                          disabled={
                            busy ||
                            !editable ||
                            (!host &&
                              teammateHuman &&
                              characters[teammate] === character)
                          }
                          title={
                            !host &&
                            teammateHuman &&
                            characters[teammate] === character
                              ? "已由队友选择"
                              : undefined
                          }
                          onClick={() => {
                            if (current !== character)
                              prepare({ type: "character", actor, character });
                          }}
                        >
                          <SelectionImage
                            assets={assets}
                            file={`players/team-${team}-character-${character}-portrait.png`}
                            alt=""
                          />
                          <span>
                            {labels.teams[team].characters[character]}
                          </span>
                          <span className="basketball-selection-state">
                            {current === character ? "已选" : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
              return combined ? combined(seatIndex,card) : card;
            })}
          </section>
        ))}
      </div>
    </section>
  );
}
