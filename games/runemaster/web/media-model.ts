export type MediaEntry = {
  id: string;
  path: string;
  key: string;
  bytes: number;
  sha256: string;
  mime: string;
  width?: number;
  height?: number;
  durationMs?: number;
};

export type MediaManifest = {
  version: number;
  complete: boolean;
  source: { appId: string; title: string; publisher: string; url: string };
  entries: MediaEntry[];
};

export const REQUIRED_IMAGES = [
  "in_game_ui_bg", "in_game_ui_score", "in_game_ui_hint", "in_game_ui_menu",
  "kenaz", "laguz", "nautiz", "eiwaz", "daguz", "select", "spirit_09", "result_stage_clear", "result_game_over",
  "life", "no_spirit", "number_spirit-hd", "runeMatch_str-hd", "number_y-hd",
] as const;

export const REQUIRED_SOUNDS = [
  "Music_02", "wavRuneSelect", "wavRuneChange", "wavRuneDrop", "wavMatched", "wavSpiritAdd", "wavHint", "wavLevelClear", "wavLevelFailed",
  "wavCross_01", "wavCross_02", "wavCross_03", "wavCross_04", "wavCross_05", "wavCross_06",
  "wavCombo_01", "wavCombo_02", "wavCombo_03", "wavCombo_04", "wavCombo_05", "wavCombo_06", "wavCombo_07",
] as const;

export const ORIGINAL_AUDIO_LEVELS = { music: 7000, effect: 9000 } as const;
export const RUNE_TEXTURES = ["daguz", "laguz", "eiwaz", "kenaz", "nautiz"] as const;
export const SPIRIT_TEXTURES = ["yellow", "blue", "green", "red", "magenta"] as const;
export const SHARD_TEXTURES = ["y", "b", "g", "r", "m"] as const;

export function stoneSpriteIds(color: number, spiritLife: number, frozen: boolean, explosionFrame: number | null): { base: string; spirit?: string } {
  const name = RUNE_TEXTURES[color] ?? RUNE_TEXTURES[0];
  if (explosionFrame !== null) return { base: `${name}_e_${String(Math.min(10, Math.max(0, explosionFrame)) + 1).padStart(3, "0")}` };
  if (frozen) return { base: `ice_${String([5, 2, 1, 3, 4][color] ?? 5).padStart(2, "0")}` };
  if (spiritLife > 0) return { base: name, spirit: `${SPIRIT_TEXTURES[color] ?? SPIRIT_TEXTURES[0]}_${String(Math.min(5, spiritLife)).padStart(2, "0")}` };
  return { base: name };
}

export function shardId(color: number, index: number) {
  return `${SHARD_TEXTURES[color] ?? SHARD_TEXTURES[0]}_${index % 5 + 1}`;
}

export type AudioPreferences = {
  musicVolumeBasisPoints: number;
  effectVolumeBasisPoints: number;
};

const audioPreferencesKey = "runemaster-audio-v1";

function volumeBasisPointsValid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 10000;
}

function audioPreferences(value: unknown): AudioPreferences | null {
  if (!value || typeof value !== "object") return null;
  const { musicVolumeBasisPoints, effectVolumeBasisPoints } = value as Partial<AudioPreferences>;
  return volumeBasisPointsValid(musicVolumeBasisPoints) && volumeBasisPointsValid(effectVolumeBasisPoints) ? { musicVolumeBasisPoints, effectVolumeBasisPoints } : null;
}

export function readAudioPreferences(storage: Pick<Storage, "getItem">): AudioPreferences {
  try {
    const preferences = audioPreferences(JSON.parse(storage.getItem(audioPreferencesKey) ?? "null"));
    if (preferences) return preferences;
  } catch {}
  return { musicVolumeBasisPoints: ORIGINAL_AUDIO_LEVELS.music, effectVolumeBasisPoints: ORIGINAL_AUDIO_LEVELS.effect };
}

export function saveAudioPreferences(storage: Pick<Storage, "setItem">, preferences: AudioPreferences): void {
  try {
    const value = audioPreferences(preferences);
    if (value) storage.setItem(audioPreferencesKey, JSON.stringify(value));
  } catch {}
}

export class OriginalMusic {
  private identity = "";
  private stopped = true;
  private volumeBasisPoints: number = ORIGINAL_AUDIO_LEVELS.music;
  private requestedVolumeBasisPoints: number = ORIGINAL_AUDIO_LEVELS.music;
  private pending = false;
  private failed = false;
  private generation = 0;

  update(state: { session: string; lives: number; phase: string }, audio: Pick<GameAudioPort, "music" | "stopMusic">, url: string, volumeBasisPoints: number = ORIGINAL_AUDIO_LEVELS.music) {
    if (state.phase !== "playing") {
      if (!this.stopped) audio.stopMusic();
      this.stopped = true;
      this.pending = false;
      this.failed = false;
      this.generation += 1;
      return;
    }
    const identity = `${state.session}:${state.lives}`;
    const volume = volumeBasisPointsValid(volumeBasisPoints) ? volumeBasisPoints : ORIGINAL_AUDIO_LEVELS.music;
    if (identity !== this.identity) {
      this.identity = identity;
      this.stopped = true;
      this.pending = false;
      this.failed = false;
      this.generation += 1;
    }
    this.requestedVolumeBasisPoints = volume;
    if (this.pending || !this.stopped && !this.failed && volume === this.volumeBasisPoints) return;
    this.stopped = false;
    this.volumeBasisPoints = volume;
    this.pending = true;
    this.failed = false;
    const generation = ++this.generation;
    const complete = (played: boolean) => {
      if (generation !== this.generation || this.stopped || this.identity !== identity) return;
      this.pending = false;
      this.failed = !played;
      if (played && this.requestedVolumeBasisPoints !== this.volumeBasisPoints) this.update(state, audio, url, this.requestedVolumeBasisPoints);
    };
    try {
      void Promise.resolve(audio.music([url], { loop: true, playbackID: `runemaster-music-${identity}`, volume: volume / 10000 })).then(complete, () => complete(false));
    } catch {
      complete(false);
    }
  }
}

export class SpiritWarnings {
  private spirit: number;

  constructor(spirit: number) {
    this.spirit = spirit;
  }

  observe(spirit: number) {
    const changed = spirit !== this.spirit;
    this.spirit = spirit;
    const warning = spirit <= 3;
    return { sound: changed && warning, warning };
  }
}

export function validateMediaManifest(manifest: MediaManifest) {
  const issues: string[] = [];
  if (manifest.version !== 1 || manifest.complete !== true) issues.push("original-resources-incomplete");
  if (String(manifest.source?.appId) !== "470156573" || manifest.source?.title !== "RuneMaster Puzzle" || !manifest.source?.publisher?.toLowerCase().includes("attomedia")) issues.push("original-source-identity");
  const entries = new Map((manifest.entries ?? []).map(entry => [entry.id, entry]));
  if (entries.size !== manifest.entries.length) issues.push("duplicate-resource-id");
  for (const entry of manifest.entries) {
    if (!entry.path.startsWith("/runemaster/") || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 || !entry.key.startsWith(`bga/runemaster/${entry.sha256}.`)) issues.push(`resource-${entry.id}`);
  }
  for (const id of REQUIRED_IMAGES) {
    const entry = entries.get(id);
    if (!entry || !entry.mime.startsWith("image/") || !Number.isSafeInteger(entry.width) || !Number.isSafeInteger(entry.height) || (entry.width ?? 0) <= 0 || (entry.height ?? 0) <= 0) issues.push(`image-${id}`);
  }
  for (const id of REQUIRED_SOUNDS) {
    const entry = entries.get(id);
    if (!entry || !entry.mime.startsWith("audio/")) issues.push(`sound-${id}`);
  }
  return issues;
}
import type { GameAudioPort } from "../../../web/src/game-api/module";


export async function prepareSounds(
  audio: Pick<GameAudioPort, "prepare">,
  clips: readonly { url: string; bytes: number }[],
  complete: (bytes: number) => void,
  signal: AbortSignal,
) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < clips.length) {
      const clip = clips[cursor++];
      if (signal.aborted) throw signal.reason;
      if (!await audio.prepare([clip.url], { signal })) throw new Error("初代音效未能完成本地准备");
      if (signal.aborted) throw signal.reason;
      complete(clip.bytes);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, clips.length) }, worker));
}
