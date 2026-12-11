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
    this.epoch=0;
  }

  invalidate(epoch=this.epoch+1){if(!Number.isSafeInteger(epoch)||epoch<0)throw Error("Invalid navigation topology epoch");this.epoch=epoch;this.clearance.fill(0);this.cache.clear();}

  walkableFor(unit,x,y,definition=unit?.definition){
    if(definition?.movementType!=="fly")return this.walkable(x,y);
    const px=Math.round(x*fixed),py=Math.round(y*fixed),radius=24*fixed,cell=32*fixed,origin=-8192*fixed;
    for(let row=Math.floor((py-radius-origin)/cell);row<=Math.floor((py+radius-origin)/cell);row++)for(let column=Math.floor((px-radius-origin)/cell);column<=Math.floor((px+radius-origin)/cell);column++){
      if(column<0||column>=512||row<0||row>=512)return false;if(!(this.cells[row*512+column]&4))continue;const left=column*cell+origin,bottom=row*cell+origin,dx=Math.max(left-px,0,px-left-cell),dy=Math.max(bottom-py,0,py-bottom-cell);if(dx*dx+dy*dy<radius*radius)return false;
    }
    return true;
  }

  routeFor(unit, x, y,definition=unit?.definition) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < -8192 || x >= 8192 || y < -8192 || y >= 8192) return [];
    const dx=x*fixed-unit.x,dy=y*fixed-unit.y,gap=Math.round(Math.hypot(dx,dy));
    if(definition?.movementType==="fly"){const steps=Math.max(1,Math.ceil(gap/(16*fixed)));for(let step=1;step<=steps;step++)if(!this.walkableFor(unit,(unit.x+Math.round(dx*step/steps))/fixed,(unit.y+Math.round(dy*step/steps))/fixed,definition))return [];return [[x*fixed,y*fixed]];}
    if(gap<=1024*fixed){const steps=Math.max(1,Math.ceil(gap/(16*fixed)));let direct=true;for(let step=1;step<=steps;step++)if(!this.walkable((unit.x+Math.round(dx*step/steps))/fixed,(unit.y+Math.round(dy*step/steps))/fixed)){direct=false;break;}if(direct)return [[x*fixed,y*fixed]];}
    this.x = unit.x;
    this.y = unit.y;
    const key = [
      this.epoch,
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
