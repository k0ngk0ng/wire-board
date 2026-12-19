import { yuyuAudioResources } from "./audio-resources";
import { preparationAndVoiceFiles } from "./yomi-audio";
import { localAudioFixture } from "./release-assets";
import { defineGame } from "../../../web/src/game-api/module";
import catalog from "./catalog";
import { Board } from "./Board";
import { Cover } from "./Cover";
import { OptionsForm } from "./Options";
import { Preparation } from "./Preparation";
import { Rules } from "./Rules";
import { characters, defaults, randomArena, resizeOptions, teamGroups } from "./labels";
import type { NetworkView, GameOptions } from "./types";
export default defineGame<NetworkView, GameOptions>({
  ...catalog,
  asyncBoard: true,
  assetLoading: "board",
  preparationOwnsOptions: true,
  resizeOptions,
  viewportFit: true,
  playerLayout: {
    density: "compact",
    groups: (room, data) =>
      teamGroups(data?.options ?? (room.options as GameOptions | undefined)),
  },
  defaultOptions: { edition: "remastered", arena: randomArena, teamBattle: false, characters: defaults(2) },
  resources: preparationAndVoiceFiles,
  residentResources: (room, _media, assets) => yuyuAudioResources(room, localAudioFixture() ? assets : undefined),
  Board,
  Cover,
  Options: OptionsForm,
  WaitingSeats: Preparation,
  Rules,
  PlayerSummary: ({ data, seat }) => {
    const player = data.players.find((value) => value.seat === seat);
    return player ? (
      <div className="yuyu-player-summary">
        <span>{characters[player.characterID] ?? "角色"}</span>
        <span className="yuyu-player-values">
          <strong data-yuyu-resource="health">
            体力 {Math.max(0, player.health)}
          </strong>
          <strong data-yuyu-resource="energy">
            灵力 {Math.max(0, player.energy)}
          </strong>
        </span>
      </div>
    ) : null;
  },
});
