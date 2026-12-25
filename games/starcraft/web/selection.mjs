import data from "./selection-data.json" with {type:"json"};
import {catalog,fixedScale,isHidden} from "../shared/catalog.mjs";
import {energyMaximum} from "../shared/abilities.mjs";

export function barSegments(maximum,current,span){
 if(!Number.isSafeInteger(maximum)||maximum<0||!Number.isSafeInteger(current)||current<0||!Number.isSafeInteger(span)||span<0||span>255||!Number.isSafeInteger(current*100))throw Error("无效状态条整数输入");
 const percent=maximum===0?100:Math.floor(current*100/maximum);let filled=Math.max(3,Math.floor(percent*span/100));const remainder=filled%3;if(remainder===1)filled--;else if(remainder===2)filled++;return {percent,filled};
}
export function selectionStatus(game,unit,viewer){
 const geometry=data.kinds[unit.kind],spec=catalog[unit.kind];if(!geometry||!spec||unit.hp<=0||isHidden(unit)||spec.invincible||spec.special||spec.fighter)return null;
 const hasShield=Boolean(spec.shields),timed=Boolean(unit.hallucination||unit.kind==="broodling"),hasMeter=Boolean(spec.hasEnergy||timed),meterVisible=hasMeter&&viewer>=0&&unit.actor===viewer,height=5+Number(hasShield)*2+Number(hasMeter)*6,health=barSegments(spec.hp,Math.floor((unit.hp+fixedScale-1)/fixedScale),Math.max(0,geometry.rawWidth-1)),shield=hasShield?barSegments(spec.shields,Math.floor(unit.shields/fixedScale),geometry.rawWidth):null;
 let meter;if(meterVisible)meter=timed?barSegments(unit.hallucination?1350:1800,Math.max(0,(unit.expires??game.frame)-game.frame),geometry.rawWidth):barSegments(Math.floor(energyMaximum(game,unit)/fixedScale),Math.floor(unit.energy/fixedScale),geometry.rawWidth);
 return {width:geometry.width,height,left:-Math.floor(geometry.width/2),top:geometry.offsetY-Math.floor(height/2),rawWidth:geometry.rawWidth,hasShield,healthPercent:health.percent,healthFilled:health.filled,colorClass:health.percent>=66?"green":health.percent>=33?"amber":"red",shieldFilled:shield?.filled,meterKind:meterVisible?timed?"lifetime":"energy":null,meterVisible,meterPercent:meter?.percent,meterFilled:meter?.filled};
}
function circleGeometry(unit){const geometry=data.kinds[unit.kind];if(!geometry||unit.hp<=0||isHidden(unit))return null;const circle=data.circles[geometry.circle-561];return {...circle,left:-Math.floor(circle.width/2),top:geometry.circleVpos-Math.floor(circle.height/2)};}
export function selectionCircle(unit,viewer){return viewer<0||unit.actor!==viewer?null:circleGeometry(unit);}

export function rasterStatusBars(state){
 if(!state)return new Uint8ClampedArray();if(!Number.isSafeInteger(state.width)||state.width<19||state.width>255||![5,7,11,13].includes(state.height)||!Number.isSafeInteger(state.healthFilled))throw Error("无效状态条图像");
 const pixels=new Uint8ClampedArray(state.width*state.height*4),base={green:0,amber:3,red:6}[state.colorClass];if(base===undefined)throw Error("无效生命条颜色类别");
 function put(x,y,color){if(x<0||x>=state.width||y<0||y>=state.height)return;const at=(y*state.width+x)*4;pixels.set(data.colors[color],at);pixels[at+3]=255;}
 const rows=state.hasShield?[18,base,base,base+1,base+1,base+2,18]:[18,base,base+1,base+2,18],empty=state.hasShield?[18,15,15,16,16,17,18]:[18,15,16,17,18];
 for(let y=0;y<rows.length;y++)for(let x=0;x<state.width;x++)put(x,y,x%3===0?18:x<state.healthFilled?rows[y]:empty[y]);
 if(state.hasShield){
  const starts=[0,2,3,5],colors=[18,10,11,18],empty=[18,16,17,18];for(let y=0;y<4;y++){for(let x=starts[y];x<state.width;x++)put(x,y,x<state.shieldFilled?colors[y]:empty[y]);for(let x=3;x<state.width;x+=3)put(x,y,18);put(starts[y],y,18);put(starts[y]+1,y,18);}
 }
 if(state.meterVisible){const offset=state.hasShield?8:6,colors=[18,12,13,14,18],empty=[18,15,16,17,18];for(let y=0;y<5;y++)for(let x=0;x<state.width;x++)put(x,y+offset,x%3===0?18:x<state.meterFilled?colors[y]:empty[y]);}
 return pixels;
}
export class ClassicSelection{
 constructor(){this.images=new Map();this.circles=new Map();}
 drawCircle(context,unit,viewer,point,zoom,targetColor){
  const circle=targetColor?circleGeometry(unit):selectionCircle(unit,viewer);if(!circle)return null;const color=targetColor??data.ownCircleColor,key=circle.imageId+":"+color.join(",");let image=this.circles.get(key);if(!image){image=document.createElement("canvas");image.width=circle.width;image.height=circle.height;const pixels=new Uint8ClampedArray(circle.width*circle.height*4);for(const [x,y,count]of circle.maskRuns)for(let dx=0;dx<count;dx++){const at=(y*circle.width+x+dx)*4;pixels.set(color,at);pixels[at+3]=255;}image.getContext("2d").putImageData(new ImageData(pixels,circle.width,circle.height),0,0);this.circles.set(key,image);}
  const x=point[0]+(circle.left-(unit.x/fixedScale-Math.floor(unit.x/fixedScale)))*zoom,y=point[1]+(circle.top-(unit.y/fixedScale-Math.floor(unit.y/fixedScale)))*zoom,width=circle.width*zoom,height=circle.height*zoom;context.drawImage(image,x,y,width,height);return {unit:unit.id,imageId:circle.imageId,x,y,width,height,frameLeft:circle.frameLeft,frameTop:circle.frameTop,frameWidth:circle.frameWidth,frameHeight:circle.frameHeight};
 }
 draw(context,game,unit,viewer,point,zoom,screenHeight){
  const state=selectionStatus(game,unit,viewer);if(!state)return null;const key=JSON.stringify([state.width,state.height,state.colorClass,state.healthFilled,state.shieldFilled,state.meterVisible,state.meterFilled]);let image=this.images.get(key);
  if(!image){image=document.createElement("canvas");image.width=state.width;image.height=state.height;image.getContext("2d").putImageData(new ImageData(rasterStatusBars(state),state.width,state.height),0,0);if(this.images.size>=256)this.images.delete(this.images.keys().next().value);}else this.images.delete(key);this.images.set(key,image);
  const x=point[0]+(state.left-(unit.x/fixedScale-Math.floor(unit.x/fixedScale)))*zoom,y=point[1]+(state.top-(unit.y/fixedScale-Math.floor(unit.y/fixedScale)))*zoom,width=state.width*zoom,height=state.height*zoom,hpRows=state.hasShield?7:5,components=[];
  function visible(top,rows){return Math.round(top*1024)>=0&&Math.round((top+rows*zoom)*1024)<=Math.round(screenHeight*1024);}
  if(visible(y,hpRows)){context.drawImage(image,0,0,state.width,hpRows,x,y,width,hpRows*zoom);components.push({type:"health",x,y,width,height:hpRows*zoom});}
  if(state.meterVisible){const offset=state.hasShield?8:6,top=y+offset*zoom;if(visible(top,5)){context.drawImage(image,0,offset,state.width,5,x,top,width,5*zoom);components.push({type:state.meterKind,x,y:top,width,height:5*zoom});}}
  return components.length?{unit:unit.id,...state,x,y,width,height,components}:null;
 }
}
