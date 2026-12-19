import type { GameRoom } from "../../../web/src/game-api/module";
import type { GameOptions } from "./types";
import { yomiID } from "./labels";

const recordings = [
  "name",
  "victory",
  "strike",
  "hurt",
  "defeat",
  "listen",
  "counter",
  "ring",
  "seal",
  "detonate",
  "eclipse",
  "fall",
  "wall",
  "absorb",
  "sweep",
  "light",
].map((name) => "/yuyuhakusho/yomi/" + name + ".flac");

export function yomiClip(code: number) {
  return recordings[code - 0x100];
}

export function preparationAndVoiceFiles(
  room: Pick<GameRoom, "options" | "game">,
) {
  const files = ["portraits", "previews", "yomi"].map(
    (name) => "/yuyuhakusho/remaster/" + name + ".webp",
  );
  const state = room.game?.data as { options?: GameOptions } | undefined;
  const options = state?.options ?? (room.options as GameOptions | undefined);
  if (options?.edition === "remastered" && options.characters.includes(yomiID))
    files.push(...recordings);
  return files;
}
