export type CrosshairProfile = { distance: number; delta: number; flags: number; speedThreshold: number };
export type CrosshairMotion = { grounded: boolean; crouch: boolean; speed: number; silenced: boolean; burst: boolean };
export type CrosshairSample = { gap: number; barLength: number; alpha: number; baseGap: number };

const FLAG_AIR = 1;
const FLAG_SPEED = 2;
const FLAG_DUCK = 4;

export function crosshairProfile(weapon: string): CrosshairProfile {
  switch (weapon) {
    case 'mp5navy':
      return { distance: 6, delta: 2, flags: FLAG_AIR, speedThreshold: 0 };
    case 'm3':
      return { distance: 8, delta: 6, flags: 0, speedThreshold: 0 };
    case 'g3sg1':
      return { distance: 6, delta: 4, flags: 0, speedThreshold: 0 };
    case 'ak47':
      return { distance: 4, delta: 4, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 140 };
    case 'tmp':
      return { distance: 7, delta: 3, flags: FLAG_AIR, speedThreshold: 0 };
    case 'p90':
      return { distance: 7, delta: 3, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 170 };
    case 'knife':
      return { distance: 7, delta: 3, flags: 0, speedThreshold: 0 };
    case 'xm1014':
      return { distance: 9, delta: 4, flags: 0, speedThreshold: 0 };
    case 'mac10':
      return { distance: 9, delta: 3, flags: FLAG_AIR, speedThreshold: 0 };
    case 'aug':
      return { distance: 3, delta: 3, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 140 };
    case 'ump45':
      return { distance: 6, delta: 3, flags: FLAG_AIR, speedThreshold: 0 };
    case 'm249':
      return { distance: 6, delta: 3, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 140 };
    case 'c4':
      return { distance: 6, delta: 3, flags: 0, speedThreshold: 0 };
    case 'sg552':
      return { distance: 5, delta: 3, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 140 };
    case 'scout':
    case 'sg550':
      return { distance: 5, delta: 3, flags: 0, speedThreshold: 0 };
    case 'galil':
    case 'famas':
    case 'm4a1':
      return { distance: 4, delta: 3, flags: FLAG_AIR | FLAG_SPEED, speedThreshold: 140 };
    case 'elite':
      return { distance: 4, delta: 3, flags: 0, speedThreshold: 0 };
    case 'p228':
    case 'fiveseven':
    case 'usp':
    case 'glock18':
    case 'deagle':
      return { distance: 8, delta: 3, flags: FLAG_AIR | FLAG_SPEED | FLAG_DUCK, speedThreshold: 0 };
    case 'hegrenade':
    case 'flashbang':
    case 'smokegrenade':
    case 'awp':
    default:
      return { distance: 8, delta: 3, flags: 0, speedThreshold: 0 };
  }
}

export function baseCrosshairDistance(weapon: string, motion: CrosshairMotion) {
  const profile = crosshairProfile(weapon);
  let distance = profile.distance;
  if (!motion.grounded && (profile.flags & FLAG_AIR)) distance *= 2;
  else if (motion.crouch && (profile.flags & FLAG_DUCK)) distance = Math.trunc(distance / 2);
  else if (Math.round(motion.speed) > profile.speedThreshold && (profile.flags & FLAG_SPEED)) distance = Math.trunc(distance * 3 / 2);
  const modeSpread = (weapon === 'usp' || weapon === 'm4a1') && motion.silenced || (weapon === 'glock18' || weapon === 'famas') && motion.burst;
  if (modeSpread) distance = Math.trunc(distance * 14 / 10);
  return Math.max(2, distance);
}

export class DynamicCrosshair {
  private weapon = '';
  private distanceMilli = 4000;
  private alpha = 255;
  private lastAt = 0;

  reset() {
    this.weapon = '';
    this.distanceMilli = 4000;
    this.alpha = 255;
    this.lastAt = 0;
  }

  private advance(weapon: string, motion: CrosshairMotion, now: number) {
    const at = Math.round(now);
    const base = baseCrosshairDistance(weapon, motion);
    const baseMilli = base * 1000;
    if (weapon !== this.weapon || this.lastAt === 0 || at < this.lastAt) {
      this.weapon = weapon;
      this.distanceMilli = baseMilli;
      this.alpha = 255;
      this.lastAt = at;
      return base;
    }
    const elapsed = at - this.lastAt;
    const ticks = Math.min(200, Math.trunc(elapsed / 10));
    if (ticks > 0) {
      for (let step = 0; step < ticks && this.distanceMilli > baseMilli; step++) {
        const decay = Math.trunc(this.distanceMilli * 13 / 1000) + 100;
        this.distanceMilli = Math.max(baseMilli, this.distanceMilli - decay);
      }
      this.alpha = Math.min(255, this.alpha + ticks * 2);
      this.lastAt += ticks * 10;
    }
    if (this.distanceMilli < baseMilli) this.distanceMilli = baseMilli;
    return base;
  }

  shot(weapon: string, motion: CrosshairMotion, now: number) {
    this.advance(weapon, motion, now);
    const profile = crosshairProfile(weapon);
    this.distanceMilli = Math.min(15000, this.distanceMilli + profile.delta * 1000);
    this.alpha = Math.max(120, this.alpha - 40);
  }

  sample(weapon: string, motion: CrosshairMotion, now: number): CrosshairSample {
    const baseGap = this.advance(weapon, motion, now);
    const gap = Math.trunc(this.distanceMilli / 1000);
    const barLength = Math.max(4, 5 + Math.trunc((this.distanceMilli - baseGap * 1000) / 2000));
    return { gap, barLength, alpha: this.alpha, baseGap };
  }
}
