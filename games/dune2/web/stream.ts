import type { View, Unit } from "./state";
type Patch = Omit<Partial<View>, "units"> & {
  from: number;
  delta: true;
  removed?: number[];
  updated?: Unit[];
};
export function mergeStreamData(previous: unknown, incoming: unknown) {
  const change = incoming as Patch;
  if (!change?.delta) return incoming;
  const view = previous as View | undefined;
  if (!view?.terrain || view.tick !== change.from)
    throw Error("沙丘同步进度不一致");
  const { from, delta, updated, removed, ...fields } = change;
  if (!updated && !removed) return { ...view, ...fields };
  const units = new Map(view.units.map((u) => [u.id, u]));
  removed?.forEach((id) => units.delete(id));
  updated?.forEach((u) => units.set(u.id, u));
  return {
    ...view,
    ...fields,
    units: Array.from(units.values()).sort((a, b) => a.id - b.id),
  };
}
