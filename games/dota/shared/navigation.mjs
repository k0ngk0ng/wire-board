import { DotaMovement } from "./movement.mjs";

export const fixed = 256;
const catalogs = new WeakMap();

export function navigationFor(grid) {
  if (!catalogs.has(grid)) catalogs.set(grid, new Navigation(grid));
  return catalogs.get(grid);
}

export function distance(a, b) {
  return Math.round(Math.hypot(a.x - b.x, a.y - b.y) / fixed);
}

export function advanceRoute(unit, speed) {
  let remaining = Math.round((speed * fixed) / 20);
  while (remaining > 0 && unit.cursor < unit.route.length) {
    const [x, y] = unit.route[unit.cursor];
    const dx = x - unit.x,
      dy = y - unit.y;
    const gap = Math.round(Math.hypot(dx, dy));
    if (gap <= remaining) {
      unit.x = x;
      unit.y = y;
      remaining -= gap;
      unit.cursor++;
    } else {
      unit.x += Math.trunc((dx * remaining) / gap);
      unit.y += Math.trunc((dy * remaining) / gap);
      remaining = 0;
    }
  }
  return unit.cursor < unit.route.length;
}

class Navigation extends DotaMovement {
  constructor(grid) {
    super(grid);
    this.cache = new Map();
  }

  routeFor(unit, x, y) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < -8192 || x >= 8192 || y < -8192 || y >= 8192) return [];
    const dx=x*fixed-unit.x,dy=y*fixed-unit.y,gap=Math.round(Math.hypot(dx,dy));
    if(gap<=1024*fixed){const steps=Math.max(1,Math.ceil(gap/(16*fixed)));let direct=true;for(let step=1;step<=steps;step++)if(!this.walkable((unit.x+Math.round(dx*step/steps))/fixed,(unit.y+Math.round(dy*step/steps))/fixed)){direct=false;break;}if(direct)return [[x*fixed,y*fixed]];}
    this.x = unit.x;
    this.y = unit.y;
    const key = [
      Math.floor(unit.x / (32 * fixed)),
      Math.floor(unit.y / (32 * fixed)),
      x,
      y,
    ].join(",");
    if (this.cache.has(key)) return this.cache.get(key);
    const full = this.findRoute(x, y);
    const route = [];
    for (const point of full) {
      const a = route.at(-2),
        b = route.at(-1);
      if (
        a &&
        (b[0] - a[0]) * (point[1] - b[1]) === (b[1] - a[1]) * (point[0] - b[0])
      )
        route.pop();
      route.push(point);
    }
    if (this.cache.size >= 2048)
      this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, route);
    return route;
  }
}
