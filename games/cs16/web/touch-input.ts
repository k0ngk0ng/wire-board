export type TouchState = { moveX: number; moveY: number; actions: Set<string> };
export type AutoFireCheck = { touchMode: boolean; enabled: boolean; blinded: boolean; enemyInCrosshair: boolean; phase: string; weapon: string; ammo: number; reloading: boolean; automatic: boolean; readyToFire: boolean; previousAutoFire: boolean };
type Contact = { kind: string; x: number; y: number; currentX: number; currentY: number; startedAt: number; moved: boolean; firing: boolean };

const TAP_MAX_MS = 220;
const TAP_MAX_DIST_SQ = 144;
const TAP_FIRE_MS = 90;
const DOUBLE_TAP_MS = 320;
const AUTO_FIRE_WEAPONS = new Set(['glock18', 'usp', 'p228', 'deagle', 'elite', 'fiveseven', 'm3', 'xm1014', 'mac10', 'tmp', 'mp5navy', 'ump45', 'p90', 'galil', 'famas', 'ak47', 'm4a1', 'sg552', 'aug', 'scout', 'awp', 'g3sg1', 'sg550', 'm249']);
const FULL_AUTO_WEAPONS = new Set(['mac10', 'tmp', 'mp5navy', 'ump45', 'p90', 'galil', 'famas', 'ak47', 'm4a1', 'sg552', 'aug', 'g3sg1', 'sg550', 'm249']);

export function isAutoFireWeapon(weapon: string) {
  return AUTO_FIRE_WEAPONS.has(weapon);
}

export function isAutomaticFirearm(weapon: string, automatic?: boolean) {
  return automatic !== undefined ? automatic : FULL_AUTO_WEAPONS.has(weapon);
}

export function shouldTouchAutoFire(input: AutoFireCheck) {
  if (!input.touchMode || !input.enabled || input.blinded || !input.enemyInCrosshair) return false;
  if (input.phase !== 'live' && input.phase !== 'round_end') return false;
  if (!isAutoFireWeapon(input.weapon) || input.ammo <= 0 || input.reloading) return false;
  return input.automatic ? true : input.readyToFire && !input.previousAutoFire;
}

export class TouchInput {
  private contacts = new Map<number, Contact>();
  private crouch = false;
  private lastLookTapAt = -10000;
  private tapFireUntil = 0;
  press(id: number, kind: string, x: number, y: number, at = 0) {
    const now = Math.round(at);
    const px = Math.round(x);
    const py = Math.round(y);
    if (kind === 'crouch') this.crouch = !this.crouch;
    const doubleTapFire = kind === 'look' && now - this.lastLookTapAt <= DOUBLE_TAP_MS;
    if (doubleTapFire) {
      this.lastLookTapAt = -10000;
      this.tapFireUntil = 0;
    }
    this.contacts.set(id, { kind, x: px, y: py, currentX: px, currentY: py, startedAt: now, moved: false, firing: kind === 'fire' || doubleTapFire });
  }
  move(id: number, x: number, y: number, at = 0) {
    void at;
    const contact = this.contacts.get(id);
    if (!contact) return;
    const px = Math.round(x);
    const py = Math.round(y);
    const dx = px - contact.x;
    const dy = py - contact.y;
    if (dx * dx + dy * dy > TAP_MAX_DIST_SQ) contact.moved = true;
    const delta = contact.kind === 'look' || contact.kind === 'fire' ? { x: px - contact.currentX, y: py - contact.currentY } : undefined;
    contact.currentX = px;
    contact.currentY = py;
    return delta;
  }
  release(id: number, cancelled = false, at = 0) {
    const contact = this.contacts.get(id);
    if (!contact) return;
    const now = Math.round(at);
    this.contacts.delete(id);
    if (cancelled && contact.kind === 'crouch') this.crouch = false;
    if (contact.kind === 'look') {
      if (contact.firing) return 'fire';
      const dx = contact.currentX - contact.x;
      const dy = contact.currentY - contact.y;
      if (!cancelled && !contact.moved && now - contact.startedAt <= TAP_MAX_MS && dx * dx + dy * dy <= TAP_MAX_DIST_SQ) {
        this.lastLookTapAt = now;
        this.tapFireUntil = now + TAP_FIRE_MS;
      }
    }
    return contact.kind;
  }
  tapFireRemaining(at = 0) {
    const remaining = this.tapFireUntil - Math.round(at);
    return remaining > 0 ? remaining : 0;
  }
  clear() { this.contacts.clear(); this.crouch = false; this.lastLookTapAt = -10000; this.tapFireUntil = 0; }
  sample(at = 0): TouchState {
    const now = Math.round(at);
    const state: TouchState = { moveX: 0, moveY: 0, actions: new Set(this.crouch ? ['crouch'] : []) };
    if (now < this.tapFireUntil) state.actions.add('fire');
    for (const contact of this.contacts.values()) {
      if (contact.kind === 'move') {
        const x = Math.round(Math.max(-1000, Math.min(1000, (contact.currentX - contact.x) * 1000 / 48)));
        const y = Math.round(Math.max(-1000, Math.min(1000, (contact.y - contact.currentY) * 1000 / 48)));
        const length = Math.max(1000, Math.hypot(x, y));
        state.moveX = Math.round(x * 1000 / length);
        state.moveY = Math.round(y * 1000 / length);
      } else if (contact.firing) state.actions.add('fire');
      else if (contact.kind !== 'look' && contact.kind !== 'crouch') state.actions.add(contact.kind);
    }
    return state;
  }
}
