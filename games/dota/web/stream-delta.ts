type View = {
  epoch: string;
  term?: number;
  serial?: number;
  frame: number;
  phase: string;
  checksum: string;
  revision: number;
  operations?: string;
  automated?: boolean[];
  recover?: boolean;
};

export type DotaView = View & { history?: View[] };

const maximumRevisions = 512;

export function mergeDotaStreamData(previous: unknown, incoming: unknown): unknown {
  const before = previous as DotaView | undefined;
  const next = incoming as View;
  if (!before || !next || before.epoch !== next.epoch) return incoming;
  if ((next.serial ?? 0) < (before.serial ?? 0)) return previous;
  if (before.term !== next.term || next.recover || before.recover) return incoming;
  if (!Number.isSafeInteger(next.revision) || !Number.isSafeInteger(before.revision)) return incoming;
  if (before.revision > next.revision || before.frame > next.frame) return previous;
  const {history = [], ...last} = before;
  if (before.revision === next.revision) {
    return { ...next, operations: next.operations ?? before.operations, history };
  }
  const retained = history.filter(row => row.revision > next.revision - maximumRevisions);
  if (last.operations && last.revision > next.revision - maximumRevisions) retained.push(last);
  return retained.length ? { ...next, history: retained } : incoming;
}

export function dotaViewsSince(data: DotaView, revision: number): View[] {
  const { history = [], ...latest } = data;
  if (latest.revision < revision) return [];
  if (latest.revision === revision) {
    delete latest.operations;
    return [latest];
  }
  return [...history.filter(row => row.revision > revision), latest];
}
