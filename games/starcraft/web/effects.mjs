export class ClassicEffects{
 constructor(images,effects,palette){
  this.colors=palette.colors;this.remaps=palette.remaps;this.indices=new Map();this.masks=new Map();
  for(let index=0;index<this.colors.length;index++){const [r,g,b]=this.colors[index],key=(r<<16)|(g<<8)|b;if(!this.indices.has(key))this.indices.set(key,index);}
  for(const entry of Object.values(effects))if(entry.blend&&!this.masks.has(entry.image)){
   const image=images[entry.image],canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext("2d");context.drawImage(image,0,0);this.masks.set(entry.image,{pixels:context.getImageData(0,0,canvas.width,canvas.height).data,width:canvas.width});
  }
 }
 colorIndex(r,g,b){
  const key=(r<<16)|(g<<8)|b,cached=this.indices.get(key);if(cached!==undefined)return cached;
  let best=0,distance=Number.MAX_SAFE_INTEGER;
  for(let index=0;index<this.colors.length;index++){const color=this.colors[index],value=(r-color[0])**2+(g-color[1])**2+(b-color[2])**2;if(value<distance){distance=value;best=index;}}
  this.indices.set(key,best);return best;
 }
 draw(context,canvas,entry,frame,x,y,zoom,flip,ratio){
  const box=entry.bounds[frame],localLeft=flip?entry.width-box[0]-box[2]:box[0],originX=x-entry.width*zoom/2,originY=y-entry.height*zoom/2;
  const left=Math.max(0,Math.floor((originX+localLeft*zoom)*ratio)),top=Math.max(0,Math.floor((originY+box[1]*zoom)*ratio)),right=Math.min(canvas.width,Math.ceil((originX+(localLeft+box[2])*zoom)*ratio)),bottom=Math.min(canvas.height,Math.ceil((originY+(box[1]+box[3])*zoom)*ratio));
  if(right<=left||bottom<=top)return {pixels:0,sample:null};
  const patch=context.getImageData(left,top,right-left,bottom-top),mask=this.masks.get(entry.image),coordinates=entry.frames[frame],lookup=this.remaps[entry.blend];let pixels=0,sample=null;
  for(let py=0;py<patch.height;py++)for(let px=0;px<patch.width;px++){
   const localX=Math.floor(((left+px+.5)/ratio-originX)/zoom),localY=Math.floor(((top+py+.5)/ratio-originY)/zoom);if(localX<0||localX>=entry.width||localY<0||localY>=entry.height)continue;
   const sx=flip?entry.width-1-localX:localX,offset=((coordinates[1]+localY)*mask.width+coordinates[0]+sx)*4;if(!mask.pixels[offset+3])continue;
   const value=mask.pixels[offset],at=(py*patch.width+px)*4,background=this.colorIndex(patch.data[at],patch.data[at+1],patch.data[at+2]),index=lookup[(value-1)*256+background]??0,color=this.colors[index];
   if(color.some((channel,index)=>channel!==patch.data[at+index])){pixels++;if(!sample)sample={x:left+px,y:top+py,mask:value,background,rgba:[...color,255]};}
   patch.data[at]=color[0];patch.data[at+1]=color[1];patch.data[at+2]=color[2];patch.data[at+3]=255;
  }
  context.putImageData(patch,left,top);return {pixels,sample};
 }
}
