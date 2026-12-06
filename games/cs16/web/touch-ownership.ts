import { TouchInput, type TouchState } from './touch-input.ts';

type CaptureTarget = { setPointerCapture: (id: number) => void; hasPointerCapture: (id: number) => boolean; releasePointerCapture: (id: number) => void };
type Contact = { target: CaptureTarget; captured: boolean };
type TouchCallbacks = { locked: () => boolean; begin: () => void; changed: (state: TouchState) => void; look: (x: number, y: number) => void; interrupted: () => void; failed: (error: unknown) => void; now?: () => number };

export class PointerLockHandoff {
  private transitioning = false;
  get pending() { return this.transitioning; }
  begin(locked: boolean, release: () => void, unlock: () => void) {
    if (!locked || this.transitioning) return;
    release();
    this.transitioning = true;
    try { unlock(); }
    catch (error) { this.transitioning = false; throw error; }
  }
  lockChanged(locked: boolean) {
    if (locked) return false;
    const clear = !this.transitioning;
    this.transitioning = false;
    return clear;
  }
  reset() { this.transitioning = false; }
}

export class TouchOwnership {
  private input = new TouchInput();
  private contacts = new Map<number, Contact>();
  private callbacks: TouchCallbacks;
  private tapTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(callbacks: TouchCallbacks) { this.callbacks = callbacks; }
  private now() { return Math.round(this.callbacks.now ? this.callbacks.now() : performance.now()); }
  private clearTapTimer() {
    if (this.tapTimer !== undefined) {
      clearTimeout(this.tapTimer);
      this.tapTimer = undefined;
    }
  }
  private scheduleTapRelease(at: number) {
    this.clearTapTimer();
    const remaining = this.input.tapFireRemaining(at);
    if (remaining > 0) {
      this.tapTimer = setTimeout(() => {
        this.tapTimer = undefined;
        const current = this.now();
        if (this.input.tapFireRemaining(current) > 0) this.scheduleTapRelease(current);
        else this.publish();
      }, remaining);
    }
  }
  owns(id: number) { return this.contacts.has(id); }
  sample() { return this.input.sample(this.now()); }
  private publish() { this.callbacks.changed(this.input.sample(this.now())); }
  press(id: number, kind: string, x: number, y: number, target: CaptureTarget) {
    if (this.owns(id)) return;
    try { this.callbacks.begin(); }
    catch (error) { this.callbacks.failed(error); return; }
    const at = this.now();
    this.contacts.set(id, { target, captured: false });
    this.input.press(id, kind, x, y, at);
    this.scheduleTapRelease(at);
    this.publish();
    this.capture(id);
  }
  move(id: number, x: number, y: number) {
    if (!this.owns(id)) return;
    const delta = this.input.move(id, x, y, this.now());
    if (delta) this.callbacks.look(delta.x, delta.y);
    else this.publish();
  }
  release(id: number, cancelled = false) {
    const contact = this.contacts.get(id);
    if (!contact) return;
    const at = this.now();
    this.contacts.delete(id);
    const kind = this.input.release(id, cancelled, at);
    if (cancelled && kind === 'fire') this.callbacks.interrupted();
    this.scheduleTapRelease(at);
    this.releaseCapture(id, contact);
    this.publish();
  }
  lost(id: number) {
    const contact = this.contacts.get(id);
    if (contact?.captured && !contact.target.hasPointerCapture(id)) this.release(id, true);
  }
  capturePending() {
    if (this.callbacks.locked()) return;
    for (const id of this.contacts.keys()) this.capture(id);
  }
  private capture(id: number) {
    const contact = this.contacts.get(id);
    if (!contact || contact.captured || this.callbacks.locked()) return;
    try { contact.target.setPointerCapture(id); contact.captured = true; }
    catch (error) { this.release(id, true); this.callbacks.failed(error); }
  }
  private releaseCapture(id: number, contact: Contact) {
    try { if (contact.target.hasPointerCapture(id)) contact.target.releasePointerCapture(id); }
    catch (error) { this.callbacks.failed(error); }
  }
  clear(notify = true) {
    const fire = this.input.sample(this.now()).actions.has('fire');
    const contacts = [...this.contacts];
    this.clearTapTimer();
    this.contacts.clear();
    this.input.clear();
    if (fire && notify) this.callbacks.interrupted();
    for (const [id, contact] of contacts) this.releaseCapture(id, contact);
    if (notify) this.publish();
  }
}

export function bindTouchOwnership(target: EventTarget, lockTarget: EventTarget, input: TouchOwnership, disabled: () => boolean, native: (event: Event) => void) {
  const motion = 'onpointerrawupdate' in target ? 'pointerrawupdate' : 'pointermove';
  const move = (event: Event) => {
    const pointer = event as PointerEvent;
    if (disabled() || !input.owns(pointer.pointerId)) return;
    native(event);
    event.preventDefault();
    input.move(pointer.pointerId, pointer.clientX, pointer.clientY);
  };
  const release = (event: Event) => {
    const pointer = event as PointerEvent;
    if (!input.owns(pointer.pointerId)) return;
    event.preventDefault();
    input.release(pointer.pointerId, event.type === 'pointercancel');
  };
  const lost = (event: Event) => input.lost((event as PointerEvent).pointerId);
  const capture = () => input.capturePending();
  const resize = () => input.clear();
  const pointerMode = (target as Window).matchMedia?.('(pointer: coarse)');
  const source = (event: Event) => { if (event.type === 'keydown' || (event as PointerEvent).pointerType === 'mouse') input.clear(); };
  const editor = (event: Event) => { if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),.table-chat,.chat-toggle,.cs16-buy-menu,.cs16-scoreboard')) input.clear(); };
  target.addEventListener(motion, move, { capture: true, passive: false });
  target.addEventListener('pointerup', release, true);
  target.addEventListener('pointercancel', release, true);
  target.addEventListener('lostpointercapture', lost, true);
  lockTarget.addEventListener('pointerlockchange', capture);
  target.addEventListener('resize', resize);
  target.addEventListener('orientationchange', resize);
  pointerMode?.addEventListener('change', resize);
  target.addEventListener('pointerdown', source, true);
  target.addEventListener('pointerdown', editor, true);
  target.addEventListener('keydown', source, true);
  lockTarget.addEventListener('focusin', editor);
  return () => {
    target.removeEventListener(motion, move, true);
    target.removeEventListener('pointerup', release, true);
    target.removeEventListener('pointercancel', release, true);
    target.removeEventListener('lostpointercapture', lost, true);
    lockTarget.removeEventListener('pointerlockchange', capture);
    target.removeEventListener('resize', resize);
    target.removeEventListener('orientationchange', resize);
    pointerMode?.removeEventListener('change', resize);
    target.removeEventListener('pointerdown', source, true);
    target.removeEventListener('pointerdown', editor, true);
    target.removeEventListener('keydown', source, true);
    lockTarget.removeEventListener('focusin', editor);
    input.clear(false);
  };
}
