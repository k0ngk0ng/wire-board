export function sortAdminUsers<
  T extends { online: boolean; lastSeen?: number },
>(users: readonly T[]): T[] {
  return [...users].sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      (b.lastSeen ?? 0) - (a.lastSeen ?? 0),
  );
}
