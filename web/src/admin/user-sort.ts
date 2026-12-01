export function sortAdminUsers<
  T extends { online: boolean; createdAt?: number },
>(users: readonly T[]): T[] {
  return [...users].sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      (b.createdAt || 0) - (a.createdAt || 0),
  );
}
