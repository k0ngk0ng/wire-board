export type WheelSample = { ctrlKey: boolean; deltaMode: number; deltaX: number; deltaY: number; wheelDeltaY?: number };
export type PlacementView = { map: { x: number; y: number; width: number; height: number }; placement: string };

const edgeFrames: Record<string, [number, number]> = {
  '0,-1': [1, 124],
  '1,-1': [2, 125],
  '1,0': [3, 126],
  '1,1': [4, 127],
  '0,1': [5, 128],
  '-1,1': [6, 129],
  '-1,0': [7, 130],
  '-1,-1': [8, 131],
};

export function classifyWheel(event: WheelSample, trackpadUntil: number, now: number): 'zoom' | 'pan' {
  if (event.ctrlKey || event.deltaMode !== 0) return 'zoom';
  const dx = Math.round(event.deltaX * 100);
  const dy = Math.round(event.deltaY * 100);
  if (dx !== 0) return 'pan';
  if (Math.floor(now) < Math.floor(trackpadUntil)) return 'pan';
  const wheelDelta = event.wheelDeltaY;
  if (typeof wheelDelta === 'number' && wheelDelta !== 0) {
    const absWheel = Math.abs(Math.round(wheelDelta));
    const scaled = Math.abs(Math.round(event.deltaY * 3));
    if (absWheel >= 120 && absWheel % 120 === 0 && absWheel !== scaled) return 'zoom';
    return 'pan';
  }
  if (dy !== 0 && (Math.abs(dy) % 10000 === 0 || Math.abs(dy) % 12000 === 0)) return 'zoom';
  return 'pan';
}

export function wheelZoomTarget(zoom: number, deltaY: number, pinch: boolean) {
  const scaled = Math.round(deltaY * 100);
  if (scaled === 0) return zoom;
  if (pinch) {
    const delta = Math.max(-250, Math.min(250, Math.round(scaled * 6 / 100)));
    const step = delta === 0 ? (scaled < 0 ? -1 : 1) : delta;
    return Math.max(500, Math.min(3000, Math.round(zoom * (1000 - step) / 1000)));
  }
  return Math.max(500, Math.min(3000, zoom + (scaled < 0 ? 100 : -100)));
}

export function stepCursor(position: { x: number; y: number }, dx: number, dy: number, width: number, height: number) {
  return {
    x: Math.max(0, Math.min(Math.max(0, width - 1), position.x + Math.round(dx))),
    y: Math.max(0, Math.min(Math.max(0, height - 1), position.y + Math.round(dy))),
  };
}

export function edgeScroll(x: number, y: number, width: number, height: number, margin = 4) {
  if (width <= margin * 2 || height <= margin * 2) return { dx: 0, dy: 0, frame: 0, blockedFrame: 0 };
  const dx = x <= margin ? -1 : x >= width - 1 - margin ? 1 : 0;
  const dy = y <= margin ? -1 : y >= height - 1 - margin ? 1 : 0;
  const frames = edgeFrames[`${dx},${dy}`];
  return frames ? { dx, dy, frame: frames[0], blockedFrame: frames[1] } : { dx: 0, dy: 0, frame: 0, blockedFrame: 0 };
}

export function edgeScrollStep(dt: number, zoom: number) {
  return Math.max(2, Math.round(dt * 1200 / Math.max(500, zoom)));
}

export function buildableDisabled(item: { type: number; busy: boolean; constructing: boolean; hold: boolean; completed: boolean }, enabled: boolean) {
  return !enabled || item.type === 11 && !item.completed || item.busy && !item.constructing && !item.hold && !item.completed;
}

export function dragGestureMode(touch: boolean, button: number, longPressed: boolean, touchBoxMode = false) {
  if (touch) return { mode: longPressed || touchBoxMode ? 'box' : 'pan', thresholdSquared: 144 };
  if (button === 0) return { mode: 'box', thresholdSquared: 36 };
  if (button === 2) return { mode: 'pan', thresholdSquared: 100 };
  return { mode: 'pan', thresholdSquared: 36 };
}

export type FriendlyObject = { type: number; id: number; name: string; strength: number; maxStrength: number };

export function shouldCommandFriendly(selected: FriendlyObject[], target: FriendlyObject) {
  if (!selected.length || selected.some(unit => unit.type === target.type && unit.id === target.id)) return false;
  if (target.name === 'FIX') return selected.some(unit => unit.type === 2);
  if (target.name === 'PROC') return selected.some(unit => unit.name === 'HARV');
  if (target.name === 'AFLD' || target.name === 'HPAD') return selected.some(unit => unit.type === 3);
  if (target.name === 'SYRD' || target.name === 'SPEN') return selected.some(unit => unit.type === 16 && unit.strength < unit.maxStrength);
  if (target.name === 'APC' || target.name === 'TRAN') return selected.some(unit => unit.type === 1);
  if (target.name === 'LST') return selected.some(unit => unit.type === 1 || unit.type === 2);
  if (target.strength < target.maxStrength) {
    if (target.type === 4) return selected.some(unit => unit.name === 'E6');
    if (target.type === 1) return selected.some(unit => unit.name === 'MEDI');
    if (target.type === 2) return selected.some(unit => unit.name === 'MECH');
  }
  return false;
}

export function cursorHotspot(frame: number, width: number, height: number) {
  const right = Math.max(0, width - 1), bottom = Math.max(0, height - 1);
  if (frame === 0 || frame === 8 || frame === 131) return { x: 0, y: 0 };
  if (frame === 1 || frame === 124) return { x: Math.floor(right / 2), y: 0 };
  if (frame === 2 || frame === 125) return { x: right, y: 0 };
  if (frame === 3 || frame === 126) return { x: right, y: Math.floor(bottom / 2) };
  if (frame === 4 || frame === 127) return { x: right, y: bottom };
  if (frame === 5 || frame === 128) return { x: Math.floor(right / 2), y: bottom };
  if (frame === 6 || frame === 129) return { x: 0, y: bottom };
  if (frame === 7 || frame === 130) return { x: 0, y: Math.floor(bottom / 2) };
  return { x: Math.floor(right / 2), y: Math.floor(bottom / 2) };
}

export function placementAnchorPasses(view: PlacementView, x: number, y: number) {
  const left = x - view.map.x, top = y - view.map.y;
  if (left < 0 || top < 0 || left >= view.map.width || top >= view.map.height || view.placement.length !== view.map.width * view.map.height) return false;
  const value = view.placement[top * view.map.width + left];
  return value === '2' || value === '3';
}

export function placementCellClear(view: PlacementView, x: number, y: number) {
  const left = x - view.map.x, top = y - view.map.y;
  if (left < 0 || top < 0 || left >= view.map.width || top >= view.map.height || view.placement.length !== view.map.width * view.map.height) return false;
  const value = view.placement[top * view.map.width + left];
  return value === '1' || value === '2';
}

export function canPlaceFootprint(view: PlacementView, item: { cells: number[] }, x: number, y: number) {
  if (item.cells.length === 0 || !placementAnchorPasses(view, x, y)) return false;
  return item.cells.every(offset => placementCellClear(view, x + offset % 128, y + Math.floor(offset / 128)));
}
