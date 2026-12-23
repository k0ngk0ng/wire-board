import {appendEvent} from "./history.mjs";
import {catalog,tileSize,clampInteger} from "./catalog.mjs";
import data from "./spell-data.json" with {type:"json"};

export function inArea(point,radius,unit){const box=catalog[unit.kind].bounds;return unit.x-box.left<point.x+radius&&unit.x+box.right>=point.x-radius&&unit.y-box.top<point.y+radius&&unit.y+box.bottom>=point.y-radius;}
export function fieldContains(field,unit){const a=data.fields[field.kind].bounds,b=catalog[unit.kind].bounds;return unit.x-b.left<field.x+a.right&&unit.x+b.right>=field.x-a.left&&unit.y-b.top<field.y+a.bottom&&unit.y+b.bottom>=field.y-a.top;}
export function underField(game,unit,kind){return game.fields.some(field=>field.kind===kind&&fieldContains(field,unit));}
export function createField(game,kind,point,actor,duration){const box=data.fields[kind].bounds,field={id:game.nextSpellId++,kind,x:clampInteger(point.x,box.left,game.map.width*tileSize-box.right-1),y:clampInteger(point.y,box.top,game.map.height*tileSize-box.bottom-1),actor,start:game.frame,until:game.frame+duration};game.fields.push(field);appendEvent(game,{type:"field",frame:game.frame,kind,actor,x:field.x,y:field.y});return field;}
