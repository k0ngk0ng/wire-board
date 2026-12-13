import {fixed}from "./navigation.mjs";
import {directSightTo,sharesVision}from "./detection.mjs";

const octants=[[1,0,0,1],[0,1,1,0],[0,-1,1,0],[-1,0,0,1],[-1,0,0,-1],[0,-1,-1,0],[0,1,-1,0],[1,0,0,-1]];
const compare=(a,b,c,d)=>a*d-c*b;
const maps=new WeakMap();

function sameCells(a,b){
 if(a.length!==b.length)return false;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
 return true;
}

function mergeSight(memory,mask){
 const aligned=((memory.byteOffset|mask.byteOffset|mask.length)&3)===0;
 const out=aligned?new Uint32Array(memory.buffer,memory.byteOffset,memory.length/4):memory;
 const bits=aligned?new Uint32Array(mask.buffer,mask.byteOffset,mask.length/4):mask;
 for(let i=0;i<bits.length;i++)out[i]|=bits[i];
}

function ranges(values){
 if(DotaVision.nativeRanges)return DotaVision.nativeRanges(values);
 const result=[];
 let start=0;
 while((start=values.indexOf(1,start))>=0){
  let end=values.indexOf(0,start);if(end<0)end=values.length;
  result.push(start,end-start);start=end;
 }
 return result;
}

function install(values,encoded){
 if(!Array.isArray(encoded)||encoded.length%2)throw Error("视野检查点无效");
 if(DotaVision.nativeInstall){
  if(!DotaVision.nativeInstall(values,encoded))throw Error("视野检查点越界");
  return;
 }
 values.fill(0);let previous=0;
 for(let i=0;i<encoded.length;i+=2){
  const start=encoded[i],count=encoded[i+1];
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||start<previous||count<1||start+count>values.length)throw Error("视野检查点越界");
  values.fill(1,start,start+count);previous=start+count;
 }
}

export class DotaVision {
 constructor(data){
  if(data?.schema!==1||data.cellSize!==64||data.cornerLevels.length!==data.cornerWidth*data.cornerHeight)throw Error("原图视野数据不匹配");
  this.data=data;this.columns=(data.cornerWidth-1)*2;this.rows=(data.cornerHeight-1)*2;this.origin=data.origin;
  const count=this.columns*this.rows;
  this.visualRevision=0;
  const cached=maps.get(data);
  this.ground=cached?.ground??new Int16Array(count);this.blockers=cached?.blockers??new Int16Array(count);this.baseBlockers=this.blockers;
  this.visible=[new Uint8Array(count),new Uint8Array(count)];this.explored=[new Uint8Array(count),new Uint8Array(count)];
  if(cached){this.initial=cached.initial;this.reset();}
  else{
   for(let y=0;y<this.rows;y++)for(let x=0;x<this.columns;x++)this.ground[y*this.columns+x]=this.height((this.origin[0]+x*64+32)*fixed,(this.origin[1]+y*64+32)*fixed);
   for(const [index,height]of data.occluders)this.blockers[index]=this.ground[index]+height;
   this.reset();this.initial=this.explored[0].slice();maps.set(data,{ground:this.ground,blockers:this.blockers,initial:this.initial});
  }
 }

 reset(){
  this.structureCache=null;
  this.visualRevision++;
  this.blockers=this.baseBlockers;
  this.updated=-1;
  this.cached=null;
  for(const values of [...this.visible,...this.explored])values.fill(0);
  if(this.initial){for(const values of this.explored)values.set(this.initial);return;}
  for(let y=0;y<this.rows;y++)for(let x=0;x<this.columns;x++){
   const px=this.origin[0]+x*64+32,py=this.origin[1]+y*64+32;
   const explored=this.data.initialExplored.rectangles.some(([left,bottom,right,top])=>px>=left&&px<right&&py>=bottom&&py<top)||this.data.initialExplored.circles.some(([cx,cy,r])=>(px-cx)**2+(py-cy)**2<=r*r);
   if(explored)for(const values of this.explored)values[y*this.columns+x]=1;
  }
 }

 height(x,y){
  const step=128*fixed;
  const px=Math.max(0,Math.min((this.data.cornerWidth-1)*step-1,x-this.origin[0]*fixed));
  const py=Math.max(0,Math.min((this.data.cornerHeight-1)*step-1,y-this.origin[1]*fixed));
  const column=Math.floor(px/step),row=Math.floor(py/step),dx=px%step,dy=py%step;
  const index=row*this.data.cornerWidth+column,levels=this.data.cornerLevels;
  const bottom=levels[index]*(step-dx)+levels[index+1]*dx;
  const top=levels[index+this.data.cornerWidth]*(step-dx)+levels[index+this.data.cornerWidth+1]*dx;
  return Math.floor(128*(bottom*(step-dy)+top*dy)/(step*step));
 }

 index(x,y){
  const column=Math.floor((x-this.origin[0]*fixed)/(64*fixed)),row=Math.floor((y-this.origin[1]*fixed)/(64*fixed));
  return column<0||row<0||column>=this.columns||row>=this.rows?-1:row*this.columns+column;
 }

 reveal(values,source,radius,flying=false,explored){
  if(DotaVision.nativeReveal)return DotaVision.nativeReveal(values,explored,this.ground,this.blockers,this.columns,this.rows,this.origin[0],this.origin[1],source.x,source.y,this.height(source.x,source.y),radius,flying);
  const sourceIndex=this.index(source.x,source.y);if(sourceIndex<0||radius<=0)return;
  values[sourceIndex]=1;
  if(explored)explored[sourceIndex]=1;
  const cx=sourceIndex%this.columns,cy=Math.floor(sourceIndex/this.columns),span=Math.ceil(radius/64);
  const sourceHeight=this.height(source.x,source.y),radiusSquared=(radius*fixed)**2;
  const paint=(x,y)=>{
   const dx=(this.origin[0]+x*64+32)*fixed-source.x,dy=(this.origin[1]+y*64+32)*fixed-source.y;
   if(dx*dx+dy*dy<=radiusSquared){const index=y*this.columns+x;values[index]=1;if(explored)explored[index]=1;}
  };
  if(flying){
   for(let y=Math.max(0,cy-span);y<=Math.min(this.rows-1,cy+span);y++)for(let x=Math.max(0,cx-span);x<=Math.min(this.columns-1,cx+span);x++)paint(x,y);
   return;
  }
  const cast=(first,startN,startD,endN,endD,xx,xy,yx,yy)=>{
   if(compare(startN,startD,endN,endD)<0)return;
   let nextN=startN,nextD=startD;
   for(let row=first;row<=span;row++){
    let blocked=false;const dy=-row;
    for(let dx=-row;dx<=0;dx++){
     const leftN=1-2*dx,leftD=-2*dy-1,rightN=-2*dx-1,rightD=1-2*dy;
     if(compare(startN,startD,rightN,rightD)<0)continue;
     if(compare(endN,endD,leftN,leftD)>0)break;
     const x=cx+dx*xx+dy*xy,y=cy+dx*yx+dy*yy;
     const inside=x>=0&&y>=0&&x<this.columns&&y<this.rows,index=y*this.columns+x;
     const wall=!inside||this.ground[index]>sourceHeight||this.blockers[index]>sourceHeight;
     if(inside&&this.ground[index]<=sourceHeight)paint(x,y);
     if(blocked){
      if(wall){nextN=rightN;nextD=rightD;}
      else{blocked=false;startN=nextN;startD=nextD;}
     }else if(wall&&row<span){
      blocked=true;cast(row+1,startN,startD,leftN,leftD,xx,xy,yx,yy);nextN=rightN;nextD=rightD;
     }
    }
    if(blocked)break;
   }
  };
  for(const transform of octants)cast(1,1,1,0,1,...transform);
 }

 structureMasks(match){
  const buildings=[],values=[];
  for(const source of match.units.values()){
   if(source.kind!=="structure"||source.team<0||source.team>1||source.hp<=0||source.hidden)continue;
   const radius=match.sight(source),flying=match.blueprint(source).movementType==="fly";
   buildings.push(source);
   values.push(source.team,source.x,source.y,radius,Number(flying));
  }
  const prior=this.structureCache;
  if(prior&&sameCells(prior.values,values)&&sameCells(prior.ground,this.ground)&&sameCells(prior.blockers,this.blockers))return prior.masks;
  const masks=this.visible.map(field=>new Uint8Array(field.length));
  for(let i=0;i<buildings.length;i++){
   const source=buildings[i];
   this.reveal(masks[source.team],source,values[i*5+3],Boolean(values[i*5+4]));
  }
  this.structureCache={values,ground:this.ground.slice(),blockers:this.blockers.slice(),masks};
  return masks;
 }

 update(match,force=false){
  const revision=Math.floor(match.frame/4);
  if(!force&&this.updated===revision)return;
  this.visualRevision++;
  this.updated=revision;
  this.cached=null;
  const structures=DotaVision.nativeReveal?null:this.structureMasks(match);
  for(let team=0;team<this.visible.length;team++){
   if(structures){
    this.visible[team].set(structures[team]);
    mergeSight(this.explored[team],structures[team]);
   }else this.visible[team].fill(0);
  }
  for(const source of match.units.values()){
   if(source.hp<=0||source.hidden)continue;
   if(source.team>=0&&source.team<=1&&(!structures||source.kind!=="structure"))this.reveal(this.visible[source.team],source,match.sight(source),match.blueprint(source).movementType==="fly",this.explored[source.team]);
   if(!source.skillState?.directSightReveals?.length)continue;
   for(const team of [0,1])if(directSightTo(match,team,source)){
    if(sharesVision(match,team,source))this.reveal(this.visible[team],source,match.sight(source),match.blueprint(source).movementType==="fly",this.explored[team]);
    const index=this.index(source.x,source.y);if(index>=0){this.visible[team][index]=1;this.explored[team][index]=1;}
   }
  }
  for(const reveal of match.reveals)if(reveal.until>match.frame&&(reveal.from??0)<=match.frame)this.reveal(this.visible[reveal.team],reveal,reveal.radius,reveal.fly??true,this.explored[reveal.team]);
 }

 canSee(source,target,radius,flying=false){
  const dx=source.x-target.x,dy=source.y-target.y;
  if(dx*dx+dy*dy>(radius*fixed)**2)return false;
  if(flying)return true;
  const sourceHeight=this.height(source.x,source.y);
  if(this.height(target.x,target.y)>sourceHeight)return false;
  const first=this.index(source.x,source.y),last=this.index(target.x,target.y);if(first<0||last<0)return false;
  let x=first%this.columns,y=Math.floor(first/this.columns);
  const tx=last%this.columns,ty=Math.floor(last/this.columns),sx=x<tx?1:-1,sy=y<ty?1:-1;
  const ax=Math.abs(tx-x),ay=-Math.abs(ty-y);let error=ax+ay;
  while(x!==tx||y!==ty){
   const twice=error*2;
   if(twice>=ay){error+=ay;x+=sx;}
   if(twice<=ax){error+=ax;y+=sy;}
   if(x===tx&&y===ty)break;
   const index=y*this.columns+x;
   if(this.ground[index]>sourceHeight||this.blockers[index]>sourceHeight)return false;
  }
  return true;
 }

 stateAt(team,x,y){
  const index=this.index(x,y);if(index<0)return 0;
  return this.visible[team][index]?2:this.explored[team][index]?1:0;
 }

 snapshot(){if(this.cached?.updated!==this.updated)this.cached=null;return this.cached??=( {schema:1,updated:this.updated,visible:this.visible.map(ranges),explored:this.explored.map(ranges)} );}

 restore(state){
  if(state?.schema!==1||!Number.isSafeInteger(state.updated)||state.visible?.length!==2||state.explored?.length!==2)throw Error("视野检查点不匹配");
  this.structureCache=null;
  this.updated=state.updated;
  this.cached=state;
  for(let i=0;i<2;i++){install(this.visible[i],state.visible[i]);install(this.explored[i],state.explored[i]);}
  this.visualRevision++;
 }
}
