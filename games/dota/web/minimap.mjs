import * as THREE from "three";
import {fixed}from "../shared/navigation.mjs";
import {isLocustUnit}from "../shared/spell-protection.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";

const size=256,pixelFixed=256,resource="war3mapmap.blp";
const hudSelectors=[".dota-view-controls",".dota-resources",".dota-unit-name",".dota-unit-details",".dota-commands",".dota-inventory",".dota-minimap",".dota-health",".dota-mana"];

function clipPolygon(points,axis,limit,less){
 const result=[];if(!points.length)return result;
 let previous=points.at(-1),insidePrevious=less?previous[axis]<=limit:previous[axis]>=limit;
 for(const current of points){const inside=less?current[axis]<=limit:current[axis]>=limit;if(inside!==insidePrevious){const delta=current[axis]-previous[axis],other=1-axis,point=[];point[axis]=limit;point[other]=previous[other]+Math.round((current[other]-previous[other])*(limit-previous[axis])/delta);result.push(point);}if(inside)result.push([...current]);previous=current;insidePrevious=inside;}
 return result;
}

function clipMap(points){let result=points;for(const [axis,limit,less]of [[0,0,false],[0,size*pixelFixed,true],[1,0,false],[1,size*pixelFixed,true]])result=clipPolygon(result,axis,limit,less);return result;}

export class DotaMinimap{
 constructor(world,canvas,options={}){
  this.world=world;this.canvas=canvas;this.canvas.width=this.canvas.height=size;this.context=canvas.getContext("2d");this.original=world.assets.image(resource);if(!this.original)throw Error("Original war3mapmap.blp is not prepared");
  this.root=world.frameRoot??canvas.closest(".dota-game");this.hud=options.hudCanvas??this.root?.querySelector(".dota-hud");this.alphaCeilings={explored:options.fogAlphaCeilings?.explored??32,unexplored:options.fogAlphaCeilings?.unexplored??64};if(!Object.values(this.alphaCeilings).every(value=>Number.isSafeInteger(value)&&value>=0&&value<=255))throw Error("Minimap fog alpha must use integer bytes");
  this.fogCanvas=document.createElement("canvas");this.fogCanvas.width=this.fogCanvas.height=size;this.fogContext=this.fogCanvas.getContext("2d");this.fogImage=this.fogContext.createImageData(size,size);this.hudMask=null;this.geometryKey=null;this.viewport=null;this.last=null;this.raycaster=new THREE.Raycaster();this.rayScreen=new THREE.Vector2();this.rayStart=new THREE.Vector3();this.rayHit=new THREE.Vector3();this.rayBest=new THREE.Vector3();this.rayVertices=Array.from({length:4},()=>new THREE.Vector3());this.terrainSource=null;
 }

 invalidateHud(){this.hudMask=null;this.geometryKey=null;}

 bounds(match){const vision=match.vision,cell=vision.data?.cellSize??64;if(!Number.isSafeInteger(vision.columns)||vision.columns<1||!Number.isSafeInteger(vision.rows)||vision.rows<1||!Number.isSafeInteger(cell)||cell<1)throw Error("Original minimap vision dimensions are missing");return {left:vision.origin[0]*fixed,bottom:vision.origin[1]*fixed,width:vision.columns*cell*fixed,height:vision.rows*cell*fixed};}

 mapPoint(point,bounds){return [Math.round((point[0]-bounds.left)*size*pixelFixed/bounds.width),Math.round((bounds.bottom+bounds.height-point[1])*size*pixelFixed/bounds.height)];}

 terrainBounds(){
  const terrain=this.world.terrain;if(this.terrainSource===terrain&&this.terrainBox)return this.terrainBox;let minimum=Infinity,maximum=-Infinity;for(const z of terrain.surfaceZ){minimum=Math.min(minimum,z);maximum=Math.max(maximum,z);}const visited=new Set();for(const faces of terrain.rockFaces)for(const [vertices]of faces??[])if(!visited.has(vertices)){visited.add(vertices);for(let index=2;index<vertices.length;index+=3){minimum=Math.min(minimum,vertices[index]);maximum=Math.max(maximum,vertices[index]);}}
  const origin=terrain.environment.centerOffset;this.terrainSource=terrain;this.terrainBox=new THREE.Box3(new THREE.Vector3(origin[0],origin[1],minimum),new THREE.Vector3(origin[0]+terrain.columns*128,origin[1]+terrain.rows*128,maximum));return this.terrainBox;
 }

 groundRay(x,y,width,height){
  this.rayScreen.set(x/width*2-1,1-y/height*2);this.raycaster.setFromCamera(this.rayScreen,this.world.camera);const ray=this.raycaster.ray,terrain=this.world.terrain,box=this.terrainBounds(),start=this.rayStart;if(box.containsPoint(ray.origin))start.copy(ray.origin);else if(!ray.intersectBox(box,start))return this.edgeRay(ray,x,y);
  const origin=terrain.environment.centerOffset,columns=terrain.columns,rows=terrain.rows,vertices=this.rayVertices;let column=Math.min(columns-1,Math.max(0,Math.floor((start.x-origin[0])/128))),row=Math.min(rows-1,Math.max(0,Math.floor((start.y-origin[1])/128))),best=Infinity;const stepX=Math.sign(ray.direction.x),stepY=Math.sign(ray.direction.y),deltaX=stepX?128/Math.abs(ray.direction.x):Infinity,deltaY=stepY?128/Math.abs(ray.direction.y):Infinity;let nextX=stepX?(origin[0]+(column+(stepX>0?1:0))*128-ray.origin.x)/ray.direction.x:Infinity,nextY=stepY?(origin[1]+(row+(stepY>0?1:0))*128-ray.origin.y)/ray.direction.y:Infinity;const maximum=ray.direction.z<0?(box.min.z-ray.origin.z)/ray.direction.z:Infinity;
  const triangle=(a,b,c)=>{if(ray.intersectTriangle(a,b,c,false,this.rayHit)){const distance=ray.origin.distanceToSquared(this.rayHit);if(distance<best){best=distance;this.rayBest.copy(this.rayHit);}}};
  for(let index=0;index<columns+rows+4&&column>=0&&row>=0&&column<columns&&row<rows;index++){
   if(terrain.isCliff(column,row)){for(const [array,a,b,c]of terrain.rockFaces[row*columns+column]??[]){vertices[0].fromArray(array,a);vertices[1].fromArray(array,b);vertices[2].fromArray(array,c);triangle(vertices[0],vertices[1],vertices[2]);}}
   else{const base=row*(columns+1)+column,wx=origin[0]+column*128,wy=origin[1]+row*128;vertices[0].set(wx,wy,terrain.surfaceZ[base]);vertices[1].set(wx+128,wy,terrain.surfaceZ[base+1]);vertices[2].set(wx,wy+128,terrain.surfaceZ[base+columns+1]);vertices[3].set(wx+128,wy+128,terrain.surfaceZ[base+columns+2]);triangle(vertices[0],vertices[1],vertices[2]);triangle(vertices[1],vertices[3],vertices[2]);}
   const next=Math.min(nextX,nextY);if(best<=next*next||next>maximum||!Number.isFinite(next))break;if(nextX<=nextY){column+=stepX;nextX+=deltaX;}else{row+=stepY;nextY+=deltaY;}
  }
  return Number.isFinite(best)?this.rayBest:this.edgeRay(ray,x,y);
 }

 edgeRay(ray,x,y){const approximate=this.world.groundAt(x,y,true),height=approximate?.z??this.world.height(...this.world.cameraTarget);if(ray.direction.z>=0)return null;const distance=(height-ray.origin.z)/ray.direction.z;return distance>=0?ray.at(distance,this.rayBest):null;}

 currentFog(match,team){
  const vision=match.vision,revision=vision.visualRevision;
  const previous=this.fogCache;
  if(previous?.vision===vision&&previous.revision===revision&&previous.team===team)return previous.profile;
  const profile=this.fog(match,team);
  this.fogCache={vision,revision,team,profile};
  return profile;
 }

 fog(match,team){
  const vision=match.vision,visible=vision.visible[team],explored=vision.explored[team],colors=match.data.vision.fogColors,partial=Boolean(match.data.vision.maskedAreasPartiallyVisible),pixels=this.fogImage.data,counts={visible:0,explored:0,unexplored:0};let changed=false;
  const dim=colors.FoggedTerrain,black=colors.BlackMaskedTerrain,dimAlpha=Math.min(dim[0],this.alphaCeilings.explored),blackAlpha=Math.min(black[0],this.alphaCeilings.unexplored);
  for(let y=0;y<size;y++){const row=(vision.rows-1-Math.floor(y*vision.rows/size))*vision.columns;for(let x=0;x<size;x++){const index=row+Math.floor(x*vision.columns/size),seen=visible[index]!==0,memory=explored[index]!==0,offset=(y*size+x)*4,color=seen?null:memory||partial?dim:black,alpha=seen?0:memory||partial?dimAlpha:blackAlpha;counts[seen?"visible":memory?"explored":"unexplored"]++;for(let channel=0;channel<4;channel++){const value=channel===3?alpha:color?color[channel+1]:0;if(pixels[offset+channel]!==value){pixels[offset+channel]=value;changed=true;}}}}
  if(changed)this.fogContext.putImageData(this.fogImage,0,0);
  return {profile:"user-thin-fog-preview",nativeFogAlphaObserved:false,originalColors:{FoggedTerrain:[...dim],BlackMaskedTerrain:[...black]},alphaCeilings:{...this.alphaCeilings},appliedAlphas:{visible:0,explored:dimAlpha,unexplored:partial?dimAlpha:blackAlpha},maskedAreasPartiallyVisible:partial,sampleCounts:counts};
 }

 nativeHudMask(width,height){
  if(this.hudMask?.canvas===this.hud&&this.hudMask.width===width&&this.hudMask.height===height&&this.hudMask.sourceWidth===(this.hud?.width??0)&&this.hudMask.sourceHeight===(this.hud?.height??0))return this.hudMask;
  const top=new Int32Array(width),bottom=new Int32Array(width);bottom.fill(height*pixelFixed-1);const sourceWidth=this.hud?.width??0,sourceHeight=this.hud?.height??0;
  if(sourceWidth>0&&sourceHeight>0){const bytes=this.hud.getContext("2d").getImageData(0,0,sourceWidth,sourceHeight).data,center=Math.floor(height/2);for(let x=0;x<width;x++){const sx=Math.min(sourceWidth-1,Math.floor(x*sourceWidth/width));for(let y=center;y>=0;y--){const sy=Math.min(sourceHeight-1,Math.floor(y*sourceHeight/height));if(bytes[(sy*sourceWidth+sx)*4+3]>0){top[x]=Math.min(height*pixelFixed-1,(y+1)*pixelFixed);break;}}for(let y=center;y<height;y++){const sy=Math.min(sourceHeight-1,Math.floor(y*sourceHeight/height));if(bytes[(sy*sourceWidth+sx)*4+3]>0){bottom[x]=Math.max(0,y*pixelFixed-1);break;}}}}
  this.hudMask={canvas:this.hud,width,height,sourceWidth,sourceHeight,top,bottom};return this.hudMask;
 }

 hudRects(width,height){
  if(!this.root)return [];const canvasRect=this.world.canvas.getBoundingClientRect(),displayWidth=Math.round(canvasRect.width*pixelFixed),displayHeight=Math.round(canvasRect.height*pixelFixed);if(displayWidth<=0||displayHeight<=0)return [];
  const result=[];for(const selector of hudSelectors){const element=this.root.querySelector(selector);if(!element)continue;const box=element.getBoundingClientRect();if(Math.round(box.width*pixelFixed)<=0||Math.round(box.height*pixelFixed)<=0)continue;result.push([Math.max(0,Math.round((box.left-canvasRect.left)*width*pixelFixed/canvasRect.width)),Math.max(0,Math.round((box.top-canvasRect.top)*height*pixelFixed/canvasRect.height)),Math.min(width*pixelFixed,Math.round((box.right-canvasRect.left)*width*pixelFixed/canvasRect.width)),Math.min(height*pixelFixed,Math.round((box.bottom-canvasRect.top)*height*pixelFixed/canvasRect.height))]);}return result;
 }

 footprint(bounds){
  const world=this.world,width=world.frameWidth??1600,height=world.frameHeight??1200,mask=this.nativeHudMask(width,height),rects=this.hudRects(width,height),key=[world.cameraRevision,width,height,bounds.left,bounds.bottom,bounds.width,bounds.height,...(world.camera?.projectionMatrix.elements??[]).map(value=>Math.round(value*1000000)),...(world.camera?.matrixWorld.elements??[]).map(value=>Math.round(value*1000000)),...rects.flat()].join(":");
  if(this.geometryKey===key&&this.viewport)return this.viewport;
  const maximumX=width*pixelFixed-1,xs=new Set([0,maximumX]);for(let x=16*pixelFixed;x<maximumX;x+=16*pixelFixed)xs.add(x);for(const rect of rects)for(const edge of [rect[0]-1,rect[0],rect[2]-1,rect[2]])if(edge>=0&&edge<=maximumX)xs.add(edge);
  const upper=[],lower=[],center=height*pixelFixed/2;for(const x of [...xs].sort((a,b)=>a-b)){const column=Math.min(width-1,Math.floor(x/pixelFixed));let top=mask.top[column],bottom=mask.bottom[column];for(const [left,above,right,below]of rects)if(x>=left&&x<right){if(above>=center)bottom=Math.min(bottom,above-1);else if(below<=center)top=Math.max(top,below);}if(top<bottom){upper.push([x,top]);lower.push([x,bottom]);}}
  const screenFixed=[...upper,...lower.reverse()],worldFixed=[];for(const point of screenFixed){const ground=this.groundRay(point[0]/pixelFixed,point[1]/pixelFixed,width,height);if(!ground||![ground.x,ground.y,ground.z].every(Number.isFinite)){this.geometryKey=key;this.viewport={frame:[width,height],cameraRevision:world.cameraRevision,screenFixed:[],worldFixed:[],mapFixed:[],clippedMapFixed:[],reason:"main-camera-ground-ray-miss",hudAlphaThreshold:1,hudSamplingLogicalPixels:16};return this.viewport;}worldFixed.push([Math.round(ground.x*fixed),Math.round(ground.y*fixed),Math.round(ground.z*fixed)]);}
  const mapFixed=worldFixed.map(point=>this.mapPoint(point,bounds));this.geometryKey=key;this.viewport={frame:[width,height],cameraRevision:world.cameraRevision,screenFixed,worldFixed,mapFixed,clippedMapFixed:clipMap(mapFixed),hudAlphaThreshold:1,hudSamplingLogicalPixels:16,occlusionSource:"original-hud-alpha-and-fixed-hud-dom",projectionSurface:"original-terrain-surface-and-cliff-triangles",reason:null};return this.viewport;
 }

 markers(match,team,observer,bounds){
  const ids=[];if(match.phase==="picking")return ids;
  for(const unit of match.units.values()){if(unit.hp<=0||isLocustUnit(match,unit)||unit.team!==team&&!match.visibleTo(team,unit))continue;if(unit.kind==="hero"&&unit.team!==team&&!observer&&heroKit(unit.key)?.presentation?.(match,unit)?.minimapHiddenForEnemies)continue;const point=this.mapPoint([unit.x,unit.y],bounds);if(point[0]<0||point[1]<0||point[0]>size*pixelFixed||point[1]>size*pixelFixed)continue;const extent=unit.kind==="hero"?5:unit.kind==="structure"?3:2;this.context.fillStyle=unit.kind==="hero"&&unit.team===team?"#fff365":unit.team===team?"#4ceb53":"#ef4c39";this.context.fillRect(point[0]/pixelFixed-extent/2,point[1]/pixelFixed-extent/2,extent,extent);ids.push(unit.id);}return ids;
 }

 pingTexture(texture,color){
  if(!color||color.every(channel=>channel===255))return texture;
  this.pingTints??=new WeakMap();
  let variants=this.pingTints.get(texture);
  if(!variants){variants=new Map();this.pingTints.set(texture,variants);}
  const key=color.join(",");
  if(variants.has(key))return variants.get(key);
  const image=document.createElement("canvas");
  image.width=texture.width;image.height=texture.height;
  const context=image.getContext("2d");
  context.drawImage(texture,0,0);
  const pixels=context.getImageData(0,0,image.width,image.height);
  for(let i=0;i<pixels.data.length;i+=4)for(let channel=0;channel<3;channel++)pixels.data[i+channel]=Math.round(pixels.data[i+channel]*color[channel]/255);
  context.putImageData(pixels,0,0);
  variants.set(key,image);
  return image;
 }

 pings(match,team,bounds,observer=false){
  if(match.phase!=="playing")return [];
  const result=[],context=this.context;
  for(const hero of match.players){
   const relocate=hero?.key==="wisp";
   if(!hero||!relocate&&(hero.team!==team||observer))continue;
   const pings=relocate?hero.skillState?.wisp?.pings:hero.skillState?.naturesProphet?.pings;
   if(!pings?.length)continue;
   const ability=match.data.abilities?.[relocate?"A1TB":"A01O"],indicator=ability?.minimapIndicator;
   if(!indicator)continue;
   const duration=relocate?ability.pingMs:ability.allyPingMs;
   for(const ping of pings){
    if(match.frame<ping.begin||match.frame>=ping.until)continue;
    this.pingModel??=this.world.models.create(indicator.model);
    const instance=this.pingModel,elapsed=(match.frame-ping.begin)*50,death=elapsed>=duration;
    instance.sequence(death?/^death$/i:/^stand$/i);
    instance.effectOneShot=death;
    instance.elapsed=death?elapsed-duration:elapsed;
    instance.nativeGlobalElapsedMs=elapsed;
    instance.updateAnimation(0);
    const point=this.mapPoint([ping.x,ping.y],bounds).map(value=>value/pixelFixed);
    const scale=(this.world.frameHeight??1200)/0.6*size/this.canvas.offsetWidth;
    if(!Number.isFinite(scale))continue;
    const layers=[];
    context.save();
    context.globalCompositeOperation="lighter";
    for(const {mesh,geosetIndex}of instance.bindings){
     if(!mesh.visible)continue;
     const texture=this.pingTexture(mesh.material.map.image,indicator.color);
     const topLeft=mesh.getVertexPosition(0,this.rayVertices[0]);
     const bottomLeft=mesh.getVertexPosition(1,this.rayVertices[1]);
     const topRight=mesh.getVertexPosition(2,this.rayVertices[2]);
     context.globalAlpha=mesh.material.opacity;
     context.setTransform((topRight.x-topLeft.x)*scale,(topLeft.y-topRight.y)*scale,(bottomLeft.x-topLeft.x)*scale,(topLeft.y-bottomLeft.y)*scale,point[0]+topLeft.x*scale,point[1]-topLeft.y*scale);
     context.drawImage(texture,0,0,1,1);
     layers.push(geosetIndex);
    }
    context.restore();
    result.push({source:hero.id,point,sequence:instance.source.model.sequences[instance.sequenceIndex].name,layers,elapsed});
   }
  }
  return result;
 }

 draw(match,team,options={}){
  if(!match||![0,1].includes(team))return;const bounds=this.bounds(match),fog=this.currentFog(match,team),viewport=this.footprint(bounds),context=this.context;context.save();context.setTransform(1,0,0,1,0,0);context.globalAlpha=1;context.clearRect(0,0,size,size);context.drawImage(this.original,0,0,size,size);context.drawImage(this.fogCanvas,0,0);context.beginPath();context.rect(0,0,size,size);context.clip();const markerIds=this.markers(match,team,Boolean(options.observer),bounds),polygon=viewport.clippedMapFixed;let lineWidthFixed=256;
  if(options.showViewport!==false&&polygon.length>=3){const displayWidth=Math.round(this.canvas.getBoundingClientRect().width*pixelFixed);if(displayWidth>0)lineWidthFixed=Math.max(256,Math.round(size*pixelFixed*pixelFixed/displayWidth));context.strokeStyle="#f5f3ca";context.lineWidth=lineWidthFixed/pixelFixed;context.lineJoin="round";context.beginPath();polygon.forEach((point,index)=>{if(index)context.lineTo(point[0]/pixelFixed,point[1]/pixelFixed);else context.moveTo(point[0]/pixelFixed,point[1]/pixelFixed);});context.closePath();context.stroke();}
  const pings=options.showPings===false?[]:this.pings(match,team,bounds,Boolean(options.observer));
  context.restore();this.last={terrain:{path:resource,sourceWidth:this.original.width,sourceHeight:this.original.height,canvasSize:[size,size]},fog,viewport,markerIds,pings,viewportDrawn:options.showViewport!==false&&polygon.length>=3,lineWidthFixed};
 }

 inspect(){return this.last?structuredClone(this.last):null;}
}
