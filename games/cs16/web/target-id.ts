export type TargetHit = { kind: 'player'; seat: number; distance: number } | { kind: 'hostage'; id: number; distance: number };
export type TargetIdDisplay = { text: string; tone: 'ct' | 't' | 'hostage' };
export type RayVector = { x: number; y: number; z: number };
export type SmokeSphere = { x: number; y: number; z: number; radius: number };
export type TargetPlayer = { seat: number; team: string; alive: boolean; visible?: boolean; x: number; y: number; z: number; crouch: boolean; health?: number };
export type TargetHostage = { id: number; x: number; y: number; z: number; health: number; rescued: boolean };

const DIR_SCALE = 10000;
const HOLD_MS = 2000;

export function rayIntersectsBox(origin: RayVector, dir: RayVector, minPoint: RayVector, maxPoint: RayVector, maxDistance: number): number | undefined {
  const ox = Math.round(origin.x);
  const oy = Math.round(origin.y);
  const oz = Math.round(origin.z);
  const dx = Math.round(dir.x * DIR_SCALE);
  const dy = Math.round(dir.y * DIR_SCALE);
  const dz = Math.round(dir.z * DIR_SCALE);
  const limit = Math.round(maxDistance);
  const origins = [ox, oy, oz];
  const dirs = [dx, dy, dz];
  const mins = [Math.round(minPoint.x), Math.round(minPoint.y), Math.round(minPoint.z)];
  const maxs = [Math.round(maxPoint.x), Math.round(maxPoint.y), Math.round(maxPoint.z)];
  let entry = 0;
  let exit = limit;
  for (let axis = 0; axis < 3; axis++) {
    const delta = dirs[axis];
    if (delta === 0) {
      if (origins[axis] < mins[axis] || origins[axis] > maxs[axis]) return;
      continue;
    }
    const first = Math.trunc((mins[axis] - origins[axis]) * DIR_SCALE / delta);
    const second = Math.trunc((maxs[axis] - origins[axis]) * DIR_SCALE / delta);
    const low = Math.min(first, second);
    const high = Math.max(first, second);
    entry = Math.max(entry, low);
    exit = Math.min(exit, high);
    if (entry > exit) return;
  }
  if (exit < 0 || entry > limit) return;
  return Math.max(0, entry);
}

export function segmentIntersectsSphere(origin: RayVector, dir: RayVector, distance: number, sphere: SmokeSphere) {
  const radius = Math.round(sphere.radius);
  if (radius <= 0) return false;
  const dx = Math.round(dir.x * DIR_SCALE);
  const dy = Math.round(dir.y * DIR_SCALE);
  const dz = Math.round(dir.z * DIR_SCALE);
  const ocx = Math.round(sphere.x) - Math.round(origin.x);
  const ocy = Math.round(sphere.y) - Math.round(origin.y);
  const ocz = Math.round(sphere.z) - Math.round(origin.z);
  const projected = Math.trunc((ocx * dx + ocy * dy + ocz * dz) / DIR_SCALE);
  const clamped = Math.max(0, Math.min(Math.round(distance), projected));
  const px = Math.round(origin.x) + Math.trunc(dx * clamped / DIR_SCALE);
  const py = Math.round(origin.y) + Math.trunc(dy * clamped / DIR_SCALE);
  const pz = Math.round(origin.z) + Math.trunc(dz * clamped / DIR_SCALE);
  const rx = px - Math.round(sphere.x);
  const ry = py - Math.round(sphere.y);
  const rz = pz - Math.round(sphere.z);
  return rx * rx + ry * ry + rz * rz <= radius * radius;
}

export function pickTargetFromRay(input: { origin: RayVector; dir: RayVector; maxDistance: number; observerSeat: number; players: readonly TargetPlayer[]; hostages: readonly TargetHostage[]; smokes: readonly SmokeSphere[] }): TargetHit | undefined {
  let best: TargetHit | undefined;
  let bestDistance = Math.round(input.maxDistance);
  for (const player of input.players) {
    if (player.seat === input.observerSeat || !player.alive || player.visible === false || !Number.isFinite(player.x)) continue;
    const cx = Math.round(player.x / 256);
    const cy = Math.round(player.z / 256);
    const cz = Math.round(-player.y / 256);
    const halfHeight = player.crouch ? 18 : 36;
    const hit = rayIntersectsBox(input.origin, input.dir, { x: cx - 16, y: cy - halfHeight, z: cz - 16 }, { x: cx + 16, y: cy + halfHeight, z: cz + 16 }, bestDistance);
    if (hit !== undefined && hit < bestDistance) {
      bestDistance = hit;
      best = { kind: 'player', seat: player.seat, distance: hit };
    }
  }
  for (const hostage of input.hostages) {
    if (hostage.rescued || hostage.health <= 0) continue;
    const cx = Math.round(hostage.x / 256);
    const cy = Math.round(hostage.z / 256);
    const cz = Math.round(-hostage.y / 256);
    const hit = rayIntersectsBox(input.origin, input.dir, { x: cx - 16, y: cy, z: cz - 16 }, { x: cx + 16, y: cy + 72, z: cz + 16 }, bestDistance);
    if (hit !== undefined && hit < bestDistance) {
      bestDistance = hit;
      best = { kind: 'hostage', id: hostage.id, distance: hit };
    }
  }
  if (!best) return;
  for (const smoke of input.smokes) {
    if (segmentIntersectsSphere(input.origin, input.dir, best.distance, smoke)) return;
  }
  return best;
}

export function targetKey(hit: TargetHit) {
  return hit.kind === 'player' ? `player:${hit.seat}` : `hostage:${hit.id}`;
}

export class TargetIdTracker {
  private current?: TargetHit;
  private until = 0;

  reset() {
    this.current = undefined;
    this.until = 0;
  }

  update(hit: TargetHit | undefined, now: number, state: { blinded: boolean; aliveIds: ReadonlySet<string> }): TargetHit | undefined {
    const at = Math.round(now);
    if (state.blinded) {
      this.reset();
      return;
    }
    if (hit && state.aliveIds.has(targetKey(hit))) {
      this.current = hit;
      this.until = at + HOLD_MS;
      return hit;
    }
    if (this.current && at <= this.until && state.aliveIds.has(targetKey(this.current))) return this.current;
    this.reset();
    return;
  }
}

export function formatTargetId(hit: TargetHit | undefined, players: readonly Pick<TargetPlayer, 'seat' | 'team' | 'health'>[], hostages: readonly Pick<TargetHostage, 'id' | 'health' | 'rescued'>[], viewerTeam: string | undefined, spectating: boolean, names: readonly (string | undefined)[]): TargetIdDisplay | undefined {
  if (!hit) return;
  if (hit.kind === 'hostage') {
    const hostage = hostages.find(item => item.id === hit.id && !item.rescued && item.health > 0);
    if (!hostage) return;
    return { text: `人质  生命：${Math.max(0, Math.round(hostage.health))}%`, tone: 'hostage' };
  }
  const target = players.find(item => item.seat === hit.seat);
  if (!target) return;
  const tone: 'ct' | 't' = target.team === 'ct' ? 'ct' : 't';
  const name = names[target.seat] || '玩家';
  if (spectating || !viewerTeam) {
    const prefix = target.team === 'ct' ? 'CT' : 'T';
    const health = target.health !== undefined ? `  生命：${Math.max(0, Math.round(target.health))}%` : '';
    return { text: `${prefix}：${name}${health}`, tone };
  }
  if (target.team === viewerTeam) {
    const health = target.health !== undefined ? `  生命：${Math.max(0, Math.round(target.health))}%` : '';
    return { text: `友方：${name}${health}`, tone };
  }
  return { text: `敌人：${name}`, tone };
}
