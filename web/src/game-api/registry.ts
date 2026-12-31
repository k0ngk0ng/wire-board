import { requiresLibrary } from "./library-session";
import { LegacyCover } from "../legacy/cover";
import { createElement, useSyncExternalStore } from "react";
import type { GameModule, GameRoom } from "./module";
import {
  StudioBoard,
  StudioRealtimeBoard,
  studioPreparation,
  type PublishedGame,
} from "./studio-frame";
import { catalogCover, CoverImage } from "./catalog-cover";
const catalogs = import.meta.glob<{ default: Omit<GameModule, "Board"> }>(
  "../../../games/*/web/catalog.tsx",
  { eager: true },
);
const runtimes = import.meta.glob<{ default: GameModule }>(
  "../../../games/*/web/module.tsx",
);
const modules = new Map<string, GameModule>();
const loaders = new Map<string, () => Promise<{ default: GameModule }>>();
const pending = new Map<string, Promise<GameModule>>();
const loaded = new Set<string>();
const listeners = new Set<() => void>();
let revision = 0;
for (const [path, entry] of Object.entries(catalogs)) {
  const meta = entry.default;
  if (!meta.id || modules.has(meta.id))
    throw new Error(`无效或重复的游戏模块：${path}`);
  modules.set(meta.id, {
    ...meta,
    Cover:
      catalogCover(meta.id) ??
      (meta.legacy
        ? () => createElement(LegacyCover, { kind: meta.id })
        : meta.Cover),
    Board: () => null,
  });
  loaders.set(meta.id, runtimes[path.replace("catalog.tsx", "module.tsx")]);
}
const publications = new Map<string, string>();
const originals = new Map<string, GameModule>();
const earlier = new Map<string, Promise<GameModule>>();
export function registerPublications(items: PublishedGame[] = []) {
  let changed = false;
  for (const publication of items) {
    const { kind, digest, meta, coverDigest, original } = publication;
    const realtime = publication.realtime === true;
    const builtin = originals.get(kind) ?? modules.get(kind);
    const bound =
      original === true &&
      kind === meta.source &&
      loaders.has(kind) &&
      builtin?.name === meta.title &&
      builtin.minPlayers === meta.players?.[0] &&
      builtin.maxPlayers === meta.players?.at(-1);
    if (
      (!bound &&
        (!/^ugc_[a-z][a-z0-9_]+$/.test(kind) || kind !== "ugc_" + meta.id)) ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      !Array.isArray(meta.players) ||
      !meta.players.length ||
      publications.get(kind) === digest
    )
      continue;
    if (!bound && (original || loaders.has(kind))) continue;
    if (bound && builtin) {
      originals.set(kind, builtin);
      retiredNames["ugc_" + meta.id] = builtin.name;
    }
    const image =
      coverDigest && /^[a-f0-9]{64}$/.test(coverDigest)
        ? coverDigest
        : meta.cover
          ? digest
          : "";
    const Cover = image
      ? () =>
          createElement(CoverImage, {
            src: "/api/studio/cover/" + image,
            alt: meta.title,
            fit: "contain",
          })
      : catalogCover(meta.source);
    modules.set(kind, {
      id: kind,
      name: meta.title,
      description: meta.description,
      category: realtime
        ? "realtime"
        : (modules.get(meta.source)?.category ?? "board"),
      minPlayers: meta.players[0],
      maxPlayers: meta.players.at(-1)!,
      playerCounts: meta.players,
      defaultOptions: meta.options,
      requiresFullTable: true,
      supportsBots: true,
      asyncBoard: true,
      realtime,
      streamInputOnly: realtime,
      viewportFit: realtime,
      playerLayout: realtime ? { density: "compact" } : undefined,
      Board: realtime ? StudioRealtimeBoard : StudioBoard,
      Preparation:
        publication.preparation === true
          ? studioPreparation(publication)
          : undefined,
      Cover: bound ? builtin?.Cover : Cover,
      Rules: () => createElement("p", null, meta.guide),
    });
    loaded.add(kind);
    publications.set(kind, digest);
    changed = true;
  }
  if (changed) {
    revision++;
    listeners.forEach((fn) => fn());
  }
}
export function isPublication(kind: string) {
  return publications.has(kind);
}
export function originalRoom(room: GameRoom) {
  return (
    originals.has(room.kind) &&
    !!room.game &&
    !Object.hasOwn(room.game.data ?? {}, "digest")
  );
}
export async function loadBoard(room: GameRoom) {
  const kind = room.kind;
  if (!originalRoom(room)) return loadGame(kind, true);
  if (!earlier.has(kind)) {
    earlier.set(
      kind,
      loaders.get(kind)!()
        .then(({ default: module }) => {
          originals.set(kind, module);
          return module;
        })
        .catch((error) => {
          earlier.delete(kind);
          throw error;
        }),
    );
  }
  return earlier.get(kind)!;
}
export function gameModule(kind: string, room?: GameRoom) {
  if (room?.kind === kind && originalRoom(room)) return originals.get(kind);
  return modules.get(kind);
}
const retiredNames: Record<string, string> = {
  escape: "密室逃脱",
  stoneage: "石器竞技场",
  spf2t: "街霸方块",
};
export function gameName(kind: string) {
  return modules.get(kind)?.name || retiredNames[kind] || kind;
}
export function isIndependentGame(kind: string) {
  return !!modules.get(kind) && !modules.get(kind)?.legacy;
}
export function gameLoaded(kind: string) {
  return loaded.has(kind);
}
export function loadGame(kind: string, prepared = false): Promise<GameModule> {
  if (loaded.has(kind)) return Promise.resolve(modules.get(kind)!);
  if (!pending.has(kind)) {
    const loader = loaders.get(kind);
    if (!loader) return Promise.reject(new Error("未找到游戏界面"));
    pending.set(
      kind,
      ((requiresLibrary() || Object.hasOwn(globalThis, "joyverseDesktop")) &&
      !prepared
        ? import("./desktop-library")
            .then(({ prepareLibrary }) => prepareLibrary(kind))
            .then(loader)
        : loader()
      )
        .then(({ default: module }) => {
          module.Cover =
            catalogCover(kind) ?? module.Cover ?? modules.get(kind)?.Cover;
          modules.set(kind, module);
          loaded.add(kind);
          revision++;
          listeners.forEach((fn) => fn());
          return module;
        })
        .catch((error) => {
          pending.delete(kind);
          throw error;
        }),
    );
  }
  return pending.get(kind)!;
}
export function useGameRegistry() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => revision,
  );
}
