import imageManifest from "../assets/media-manifest.json";
import audioManifest from "../assets/audio-manifest.json";
import type { GameAudioPort } from "../../../web/src/game-api/module";
import type { ResidentResource } from "../../../web/src/game-api/resident-assets";
import { REQUIRED_IMAGES, REQUIRED_SOUNDS, RUNE_TEXTURES, SHARD_TEXTURES, SPIRIT_TEXTURES, prepareSounds, shardId, validateMediaManifest, type MediaEntry, type MediaManifest } from "./media-model";
import { resourceURL } from "./resource-url";

export const RUNE_COLORS = ["黄", "蓝", "绿", "红", "紫"] as const;
export const manifest = { ...imageManifest, entries: [...imageManifest.entries, ...audioManifest.entries] } as MediaManifest;
const entries = new Map<string, MediaEntry>(manifest.entries.map(entry => [entry.id, entry]));
const imageIds = new Set<string>([
  ...REQUIRED_IMAGES,
  "in_game_ui_exp_bar", "life", "hint_point", "cursor", "complete", "common_popup_bg", "common_popup_close_Eng", "img_main_logo", "no_spirit", "easy_font", "normal_font", "hard_font", "ui_button", "number_spirit-hd", "runeMatch_str-hd", "number_y-hd",
  ...RUNE_TEXTURES.flatMap(name => Array.from({ length: 11 }, (_, index) => `${name}_e_${String(index + 1).padStart(3, "0")}`)),
  ...SPIRIT_TEXTURES.flatMap(name => Array.from({ length: 5 }, (_, index) => `${name}_${String(index + 1).padStart(2, "0")}`)),
  ...SHARD_TEXTURES.map(name => `effect_${name}`),
  ...SHARD_TEXTURES.flatMap(name => Array.from({ length: 5 }, (_, index) => `${name}_${index + 1}`)),
  ...Array.from({ length: 10 }, (_, index) => `citem${index + 1}_on`),
  ...Array.from({ length: 10 }, (_, index) => `citem${index + 1}_off`),
  ...Array.from({ length: 5 }, (_, index) => `ice_${String(index + 1).padStart(2, "0")}`),
]);
const soundIds = new Set<string>([...REQUIRED_SOUNDS, "wavItemUse", "wavGatherSpirit", "wavLevelGo", "wavWarningHeart", "wavScore", "wavPenaltyIce", "wavPenaltyBell", "wavPenaltySnow"]);

export function mediaEntry(id: string): MediaEntry {
  const entry = entries.get(id);
  if (!entry) throw new Error(`缺少初代资源 ${id}`);
  return entry;
}

export function mediaURL(id: string): string {
  const entry = mediaEntry(id);
  return resourceURL(entry, import.meta.env.VITE_CDN_ORIGIN, import.meta.env.PROD, import.meta.env.RUNEMASTER_LOCAL_VERIFICATION === true);
}

export function availableImage(id: string): string | undefined {
  return entries.has(id) ? mediaURL(id) : undefined;
}

export function gameResources(): ResidentResource[] {
  const issues = validateMediaManifest(manifest);
  if (issues.length) throw new Error(`初代资源未准备完整 ${issues.join("、")}`);
  const unique = new Map<string, ResidentResource>();
  for (const entry of manifest.entries) {
    if (!imageIds.has(entry.id) && !soundIds.has(entry.id)) continue;
    const url = mediaURL(entry.id);
    unique.set(url, { url, bytes: entry.bytes });
  }
  return [...unique.values()];
}

export function loadedImageEntries() {
  return manifest.entries.filter(entry => imageIds.has(entry.id));
}

export async function prepareMedia(
  audio: GameAudioPort,
  progress: (loaded: number, total: number) => void,
  signal: AbortSignal,
) {
  const resources = gameResources();
  const total = resources.reduce((sum, entry) => sum + entry.bytes, 0);
  let completed = 0;
  const sounds = manifest.entries.filter(entry => soundIds.has(entry.id));
  const images = loadedImageEntries();
  let cursor = 0;
  const imageLoad = async () => {
    while (cursor < images.length) {
      const entry = images[cursor++];
      if (signal.aborted) throw signal.reason;
      const image = new Image();
      image.decoding = "async";
      image.src = mediaURL(entry.id);
      await image.decode();
      if (signal.aborted) throw signal.reason;
      completed += entry.bytes;
      progress(completed, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, images.length) }, imageLoad));
  if (signal.aborted) throw signal.reason;
  await prepareSounds(audio, sounds.map(entry => ({ url: mediaURL(entry.id), bytes: entry.bytes })), bytes => {
    completed += bytes;
    progress(completed, total);
  }, signal);
}

export function playSound(audio: GameAudioPort, id: string, identity: string) {
  if (!entries.has(id)) return;
  void audio.transient(`runemaster-${id}`, [mediaURL(id)], { playbackID: identity, volume: 1, group: "runemaster-effects" });
}

export function shardImage(color: number, index: number) {
  return mediaURL(shardId(color, index));
}
