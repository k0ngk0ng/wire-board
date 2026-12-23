import {catalog,clampInteger} from "./catalog.mjs";

function cross(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);}
function intersects(a,b,c,d){
 if(Math.max(Math.min(a.x,b.x),Math.min(c.x,d.x))>Math.min(Math.max(a.x,b.x),Math.max(c.x,d.x))||Math.max(Math.min(a.y,b.y),Math.min(c.y,d.y))>Math.min(Math.max(a.y,b.y),Math.max(c.y,d.y)))return false;
 const first=cross(a,b,c),second=cross(a,b,d),third=cross(c,d,a),fourth=cross(c,d,b);
 return (!first||!second||(first<0)!==(second<0))&&(!third||!fourth||(third<0)!==(fourth<0));
}
export function segmentHitsUnit(a,b,unit,radius){
 const bounds=catalog[unit.kind].bounds,left=unit.x-bounds.left,right=unit.x+bounds.right,top=unit.y-bounds.top,bottom=unit.y+bounds.bottom;
 if(right<Math.min(a.x,b.x)-radius||left>Math.max(a.x,b.x)+radius||bottom<Math.min(a.y,b.y)-radius||top>Math.max(a.y,b.y)+radius)return false;
 const corners=[{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}],squared=radius*radius;
 for(const point of [a,b]){const dx=point.x-clampInteger(point.x,left,right),dy=point.y-clampInteger(point.y,top,bottom);if(dx*dx+dy*dy<=squared)return true;}
 const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
 for(let index=0;index<4;index++){
  const point=corners[index];if(intersects(a,b,point,corners[(index+1)%4]))return true;
  const projection=(point.x-a.x)*dx+(point.y-a.y)*dy;
  if(length&&projection>=0&&projection<=length){const area=BigInt(cross(a,b,point));if(area*area<=BigInt(squared)*BigInt(length))return true;}
 }
 return false;
}
