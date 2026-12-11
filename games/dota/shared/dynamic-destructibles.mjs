const fixed=256,minimum=-8192*fixed,maximum=8192*fixed-1,cell=32*fixed;

function integer(value,minimumValue=0,maximumValue=Number.MAX_SAFE_INTEGER){return Number.isSafeInteger(value)&&value>=minimumValue&&value<=maximumValue;}

export function temporaryFootprint(definition,options){
 const pathing=definition?.pathing,rows=pathing?.rows;
 if(!integer(options?.x,minimum,maximum)||!integer(options?.y,minimum,maximum)||!Number.isSafeInteger(options?.facingMilliDegrees))throw Error("Temporary destructible placement requires bounded fixed256 coordinates and integer facing");
 if(pathing?.cellWorld!==32||!integer(pathing.width,1,512)||!integer(pathing.height,1,512)||!Array.isArray(rows)||rows.length!==pathing.height||Array.from(rows).some(row=>!Array.isArray(row)||row.length!==pathing.width||Array.from(row).some(flags=>!integer(flags,0,255))))throw Error("Temporary destructible requires an original rectangular32-unit pathing bitmap");
 const height=definition.occlusionHeight??0;if(!integer(height,0,8192))throw Error("Temporary destructible requires an integer original occlusion height");
 const facing=((options.facingMilliDegrees%360000)+360000)%360000,quarter=((Math.floor((facing-270000+45000)/90000)%4)+4)%4,cells=new Map();
 for(let row=0;row<pathing.height;row++)for(let column=0;column<pathing.width;column++){
  const flags=rows[row][column];if(!flags)continue;let dx=2*column+1-pathing.width,dy=2*row+1-pathing.height;for(let turn=0;turn<quarter;turn++)[dx,dy]=[-dy,dx];
  const x=Math.floor((options.x+dx*16*fixed-minimum)/cell),y=Math.floor((options.y+dy*16*fixed-minimum)/cell);if(x<0||x>=512||y<0||y>=512)continue;const index=y*512+x;cells.set(index,(cells.get(index)??0)|flags);
 }
 const entries=[...cells].sort((a,b)=>a[0]-b[0]);return {cells:entries,occlusionCells:height?[...new Set(entries.map(([index])=>Math.floor(Math.floor(index/512)/2)*256+Math.floor(index%512/2)))].sort((a,b)=>a-b):[],occlusionHeight:height};
}

export function temporaryRecord(definition,options,id,frame){
 const footprint=temporaryFootprint(definition,options);
 if(typeof definition.id!=="string"||definition.id.length!==4||!integer(options.source)||!integer(options.durationMs,1)||!integer(options.scaleBasisPoints,1)||!integer(options.variation)||!integer(id,1,Number.MAX_SAFE_INTEGER-1)||!integer(frame))throw Error("Temporary destructible requires an original raw type and integer identity, source, lifetime, scale and variation");
 const until=frame+Math.ceil(options.durationMs/50);if(!integer(until,frame+1))throw Error("Temporary destructible deadline exceeds the fixed frame range");
 return {id,type:definition.id,model:definition.model??null,source:options.source,x:options.x,y:options.y,facingMilliDegrees:options.facingMilliDegrees,scaleBasisPoints:options.scaleBasisPoints,variation:options.variation,created:frame,until,removal:"RemoveDestructable",...footprint};
}

export function temporaryState(state){
 if(state===undefined||state===null)return {schema:1,epoch:0,entries:[]};
 if(state.schema!==1||!integer(state.epoch)||!Array.isArray(state.entries))throw Error("Invalid temporary destructible checkpoint");
 const ids=new Set(),entries=[];
 for(const value of state.entries){
  if(!value||!integer(value.id,1)||ids.has(value.id)||typeof value.type!=="string"||value.type.length!==4||!integer(value.source)||!integer(value.x,minimum,maximum)||!integer(value.y,minimum,maximum)||!Number.isSafeInteger(value.facingMilliDegrees)||!integer(value.scaleBasisPoints,1)||!integer(value.variation)||!integer(value.created)||!integer(value.until,value.created+1)||value.removal!=="RemoveDestructable"||!integer(value.occlusionHeight,0,8192)||!Array.isArray(value.cells)||!Array.isArray(value.occlusionCells))throw Error("Invalid or duplicate temporary destructible checkpoint entry");
  let previous=-1;for(const pair of value.cells){if(!Array.isArray(pair)||pair.length!==2||!integer(pair[0],previous+1,512*512-1)||!integer(pair[1],1,255))throw Error("Invalid temporary destructible checkpoint footprint");previous=pair[0];}
  previous=-1;for(const index of value.occlusionCells){if(!integer(index,previous+1,256*256-1))throw Error("Invalid temporary destructible checkpoint occlusion");previous=index;}
  ids.add(value.id);entries.push(structuredClone(value));
 }
 return {schema:1,epoch:state.epoch,entries:entries.sort((a,b)=>a.id-b.id)};
}
