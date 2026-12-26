import { stopTransfers } from "./library-transfers";
import { useSyncExternalStore } from "react";

export type LibraryLaunch = {
  user: string;
  kind: string;
  revision: string;
  build: string;
};
let owner: string | undefined;
let current: LibraryLaunch | undefined;
const listeners = new Set<() => void>();
function update(next?: LibraryLaunch) {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}
export function configureLibrary(user?: string) {
  if (owner === user) return;
  owner = user;
  stopTransfers();
  update();
}
export function requiresLibrary() {
  return owner !== undefined;
}
export function activeLibrary() {
  return current;
}
export function activateLibrary(
  kind: string,
  revision: string,
  build: string,
  user: string,
) {
  if (!user || owner !== user) throw Error("账号已切换，请重新启动");
  update({ user, kind, revision, build });
}
export function clearLibrary(kind?: string) {
  if (!kind || current?.kind === kind) update();
}
export function useLibraryLaunch() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activeLibrary,
    activeLibrary,
  );
}
export function libraryHeader(path: string): Record<string, string> {
  return current && /^\/(?:rooms|saves)(?:\/|$)/.test(path)
    ? { "X-Game-Revision": current.revision }
    : {};
}
