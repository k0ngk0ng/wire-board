import type { View, Unit } from "./state";
type Patch = Omit<Partial<View>, "units"> & {
  from: number;
  delta: true;
  removed?: number[];
  updated?: Unit[];
  deposits?: Record<number, number>;
  motion?: number[][];
};
export function mergeStreamData(previous: unknown, incoming: unknown) {
  const change = incoming as Patch;
  if (!change?.delta) return incoming;
  const view = previous as View | undefined;
  if (!view?.terrain || view.tick !== change.from)
    throw Error("沙丘同步进度不一致");
  const { from, delta, updated, removed, deposits, motion, ...fields } = change;
  if (!fields.worms) fields.worms = undefined;
  if (!fields.eventID) fields.eventID = undefined;
  fields.effects = [
    ...view.effects.filter((e) => e.tick > change.tick! - 16),
    ...(fields.effects ?? []).filter((e) => e.id > (view.eventID ?? 0)),
  ];
  if (deposits) {
    const spice = { ...view.spice };
    for (const [key, amount] of Object.entries(deposits)) {
      if (amount) spice[Number(key)] = amount;
      else delete spice[Number(key)];
    }
    fields.spice = spice;
  }
  if (!updated && !removed && !motion) return { ...view, ...fields };
  const units = new Map(view.units.map((u) => [u.id, u]));
  removed?.forEach((id) => units.delete(id));
  updated?.forEach((u) => units.set(u.id, u));
  for (const row of motion ?? []) {
    const [id, x, y, hp] = row;
    const unit = units.get(id);
    if (!unit || (row.length !== 12 && row.length !== 13))
      throw Error("沙丘单位同步进度不一致");
    const next = { ...unit, x, y, hp };
    const keys = [
      "move",
      "fire",
      "face",
      "cargo",
      "time",
      "build",
      "ready",
      "bayTicks",
      "turret",
    ] as const;
    keys.forEach((k, i) => {
      if (row[4 + i]) next[k] = row[4 + i];
      else delete next[k];
    });
    units.set(id, next);
  }
  return {
    ...view,
    ...fields,
    units: Array.from(units.values()).sort((a, b) => a.id - b.id),
  };
}
