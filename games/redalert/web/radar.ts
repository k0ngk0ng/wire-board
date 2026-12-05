export type RadarGeometry = { sx: number; sy: number; sw: number; sh: number; x: number; y: number; width: number; height: number };

export function radarGeometry(mapWidth: number, mapHeight: number, centerX: number, centerY: number, zoom: number): RadarGeometry {
  if (![mapWidth, mapHeight, centerX, centerY, zoom].every(Number.isInteger) || mapWidth < 1 || mapWidth > 128 || mapHeight < 1 || mapHeight > 128 || zoom < 1 || zoom > 2) throw new Error('雷达地图范围无效');
  const sw = Math.max(1, Math.floor(mapWidth * 2 / zoom)), sh = Math.max(1, Math.floor(mapHeight * 2 / zoom));
  const sx = Math.max(0, Math.min(mapWidth * 2 - sw, centerX - Math.floor(sw / 2))), sy = Math.max(0, Math.min(mapHeight * 2 - sh, centerY - Math.floor(sh / 2)));
  const width = 146 * sh <= 130 * sw ? 146 : Math.max(1, Math.floor(sw * 130 / sh));
  const height = 146 * sh <= 130 * sw ? Math.max(1, Math.floor(sh * 146 / sw)) : 130;
  return { sx, sy, sw, sh, x: Math.floor((146 - width) / 2), y: Math.floor((130 - height) / 2), width, height };
}

export function radarPoint(rect: RadarGeometry, x: number, y: number) {
  if (x < rect.x || x >= rect.x + rect.width || y < rect.y || y >= rect.y + rect.height) return;
  return { x: rect.sx + Math.floor(((x - rect.x) * 2 + 1) * rect.sw / (rect.width * 2)), y: rect.sy + Math.floor(((y - rect.y) * 2 + 1) * rect.sh / (rect.height * 2)) };
}
