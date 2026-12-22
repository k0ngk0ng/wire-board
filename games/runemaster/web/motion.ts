import type { Stone } from "./types";

const DROP_DURATIONS = [0, 150, 180, 210, 240, 270, 300, 330, 360, 390] as const;

export function swapProgress(progressBasisPoints: number) {
  const progress = Math.max(0, Math.min(10000, progressBasisPoints)) / 10000;
  return progressBasisPoints < 5000 ? 16 * progress ** 5 : 1 - 16 * (1 - progress) ** 5;
}

export function swapKeyframes(fromColumn: number, fromRow: number, toColumn: number, toRow: number): { offset: number; transform: string }[] {
  return Array.from({ length: 61 }, (_, index) => {
    const offset = index / 60;
    const progress = swapProgress(offset * 10000);
    const column = fromColumn + (toColumn - fromColumn) * progress;
    const row = fromRow + (toRow - fromRow) * progress;
    return { offset, transform: `translate(${column * 100}%, ${row * 100}%)` };
  });
}

export function dropDuration(distance: number) {
  return DROP_DURATIONS[distance] ?? 180;
}

export function fallMoves(before: Stone[], after: Stone[], columns: number): Map<number, { fromRow: number; durationMs: number }> {
  const positions = new Map(before.map((stone, index) => [stone.id, Math.floor(index / columns)]));
  const incoming = Array.from({ length: columns }, () => 0);
  for (let index = 0; index < after.length; index += 1) {
    if (!positions.has(after[index].id)) incoming[index % columns] += 1;
  }
  return new Map(after.map((stone, index) => {
    const row = Math.floor(index / columns);
    const fromRow = positions.get(stone.id) ?? row - incoming[index % columns];
    return [stone.id, { fromRow, durationMs: dropDuration(Math.max(0, row - fromRow)) }];
  }));
}
